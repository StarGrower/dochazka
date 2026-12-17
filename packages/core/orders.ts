// Zakázky (etapa 5) - odběratelé, zakázky s místy, výdaje, podklady k
// faktuře a automatické přiřazení zápisů práce a přejezdů.
//
// NETRIVIÁLNÍ ROZHODNUTÍ - přiřazení je uložené u záznamu (order_id), ne
// počítané: jde ho ručně změnit a vyfakturované záznamy se už nehýbou.
// Automatika přiřazuje jen nepřiřazené (order_id NULL; -1 = ručně "bez
// zakázky"): zápis s místem -> zakázka, které místo patří a do jejíhož
// období den spadá; zápis bez místa -> když v ten den byl pobyt na
// místě právě jedné zakázky; přejezd -> podle místa příjezdu (nebo odjezdu).
//
// Podklad k faktuře označí všechno nevyfakturované (invoice_batch_id) -
// nic se nedá vyúčtovat dvakrát. Servis se do nákladů nepočítá.

import { compareStart } from './dayOrder';
import { getDayNotesBetween, getDb, getVisitsForDay, listCategories, listPlaces } from './db';
import { toIsoDate } from './format';
import { computeOrderStats, purchaseBillKc, type OrderStats } from './orderStats';
import { tripKm } from './tripPlan';
import { ME_ID, type Client, type CustomItem, type InvoiceCarry, type InvoiceBatch, type Order, type OrderExpense, type OrderPriceMode, type OrderStatus, type Person } from './types';

// --- odběratelé ---

export async function listClients(): Promise<Client[]> {
  const db = await getDb();
  return db.getAllAsync<Client>('SELECT id, name, ico, dic, address, note FROM clients WHERE is_deleted = 0 ORDER BY name');
}

export async function saveClient(c: Omit<Client, 'id'> & { id?: number | null }): Promise<number> {
  const db = await getDb();
  if (c.id) {
    await db.runAsync('UPDATE clients SET name = ?, ico = ?, dic = ?, address = ?, note = ?, updated_at = ? WHERE id = ?', [
      c.name, c.ico, c.dic, c.address, c.note, new Date().toISOString(), c.id,
    ]);
    return c.id;
  }
  const r = await db.runAsync('INSERT INTO clients (name, ico, dic, address, note) VALUES (?, ?, ?, ?, ?)', [c.name, c.ico, c.dic, c.address, c.note]);
  return r.lastInsertRowId;
}

// Měkké smazání - zakázky a vystavené faktury si odběratele nechají
// (faktura má jeho údaje ve snímku).
export async function deleteClient(id: number): Promise<void> {
  const db = await getDb();
  await db.runAsync('UPDATE clients SET is_deleted = 1, updated_at = ? WHERE id = ?', [new Date().toISOString(), id]);
}

// --- zakázky ---

interface OrderRow {
  id: number;
  name: string;
  client_id: number | null;
  client_name: string | null;
  status: OrderStatus;
  price_mode: OrderPriceMode;
  fixed_price_kc: number | null;
  budget_kc: number | null;
  date_from: string | null;
  date_to: string | null;
  note: string;
  place_ids: string | null;
  created_at: string;
}

const ORDER_SELECT = `SELECT o.id, o.name, o.client_id, c.name as client_name, o.status, o.price_mode, o.fixed_price_kc, o.budget_kc,
    o.date_from, o.date_to, o.note, o.created_at, (SELECT group_concat(place_id) FROM order_places WHERE order_id = o.id) as place_ids
  FROM orders o LEFT JOIN clients c ON c.id = o.client_id`;

function mapOrder(r: OrderRow): Order {
  return {
    id: r.id,
    name: r.name,
    clientId: r.client_id,
    clientName: r.client_name,
    status: r.status,
    priceMode: r.price_mode,
    fixedPriceKc: r.fixed_price_kc,
    budgetKc: r.budget_kc,
    dateFrom: r.date_from,
    dateTo: r.date_to,
    note: r.note,
    placeIds: r.place_ids ? r.place_ids.split(',').map(Number) : [],
    createdAt: r.created_at,
  };
}

export async function listOrders(): Promise<Order[]> {
  const db = await getDb();
  return (await db.getAllAsync<OrderRow>(`${ORDER_SELECT} WHERE o.is_deleted = 0 ORDER BY o.created_at DESC`)).map(mapOrder);
}

export async function getOrder(id: number): Promise<Order | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<OrderRow>(`${ORDER_SELECT} WHERE o.id = ?`, [id]);
  return row ? mapOrder(row) : null;
}

export type OrderFields = Omit<Order, 'id' | 'clientName' | 'createdAt'>;

export async function saveOrder(id: number | null, f: OrderFields): Promise<number> {
  const db = await getDb();
  const params = [f.name, f.clientId, f.status, f.priceMode, f.fixedPriceKc, f.budgetKc, f.dateFrom, f.dateTo, f.note];
  let orderId = id;
  if (orderId) {
    await db.runAsync(
      `UPDATE orders SET name = ?, client_id = ?, status = ?, price_mode = ?, fixed_price_kc = ?, budget_kc = ?, date_from = ?, date_to = ?,
         note = ?, updated_at = ? WHERE id = ?`,
      [...params, new Date().toISOString(), orderId]
    );
  } else {
    const r = await db.runAsync(
      'INSERT INTO orders (name, client_id, status, price_mode, fixed_price_kc, budget_kc, date_from, date_to, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      params
    );
    orderId = r.lastInsertRowId;
  }
  await db.runAsync('DELETE FROM order_places WHERE order_id = ?', [orderId]);
  for (const placeId of f.placeIds) await db.runAsync('INSERT OR IGNORE INTO order_places (order_id, place_id) VALUES (?, ?)', [orderId, placeId]);
  // Automatická zakázka se neukládá - dopočítá se (effectiveOrders), takže
  // změna míst/období se projeví sama; ruční volba se nemění.
  return orderId;
}

// Dřívější práce na nově přidaných místech zakázky - po přidání místa by
// ji automatika (dopočet) započítala do zakázky, proto se nabídne:
// Přiřadit = ruční volba této zakázky; Ne = ručně "bez zakázky". Ruční
// volby jiné zakázky a vyfakturované se nemění.
export async function earlierWorkOnPlaces(orderId: number, placeIds: number[]): Promise<{ recordIds: number[]; tripIds: number[]; invoicedElsewhere: number }> {
  if (placeIds.length === 0) return { recordIds: [], tripIds: [], invoicedElsewhere: 0 };
  const db = await getDb();
  const eff = await effectiveOrders();
  const today = toIsoDate(new Date());
  const ph = placeIds.map(() => '?').join(', ');
  const recs = await db.getAllAsync<{ id: number; date: string; order_manual: number; invoice_batch_id: number | null; order_id: number | null }>(
    `SELECT id, date, order_manual, invoice_batch_id, order_id FROM day_work_records WHERE place_id IN (${ph})`,
    placeIds
  );
  const trips = await db.getAllAsync<{ id: number; start_at: string; order_manual: number; invoice_batch_id: number | null }>(
    `SELECT id, start_at, order_manual, invoice_batch_id FROM trips WHERE is_deleted = 0 AND is_private = 0 AND (to_place_id IN (${ph}) OR from_place_id IN (${ph}))`,
    [...placeIds, ...placeIds]
  );
  return {
    recordIds: recs.filter((r) => r.date < today && r.order_manual === 0 && r.invoice_batch_id === null && eff.records.get(r.id) === orderId).map((r) => r.id),
    tripIds: trips
      .filter((t) => toIsoDate(new Date(t.start_at)) < today && t.order_manual === 0 && t.invoice_batch_id === null && eff.trips.get(t.id) === orderId)
      .map((t) => t.id),
    invoicedElsewhere: recs.filter((r) => r.invoice_batch_id !== null && r.order_id !== orderId).length,
  };
}

// Ano = ruční volba této zakázky (order_manual = 1, změna míst ji nezmění);
// Ne = ručně "bez zakázky".
export async function resolveEarlierWork(orderId: number, ids: { recordIds: number[]; tripIds: number[] }, assign: boolean): Promise<void> {
  const db = await getDb();
  const order = assign ? orderId : -1;
  for (const id of ids.recordIds) await db.runAsync('UPDATE day_work_records SET order_id = ?, order_manual = 1 WHERE id = ? AND invoice_batch_id IS NULL', [order, id]);
  for (const id of ids.tripIds) await db.runAsync('UPDATE trips SET order_id = ?, order_manual = 1 WHERE id = ? AND invoice_batch_id IS NULL', [order, id]);
}

export async function deleteOrder(id: number): Promise<void> {
  const db = await getDb();
  await db.runAsync('UPDATE orders SET is_deleted = 1, updated_at = ? WHERE id = ?', [new Date().toISOString(), id]);
  // Smazaná zakázka: nevyfakturovaná práce je zase nepřiřazená (i ruční volba).
  await db.runAsync('UPDATE day_work_records SET order_id = NULL, order_manual = 0 WHERE order_id = ? AND invoice_batch_id IS NULL', [id]);
  await db.runAsync('UPDATE trips SET order_id = NULL, order_manual = 0 WHERE order_id = ? AND invoice_batch_id IS NULL', [id]);
}

// Ruční přeřazení (orderId -1 = "bez zakázky", null = vrátit automatice).
// Vyfakturovanou položku nejde přeřadit (WHERE invoice_batch_id IS NULL).
export async function setRecordOrder(recordId: number, orderId: number | null): Promise<void> {
  const db = await getDb();
  await db.runAsync('UPDATE day_work_records SET order_id = ?, order_manual = ? WHERE id = ? AND invoice_batch_id IS NULL', [orderId, orderId === null ? 0 : 1, recordId]);
}

export async function setTripOrder(tripId: number, orderId: number | null): Promise<void> {
  const db = await getDb();
  await db.runAsync('UPDATE trips SET order_id = ?, order_manual = ? WHERE id = ? AND invoice_batch_id IS NULL', [orderId, orderId === null ? 0 : 1, tripId]);
}

// Kam by položka spadla automaticky (štítek "Automaticky podle místa → X").
export function autoOrderFor(orders: Order[], placeId: number | null, date: string): Order | null {
  const id = orderForPlace(orders.filter((o) => o.placeIds.length > 0), placeId, date);
  return orders.find((o) => o.id === id) ?? null;
}

// --- hromadné přiřazení (detail zakázky → Přidat nepřiřazenou práci) ---

export interface UnassignedRecord {
  id: number;
  date: string;
  categoryName: string;
  quantity: number;
  unit: 'hour' | 'day' | 'km';
  amountKc: number;
  placeId: number | null;
  workerId: number;
  manualNone: boolean; // ručně "bez zakázky"
}

// Nepřiřazená = bez zakázky (automaticky i ručně) a nevyfakturovaná.
export async function listUnassignedRecords(): Promise<UnassignedRecord[]> {
  const db = await getDb();
  const eff = await effectiveOrders();
  const rows = (
    await db.getAllAsync<{ id: number; date: string; name: string; quantity: number; unit: 'hour' | 'day' | 'km'; rate_kc: number; surcharge_pct: number; place_id: number | null; worker_id: number; order_id: number | null }>(
      `SELECT r.id, r.date, c.name, r.quantity, r.unit, r.rate_kc, r.surcharge_pct, r.place_id, r.worker_id, r.order_id
       FROM day_work_records r JOIN work_categories c ON c.id = r.category_id
       WHERE r.invoice_batch_id IS NULL ORDER BY r.date DESC, r.id`
    )
  ).filter((r) => (eff.records.get(r.id) ?? null) === null);
  return rows.map((r) => ({
    id: r.id, date: r.date, categoryName: r.name, quantity: r.quantity, unit: r.unit, amountKc: r.quantity * r.rate_kc * (1 + r.surcharge_pct / 100),
    placeId: r.place_id, workerId: r.worker_id, manualNone: r.order_id === -1,
  }));
}

export interface UnassignedTrip {
  id: number;
  startAt: string;
  km: number;
  fromPlaceId: number | null;
  toPlaceId: number | null;
  driverId: number;
  isPrivate: boolean; // zatím soukromá (nepatří k práci); zakázka z ní udělá služební
  fromText: string; // ruční jízda
  toText: string;
}

export async function listUnassignedTrips(): Promise<UnassignedTrip[]> {
  const db = await getDb();
  const eff = await effectiveOrders();
  const rows = (
    await db.getAllAsync<{ id: number; start_at: string; distance_m: number; road_distance_m: number | null; km_override: number | null; from_place_id: number | null; to_place_id: number | null; driver_id: number; from_text: string; to_text: string }>(
      `SELECT id, start_at, distance_m, road_distance_m, km_override, from_place_id, to_place_id, driver_id, from_text, to_text FROM trips
       WHERE is_deleted = 0 AND is_private = 0 AND invoice_batch_id IS NULL ORDER BY start_at DESC`
    )
  ).filter((t) => (eff.trips.get(t.id) ?? null) === null);
  return rows.map((t) => ({
    id: t.id, startAt: t.start_at, km: tripKm({ kmOverride: t.km_override, distanceM: t.distance_m, roadDistanceM: t.road_distance_m }),
    fromPlaceId: t.from_place_id, toPlaceId: t.to_place_id, driverId: t.driver_id, isPrivate: eff.privateTrips.has(t.id),
    fromText: t.from_text, toText: t.to_text,
  }));
}

// Výdaje a položky patří vždy zakázce - "nepřiřazené" = ze smazaných zakázek.
export async function listOrphanExpenses(): Promise<(OrderExpense & { orderName: string })[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<ExpenseRow & { orderName: string }>(
    `SELECT ${EXPENSE_COLUMNS}, o.name as orderName FROM order_expenses e JOIN orders o ON o.id = e.order_id
     WHERE e.is_deleted = 0 AND e.invoice_batch_id IS NULL AND o.is_deleted = 1 ORDER BY e.date DESC`
  );
  return rows.map((r) => ({ ...mapExpense(r), orderName: r.orderName }));
}

export async function listOrphanItems(): Promise<(CustomItem & { orderName: string })[]> {
  const db = await getDb();
  return db.getAllAsync(
    `SELECT ${ITEM_COLUMNS}, o.name as orderName FROM order_items i JOIN orders o ON o.id = i.order_id
     WHERE i.is_deleted = 0 AND i.invoice_batch_id IS NULL AND o.is_deleted = 1 ORDER BY i.date DESC, i.id DESC`
  );
}

// Hromadně a ručně (automatika je pak nezmění). Vyfakturované se přeskočí.
export async function assignToOrder(orderId: number, ids: { recordIds: number[]; tripIds: number[]; expenseIds: number[]; itemIds?: number[] }): Promise<void> {
  const db = await getDb();
  await db.withExclusiveTransactionAsync(async (txn) => {
    for (const id of ids.recordIds) await txn.runAsync('UPDATE day_work_records SET order_id = ?, order_manual = 1 WHERE id = ? AND invoice_batch_id IS NULL', [orderId, id]);
    for (const id of ids.tripIds) await txn.runAsync('UPDATE trips SET order_id = ?, order_manual = 1 WHERE id = ? AND invoice_batch_id IS NULL', [orderId, id]);
    for (const id of ids.expenseIds) await txn.runAsync('UPDATE order_expenses SET order_id = ? WHERE id = ? AND invoice_batch_id IS NULL', [orderId, id]);
    for (const id of ids.itemIds ?? []) await txn.runAsync('UPDATE order_items SET order_id = ? WHERE id = ? AND invoice_batch_id IS NULL', [orderId, id]);
  });
}

// --- automatické přiřazení ---

// Zakázka, které místo patří a do jejíhož období den spadá (nejnovější).
export function orderForPlace(orders: Order[], placeId: number | null, date: string): number | null {
  if (placeId === null) return null;
  const match = orders.find(
    (o) => o.placeIds.includes(placeId) && (!o.dateFrom || o.dateFrom <= date) && (!o.dateTo || o.dateTo >= date)
  );
  return match?.id ?? null;
}

// NETRIVIÁLNÍ ROZHODNUTÍ (migrace v8) - automatická zakázka se NEUKLÁDÁ,
// jen dopočítává (otevření dne nic nezapisuje). Do DB jde jen ruční volba
// (order_manual = 1), hromadné přiřazení a vytvoření podkladu k faktuře
// (zakázka se u vyfakturovaných zafixuje). Pravidla dopočtu:
// - vyfakturovaná -> uložená zakázka podkladu; ruční -> uložená (-1 = žádná);
// - jinak podle místa položky a období zakázky; moje položka bez místa podle
//   mých pobytů dne (jen když patří jediné zakázce); kolega bez místa a
//   práce přidaná bez polohy (v15) nikam;
// - přejezd podle místa příjezdu, jinak odjezdu; ručně soukromý nikam (ani
//   s ruční zakázkou, dokud není vyfakturovaný).
// Který přejezd je soukromý automaticky: tripKind.ts.
export interface EffectiveOrders {
  records: Map<number, number | null>;
  trips: Map<number, number | null>;
  privateTrips: Set<number>; // platný stav: ruční volba, jinak automatika
  autoPrivate: Set<number>; // co by řekla automatika
  privateOrder: Map<number, number>; // ručně soukromá jízda -> zakázka, do které by jinak patřila
}

export async function effectiveOrders(): Promise<EffectiveOrders> {
  const db = await getDb();
  const orders = await listOrders();
  const live = new Set(orders.map((o) => o.id));
  const withPlaces = orders.filter((o) => o.placeIds.length > 0);
  const stored = (orderId: number | null) => (orderId !== null && orderId > 0 && live.has(orderId) ? orderId : null);

  const visits = await db.getAllAsync<{ place_id: number; start_at: string }>('SELECT place_id, start_at FROM visits WHERE is_deleted = 0 AND place_id IS NOT NULL');
  const dayOrder = new Map<string, Set<number>>();
  for (const v of visits) {
    const date = toIsoDate(new Date(v.start_at));
    const o = orderForPlace(withPlaces, v.place_id, date);
    if (o === null) continue;
    const set = dayOrder.get(date) ?? new Set<number>();
    set.add(o);
    dayOrder.set(date, set);
  }

  const records = new Map<number, number | null>();
  const recs = await db.getAllAsync<{ id: number; date: string; place_id: number | null; worker_id: number; order_id: number | null; order_manual: number; invoice_batch_id: number | null; no_location: number; unit: string }>(
    'SELECT id, date, place_id, worker_id, order_id, order_manual, invoice_batch_id, no_location, unit FROM day_work_records'
  );
  for (const r of recs) {
    if (r.invoice_batch_id !== null) records.set(r.id, r.order_id !== null && r.order_id > 0 ? r.order_id : null);
    else if (r.order_manual === 1) records.set(r.id, stored(r.order_id));
    else {
      let o = orderForPlace(withPlaces, r.place_id, r.date);
      if (o === null && r.place_id === null && r.worker_id === ME_ID && r.no_location === 0) {
        const set = dayOrder.get(r.date);
        o = set && set.size === 1 ? [...set][0] : null;
      }
      records.set(r.id, o);
    }
  }

  // Kde ten den kdo pracoval (soukromá místa se nepočítají). Moje práce bez
  // místa platí pro všechna pracovní místa dne, samotné km ne.
  const workPlaceIds = new Set((await workPlaces(true)).map((p) => p.id));
  const workedAt = new Set<string>();
  for (const r of recs) {
    if (r.place_id !== null) workedAt.add(`${r.date}|${r.worker_id}|${r.place_id}`);
    else if (r.no_location === 0 && r.worker_id === ME_ID && r.unit !== 'km') workedAt.add(`${r.date}|${r.worker_id}|*`);
  }
  const recordIds = new Set(recs.map((r) => r.id));

  const trips = new Map<number, number | null>();
  const privateTrips = new Set<number>();
  const autoPrivate = new Set<number>();
  const privateOrder = new Map<number, number>();
  const ts = await db.getAllAsync<{ id: number; start_at: string; from_place_id: number | null; to_place_id: number | null; order_id: number | null; order_manual: number; invoice_batch_id: number | null; is_private: number; is_business: number; work_record_id: number | null; driver_id: number | null }>(
    'SELECT id, start_at, from_place_id, to_place_id, order_id, order_manual, invoice_batch_id, is_private, is_business, work_record_id, driver_id FROM trips WHERE is_deleted = 0'
  );
  for (const t of ts) {
    const date = toIsoDate(new Date(t.start_at));
    const invoiced = t.invoice_batch_id !== null;
    const order = invoiced
      ? t.order_id !== null && t.order_id > 0 ? t.order_id : null
      : t.order_manual === 1 ? stored(t.order_id) : (orderForPlace(withPlaces, t.to_place_id, date) ?? orderForPlace(withPlaces, t.from_place_id, date));
    const who = `${date}|${t.driver_id ?? ME_ID}`;
    const toWork = [t.to_place_id, t.from_place_id].some((p) => p !== null && workPlaceIds.has(p) && (workedAt.has(`${who}|${p}`) || workedAt.has(`${who}|*`)));
    const auto = order === null && !toWork && !(t.work_record_id !== null && recordIds.has(t.work_record_id));
    if (auto) autoPrivate.add(t.id);
    if (t.is_private === 1 || (auto && t.is_business === 0)) privateTrips.add(t.id);
    if (t.is_private === 1 && !invoiced) {
      trips.set(t.id, null);
      if (order !== null) privateOrder.set(t.id, order);
    } else trips.set(t.id, order);
  }
  return { records, trips, privateTrips, autoPrivate, privateOrder };
}

// --- výdaje ---

type ExpenseRow = Omit<OrderExpense, 'rebill'> & { rebill: number };
const EXPENSE_COLUMNS = `e.id, e.order_id as orderId, e.date, e.amount_kc as amountKc, e.description, e.category, e.invoice_batch_id as invoiceBatchId,
  e.shop, e.doc_number as docNumber, e.paid_by as paidBy, e.note, e.rebill, e.markup_pct as markupPct`;
const mapExpense = (r: ExpenseRow): OrderExpense => ({
  id: r.id, orderId: r.orderId, date: r.date, amountKc: r.amountKc, description: r.description, category: r.category, invoiceBatchId: r.invoiceBatchId,
  shop: r.shop, docNumber: r.docNumber, paidBy: r.paidBy, note: r.note, rebill: r.rebill === 1, markupPct: r.markupPct,
});
const ITEM_COLUMNS = 'i.id, i.order_id as orderId, i.date, i.description, i.quantity, i.unit, i.unit_price_kc as unitPriceKc, i.note, i.invoice_batch_id as invoiceBatchId';

// `deleted`: smazané (koš zakázky).
export async function listExpenses(orderId: number, deleted = false): Promise<OrderExpense[]> {
  const db = await getDb();
  return (await db.getAllAsync<ExpenseRow>(`SELECT ${EXPENSE_COLUMNS} FROM order_expenses e WHERE e.order_id = ? AND e.is_deleted = ? ORDER BY e.date DESC, e.id DESC`, [orderId, deleted ? 1 : 0])).map(mapExpense);
}

export async function listCustomItems(orderId: number, deleted = false): Promise<CustomItem[]> {
  const db = await getDb();
  return db.getAllAsync<CustomItem>(`SELECT ${ITEM_COLUMNS} FROM order_items i WHERE i.order_id = ? AND i.is_deleted = ? ORDER BY i.date, i.id`, [orderId, deleted ? 1 : 0]);
}

// Nepřeúčtovaný výdaj žádná faktura nezamyká, do zákazníkovy částky nevstoupil.
export const expenseLocked = (e: OrderExpense) => e.rebill && e.invoiceBatchId !== null;

type ExpenseFields = Pick<OrderExpense, 'date' | 'amountKc' | 'description' | 'category'> & Partial<Pick<OrderExpense, 'shop' | 'docNumber' | 'paidBy' | 'note' | 'rebill' | 'markupPct'>>;

export async function addExpense(orderId: number, e: ExpenseFields): Promise<void> {
  const db = await getDb();
  await db.runAsync('INSERT INTO order_expenses (order_id, date, amount_kc, description, category, shop, doc_number, paid_by, note, rebill, markup_pct) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [
    orderId, e.date, e.amountKc, e.description, e.category, e.shop ?? '', e.docNumber ?? '', e.paidBy ?? null, e.note ?? '', e.rebill ? 1 : 0, e.markupPct ?? 0,
  ]);
}

// --- podklady k faktuře ---

export async function listInvoiceBatches(orderId: number | null = null): Promise<InvoiceBatch[]> {
  const db = await getDb();
  return db.getAllAsync<InvoiceBatch>(
    `SELECT id, order_id as orderId, created_at as createdAt, total_kc as totalKc, note, status, paid_at as paidAt
     FROM invoice_batches WHERE is_deleted = 0 ${orderId !== null ? 'AND order_id = ?' : ''} ORDER BY created_at DESC`,
    orderId !== null ? [orderId] : []
  );
}

// Vše nevyfakturované u zakázky -> jeden podklad (žádné dvojí účtování).
// Filtr podle pracovníka (doplněk etapy 5): jen jeho položky a jízdy, kde
// řídil; výdaje patří zakázce, ne pracovníkovi -> jen podklad bez filtru.
export async function createInvoiceBatch(order: Order, totalKc: number, note: string, workerId: number | null = null): Promise<number> {
  const db = await getDb();
  let batchId = 0;
  // Stejné položky, jaké ukazuje přehled zakázky (dopočtená zakázka); při
  // fakturaci se zakázka u položek zafixuje (order_id).
  const eff = await effectiveOrders();
  const recs = await db.getAllAsync<{ id: number; worker_id: number }>('SELECT id, worker_id FROM day_work_records WHERE invoice_batch_id IS NULL');
  const trs = await db.getAllAsync<{ id: number; driver_id: number }>('SELECT id, driver_id FROM trips WHERE invoice_batch_id IS NULL AND is_deleted = 0');
  const recordIds = recs.filter((r) => eff.records.get(r.id) === order.id && (workerId === null || r.worker_id === workerId)).map((r) => r.id);
  const tripIds = trs.filter((t) => eff.trips.get(t.id) === order.id && (workerId === null || t.driver_id === workerId)).map((t) => t.id);
  await db.withExclusiveTransactionAsync(async (txn) => {
    const r = await txn.runAsync('INSERT INTO invoice_batches (order_id, total_kc, note) VALUES (?, ?, ?)', [order.id, totalKc, note]);
    batchId = r.lastInsertRowId;
    for (const id of recordIds) await txn.runAsync('UPDATE day_work_records SET invoice_batch_id = ?, order_id = ? WHERE id = ? AND invoice_batch_id IS NULL', [batchId, order.id, id]);
    for (const id of tripIds) await txn.runAsync('UPDATE trips SET invoice_batch_id = ?, order_id = ? WHERE id = ? AND invoice_batch_id IS NULL', [batchId, order.id, id]);
    if (workerId === null) {
      await txn.runAsync('UPDATE order_expenses SET invoice_batch_id = ? WHERE order_id = ? AND invoice_batch_id IS NULL AND is_deleted = 0', [batchId, order.id]);
      await txn.runAsync('UPDATE order_items SET invoice_batch_id = ? WHERE order_id = ? AND invoice_batch_id IS NULL AND is_deleted = 0', [batchId, order.id]);
    }
    if (order.status === 'done') await txn.runAsync("UPDATE orders SET status = 'invoiced' WHERE id = ?", [order.id]);
  });
  return batchId;
}

export async function setInvoiceBatchPaid(batch: InvoiceBatch, paid: boolean): Promise<void> {
  const db = await getDb();
  await db.runAsync('UPDATE invoice_batches SET status = ?, paid_at = ? WHERE id = ?', [paid ? 'paid' : 'invoiced', paid ? new Date().toISOString() : null, batch.id]);
  // Faktura vystavená z tohoto podkladu má stejný stav platby.
  await db.runAsync("UPDATE invoices SET status = ?, paid_at = ? WHERE invoice_batch_id = ? AND status IN ('issued', 'paid')", [paid ? 'paid' : 'issued', paid ? new Date().toISOString() : null, batch.id]);
  const open = await db.getFirstAsync<{ c: number }>("SELECT COUNT(*) as c FROM invoice_batches WHERE order_id = ? AND status = 'invoiced' AND is_deleted = 0", [batch.orderId]);
  if (paid && open?.c === 0) await db.runAsync("UPDATE orders SET status = 'paid' WHERE id = ? AND status = 'invoiced'", [batch.orderId]);
}

// Zrušení podkladu - položky jsou zase "nevyfakturované". Faktura
// vystavená z podkladu je tím zrušená (číslo se znovu nepoužije) a zbytky
// dřívějších faktur, které převzala, jsou zase k fakturaci.
export async function deleteInvoiceBatch(batch: InvoiceBatch): Promise<void> {
  const db = await getDb();
  await db.withExclusiveTransactionAsync(async (txn) => {
    await txn.runAsync('UPDATE invoice_batches SET is_deleted = 1 WHERE id = ?', [batch.id]);
    const now = new Date().toISOString();
    await txn.runAsync(
      `UPDATE invoices SET remainder_consumed_by = NULL
       WHERE remainder_consumed_by IN (SELECT id FROM invoices WHERE invoice_batch_id = ? AND status != 'draft')`,
      [batch.id]
    );
    await txn.runAsync("UPDATE invoices SET status = 'cancelled', cancelled_at = ?, updated_at = ? WHERE invoice_batch_id = ? AND status != 'draft'", [now, now, batch.id]);
    for (const table of ['day_work_records', 'trips', 'order_expenses', 'order_items']) {
      await txn.runAsync(`UPDATE ${table} SET invoice_batch_id = NULL WHERE invoice_batch_id = ?`, [batch.id]);
    }
  });
}

// Zbytky hodin "nechat k fakturaci později" z vystavených faktur zakázky,
// které ještě žádná další vystavená faktura nepřevzala. Patří do
// Nevyfakturováno a předvyplní se do příští faktury ze zakázky.
export async function pendingCarries(orderId: number): Promise<InvoiceCarry[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ id: number; number: string; remainder_hours: number; remainder_rate_kc: number; remainder_work: string | null }>(
    `SELECT id, number, remainder_hours, remainder_rate_kc, remainder_work FROM invoices
     WHERE order_id = ? AND status IN ('issued', 'paid') AND remainder_mode = 'carry' AND remainder_consumed_by IS NULL AND is_deleted = 0
     ORDER BY issued_at, id`,
    [orderId]
  );
  return rows.map((r) => ({ invoiceId: r.id, number: r.number, hours: r.remainder_hours, rateKc: r.remainder_rate_kc, work: r.remainder_work ?? 'Práce' }));
}

// --- přehled zakázky ---

export interface OrderDetail {
  order: Order;
  stats: OrderStats;
  expenses: OrderExpense[];
  items: CustomItem[];
  batches: InvoiceBatch[];
  fuelParts: FuelPart[];
  firstDate: string | null;
  lastDate: string | null;
}

// Pracovníci = řidiči (tabulka people, id 1 = já).
export async function listPeople(includeDeleted = false): Promise<Person[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ id: number; name: string; is_me: number; rate_hour_kc: number | null; rate_day_kc: number | null; billable: number | null }>(
    `SELECT id, name, is_me, rate_hour_kc, rate_day_kc, billable FROM people ${includeDeleted ? '' : 'WHERE is_deleted = 0'} ORDER BY is_me DESC, name`
  );
  return rows.map((r) => ({ id: r.id, name: r.name, isMe: r.is_me === 1, rateHourKc: r.rate_hour_kc, rateDayKc: r.rate_day_kc, billable: r.billable !== 0 }));
}

export async function savePerson(p: Omit<Person, 'id' | 'isMe'> & { id?: number | null }): Promise<number> {
  const db = await getDb();
  if (p.id) {
    await db.runAsync('UPDATE people SET name = ?, rate_hour_kc = ?, rate_day_kc = ?, billable = ? WHERE id = ?', [p.name, p.rateHourKc, p.rateDayKc, p.billable ? 1 : 0, p.id]);
    return p.id;
  }
  const r = await db.runAsync('INSERT INTO people (name, is_me, rate_hour_kc, rate_day_kc, billable) VALUES (?, 0, ?, ?, ?)', [p.name, p.rateHourKc, p.rateDayKc, p.billable ? 1 : 0]);
  return r.lastInsertRowId;
}

// Měkké smazání - staré zápisy si jméno pracovníka nechají.
export async function deletePerson(id: number): Promise<void> {
  if (id === ME_ID) return;
  const db = await getDb();
  await db.runAsync('UPDATE people SET is_deleted = 1 WHERE id = ?', [id]);
}

// Výchozí vozidlo pro km bez vozidla: stroj s výchozí jednotkou Kč/km.
export async function kmRates(): Promise<{ byId: Map<number, number>; defaultRate: number; defaultName: string | null }> {
  const categories = await listCategories(true);
  const byId = new Map(categories.map((c) => [c.id, c.rates.km]));
  const def = categories.find((c) => !c.isDeleted && c.defaultUnit === 'km') ?? categories.find((c) => !c.isDeleted && c.rates.km > 0);
  return { byId, defaultRate: def?.rates.km ?? 0, defaultName: def?.name ?? null };
}

// Palivo zakázky po strojích (doplní machines.ts): průměr stroje × práce na zakázce.
export interface FuelPart {
  categoryId: number;
  name: string;
  unit: 'h' | 'km';
  onOrder: number; // hodiny / km na zakázce
  totalUsage: number; // hodiny / km stroje celkem
  totalKc: number; // všechna tankování stroje
  kc: number;
  liters: number;
}
export let orderFuelCost: (orderId: number, eff: EffectiveOrders, workerId: number | null) => Promise<FuelPart[]> = async () => [];
export function setOrderFuelCostProvider(fn: typeof orderFuelCost): void {
  orderFuelCost = fn;
}

// Zápisy a jízdy, ze kterých se zakázka počítá. Jediné místo pro detail
// zakázky i rozklik položek (orderItems.ts), ať součty vždy sedí.
export interface OrderRecordRow {
  id: number;
  categoryId: number;
  categoryName: string;
  color: string;
  unit: 'hour' | 'day' | 'km';
  quantity: number;
  rateKc: number;
  surchargePct: number;
  date: string;
  workerId: number;
  invoiceBatchId: number | null;
  note: string;
  timeFrom: string | null;
  timeTo: string | null;
  placeId: number | null;
  noLocation: boolean;
  orderManual: boolean;
}

export async function orderRecords(orderId: number, workerId: number | null, eff: EffectiveOrders): Promise<OrderRecordRow[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<Omit<OrderRecordRow, 'noLocation' | 'orderManual'> & { noLocation: number; orderManual: number }>(
    `SELECT r.id, r.category_id as categoryId, c.name as categoryName, c.color, r.unit, r.quantity, r.rate_kc as rateKc, r.surcharge_pct as surchargePct,
       r.date, r.worker_id as workerId, r.invoice_batch_id as invoiceBatchId, r.note, r.time_from as timeFrom, r.time_to as timeTo,
       r.place_id as placeId, r.no_location as noLocation, r.order_manual as orderManual
     FROM day_work_records r JOIN work_categories c ON c.id = r.category_id ${workerId !== null ? 'WHERE r.worker_id = ?' : ''} ORDER BY r.date, r.id`,
    workerId !== null ? [workerId] : []
  );
  return rows
    .filter((r) => eff.records.get(r.id) === orderId)
    .sort((a, b) => a.date.localeCompare(b.date) || compareStart(a.timeFrom, b.timeFrom)) // rozpis dne podle začátku
    .map((r) => ({ ...r, noLocation: r.noLocation === 1, orderManual: r.orderManual === 1 }));
}

export interface OrderTripRow {
  id: number;
  startAt: string;
  endAt: string;
  fromPlaceId: number | null;
  toPlaceId: number | null;
  driverId: number;
  vehicleName: string | null; // null = výchozí sazba, žádné vozidlo s Kč/km
  km: number;
  rateKc: number;
  isEstimate: boolean;
  orderManual: boolean;
  invoiceBatchId: number | null;
  isManual: boolean; // zapsaná rukou: bez času a trasy
  fromText: string;
  toText: string;
  note: string;
}

// Přejezdy bez km v Práci a strojích (jinak by se počítaly dvakrát).
export async function orderTrips(orderId: number, workerId: number | null, eff: EffectiveOrders): Promise<OrderTripRow[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<{
    id: number; start_at: string; end_at: string; distance_m: number; road_distance_m: number | null; km_override: number | null; vehicle_category_id: number | null;
    vehicle_name: string | null; invoice_batch_id: number | null; from_place_id: number | null; to_place_id: number | null; driver_id: number | null; is_estimate: number; order_manual: number;
    is_manual: number; from_text: string; to_text: string; purpose: string | null;
  }>(
    `SELECT t.id, t.start_at, t.end_at, t.distance_m, t.road_distance_m, t.km_override, t.vehicle_category_id, c.name as vehicle_name, t.invoice_batch_id,
       t.from_place_id, t.to_place_id, t.driver_id, t.is_estimate, t.order_manual, t.is_manual, t.from_text, t.to_text, t.purpose
     FROM trips t LEFT JOIN work_categories c ON c.id = t.vehicle_category_id
     WHERE t.is_deleted = 0 ${workerId !== null ? 'AND t.driver_id = ?' : ''}
       AND (t.work_record_id IS NULL OR NOT EXISTS (SELECT 1 FROM day_work_records r WHERE r.id = t.work_record_id))
     ORDER BY t.start_at, t.id`,
    workerId !== null ? [workerId] : []
  );
  const rates = await kmRates();
  return rows
    .filter((t) => eff.trips.get(t.id) === orderId)
    .map((t) => ({
      id: t.id, startAt: t.start_at, endAt: t.end_at, fromPlaceId: t.from_place_id, toPlaceId: t.to_place_id, driverId: t.driver_id ?? ME_ID,
      vehicleName: t.vehicle_name ?? rates.defaultName,
      km: tripKm({ kmOverride: t.km_override, distanceM: t.distance_m, roadDistanceM: t.road_distance_m }),
      rateKc: (t.vehicle_category_id !== null ? rates.byId.get(t.vehicle_category_id) : undefined) ?? rates.defaultRate,
      isEstimate: t.is_estimate === 1 && t.km_override === null, orderManual: t.order_manual === 1, invoiceBatchId: t.invoice_batch_id,
      isManual: t.is_manual === 1, fromText: t.from_text, toText: t.to_text, note: t.purpose ?? '',
    }));
}

// workerId: přehled jen pro jednoho pracovníka (podklad, export); bez
// výdajů, nákupů a položek, ty patří celé zakázce.
export async function getOrderDetail(orderId: number, workerId: number | null = null, effIn?: EffectiveOrders): Promise<OrderDetail | null> {
  const order = await getOrder(orderId);
  if (!order) return null;
  const eff = effIn ?? (await effectiveOrders());
  const records = await orderRecords(orderId, workerId, eff);
  const trips = await orderTrips(orderId, workerId, eff);
  const dates = [...records.map((r) => r.date), ...trips.map((t) => toIsoDate(new Date(t.startAt)))].sort();
  const [allExpenses, allItems, batches, people, fuelParts, dayNotes] = await Promise.all([
    listExpenses(orderId),
    listCustomItems(orderId),
    listInvoiceBatches(orderId),
    listPeople(true),
    orderFuelCost(orderId, eff, workerId),
    dates.length > 0 ? getDayNotesBetween(dates[0], dates[dates.length - 1]) : Promise.resolve(new Map<string, string>()),
  ]);
  const expenses = workerId === null ? allExpenses : [];
  const items = workerId === null ? allItems : [];
  const stats = computeOrderStats({
    priceMode: order.priceMode,
    fixedPriceKc: order.fixedPriceKc,
    budgetKc: order.budgetKc,
    records,
    trips: trips.map((t) => ({ km: t.km, rateKc: t.rateKc, date: toIsoDate(new Date(t.startAt)), invoiceBatchId: t.invoiceBatchId })),
    dayNotes,
    expenses: expenses.map((e) => ({ amountKc: e.amountKc, category: e.category, date: e.date, billKc: purchaseBillKc(e), invoiceBatchId: e.invoiceBatchId })),
    items,
    fuelCostKc: fuelParts.reduce((sum, p) => sum + p.kc, 0),
    fuelLiters: fuelParts.reduce((sum, p) => sum + p.liters, 0),
    invoicedKc: batches.reduce((s, b) => s + b.totalKc, 0),
    people: new Map(people.map((p) => [p.id, p.name])),
  });
  // Zbytky z dřívějších faktur ("nechat k fakturaci později") - celá zakázka.
  if (workerId === null) {
    for (const c of await pendingCarries(orderId)) stats.unbilledKc += Math.round(c.hours * c.rateKc * 100) / 100;
  }
  return { order, stats, expenses, items, batches, fuelParts, firstDate: dates[0] ?? null, lastDate: dates[dates.length - 1] ?? null };
}

// Období zakázky pro zobrazení i exporty: od nejstaršího do nejnovějšího
// dne práce přiřazené k zakázce (zápisy + přejezdy, stejné dny jako "Po
// dnech"); běžící zakázka končí "dosud" (to = null). Bez přiřazené práce
// datum vytvoření. Ruční "od/do" zakázky slouží jen k přiřazování práce -
// "od" se při založení předvyplní dneškem a nesmí přebít skutečnou práci.
export function orderPeriod(d: OrderDetail): { from: string; to: string | null } {
  const running = d.order.status === 'preparing' || d.order.status === 'running';
  if (!d.firstDate || !d.lastDate) {
    const created = toIsoDate(new Date(d.order.createdAt));
    return { from: created, to: running ? null : created };
  }
  return { from: d.firstDate, to: running ? null : d.lastDate };
}

// Přehled pro seznam (nevyfakturováno, čeká na platbu, rozpočet).
export interface OrderSummary {
  order: Order;
  unbilledKc: number;
  awaitingPaymentKc: number;
  ratesTotalKc: number;
  budgetPct: number | null;
  placeCount: number;
}

export async function listOrderSummaries(): Promise<OrderSummary[]> {
  const orders = await listOrders();
  const eff = await effectiveOrders();
  const out: OrderSummary[] = [];
  for (const o of orders) {
    const detail = await getOrderDetail(o.id, null, eff);
    if (!detail) continue;
    out.push({
      order: o,
      unbilledKc: detail.stats.unbilledKc,
      awaitingPaymentKc: detail.batches.filter((b) => b.status === 'invoiced').reduce((s, b) => s + b.totalKc, 0),
      ratesTotalKc: detail.stats.ratesTotalKc,
      budgetPct: detail.stats.budgetPct,
      placeCount: o.placeIds.length,
    });
  }
  return out;
}

export async function workPlaces(includeDeleted = false) {
  return (await listPlaces(includeDeleted)).filter((p) => !p.isPrivate && !p.isHome);
}

