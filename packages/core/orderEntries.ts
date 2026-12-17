// „+ Přidat“ v zakázce: ruční jízda, nákup / výdaj a vlastní položka (práci
// bez polohy řeší orderWork.ts), jejich úprava a koš zakázky.
//
// NETRIVIÁLNÍ ROZHODNUTÍ - ruční jízda je obyčejný přejezd (trips) s příznakem
// is_manual, ne nová tabulka: do km zakázky, knihy jízd, výkazů i faktur se
// tak počítá stejně jako jízda z telefonu. Čas nemá (začátek = konec =
// poledne dne) a sladění s pobyty se jí nikdy nedotkne.

import { addDayRecord, getDb, markEditedAfterClose } from './db';
import { formatKc, formatNumberCs, formatQuantity, toIsoDate } from './format';
import { listOrderWork } from './orderWork';
import { addExpense, effectiveOrders, expenseLocked, kmRates, listCustomItems, listExpenses } from './orders';
import { customItemKc, customItemQuantity, purchaseBillKc } from './orderStats';
import { ITEM_UNITS, ME_ID, type CustomItem, type DayWorkRecordWithCategory, type OrderExpense, type WorkCategory } from './types';
import { recordAmountKc } from './workCalc';

export type EntryKind = 'work' | 'trip' | 'purchase' | 'item';
export const ENTRY_LABEL: Record<EntryKind, string> = { work: 'Práce', trip: 'Jízda', purchase: 'Nákup / výdaj', item: 'Položka' };
export const MANUAL_TRIP_LABEL = 'ruční jízda';
export const FIXED_PRICE_HINT = 'Zakázka má pevnou cenu. Tenhle nákup se k ní přičte; když už v ceně je, přepínač vypni.';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const checkDay = (date: string) => {
  if (!DAY.test(date) || Number.isNaN(Date.parse(date))) throw new Error('Vyber datum.');
};

// --- ruční jízda ---

export interface ManualTrip {
  id: number;
  date: string;
  from: string;
  to: string;
  km: number;
  vehicleId: number | null;
  driverId: number;
  isPrivate: boolean;
  note: string;
  invoiced: boolean;
  amountKc: number; // soukromá = 0
}
export type ManualTripDraft = Pick<ManualTrip, 'date' | 'from' | 'to' | 'vehicleId' | 'driverId' | 'isPrivate' | 'note'> & { km: number | null };

// I soukromé: do zakázky se nepočítají, ale musí jít najít a opravit.
export async function listManualTrips(orderId: number, deleted = false): Promise<ManualTrip[]> {
  const db = await getDb();
  const [rows, eff, rates] = await Promise.all([
    db.getAllAsync<{ id: number; start_at: string; from_text: string; to_text: string; km: number; vehicle_category_id: number | null; driver_id: number | null; is_private: number; purpose: string | null; invoice_batch_id: number | null; order_id: number | null }>(
      `SELECT id, start_at, from_text, to_text, COALESCE(km_override, 0) as km, vehicle_category_id, driver_id, is_private, purpose, invoice_batch_id, order_id
       FROM trips WHERE is_manual = 1 AND is_deleted = ? ORDER BY start_at DESC, id DESC`,
      [deleted ? 1 : 0]
    ),
    effectiveOrders(),
    kmRates(),
  ]);
  return rows
    .filter((t) => (deleted ? t.order_id : (eff.trips.get(t.id) ?? eff.privateOrder.get(t.id))) === orderId)
    .map((t) => ({
      id: t.id, date: toIsoDate(new Date(t.start_at)), from: t.from_text, to: t.to_text, km: t.km, vehicleId: t.vehicle_category_id, driverId: t.driver_id ?? ME_ID,
      isPrivate: t.is_private === 1, note: t.purpose ?? '', invoiced: t.invoice_batch_id !== null,
      amountKc: t.is_private === 1 ? 0 : t.km * ((t.vehicle_category_id !== null ? rates.byId.get(t.vehicle_category_id) : undefined) ?? rates.defaultRate),
    }));
}

export const tripDraftOf = (t: ManualTrip): ManualTripDraft => ({ date: t.date, from: t.from, to: t.to, km: t.km, vehicleId: t.vehicleId, driverId: t.driverId, isPrivate: t.isPrivate, note: t.note });
export function newTripDraft(date: string, categories: WorkCategory[]): ManualTripDraft {
  const vehicles = categories.filter((c) => !c.isDeleted && c.rates.km > 0);
  const vehicle = vehicles.find((c) => c.defaultUnit === 'km') ?? vehicles[0];
  return { date, from: '', to: '', km: null, vehicleId: vehicle?.id ?? null, driverId: ME_ID, isPrivate: false, note: '' };
}

export async function saveManualTrip(orderId: number, original: ManualTrip | null, d: ManualTripDraft): Promise<void> {
  if (original?.invoiced) throw new Error('Vyfakturovaná jízda nejde změnit.');
  checkDay(d.date);
  if (!d.from.trim() || !d.to.trim()) throw new Error('Napiš, odkud a kam se jelo.');
  if (d.km === null || !(d.km > 0)) throw new Error('Zadej počet km.');
  if (d.vehicleId === null) throw new Error('Vyber auto nebo stroj, určuje sazbu za km.');
  const [y, m, day] = d.date.split('-').map(Number);
  const noon = new Date(y, m - 1, day, 12).toISOString();
  const db = await getDb();
  const values = [noon, noon, d.from.trim(), d.to.trim(), d.km, d.vehicleId, d.driverId, d.isPrivate ? 1 : 0, d.isPrivate ? 0 : 1, d.note.trim(), orderId];
  let id = original?.id ?? null;
  if (id !== null) {
    await db.runAsync(
      `UPDATE trips SET start_at = ?, end_at = ?, from_text = ?, to_text = ?, km_override = ?, vehicle_category_id = ?, driver_id = ?, is_private = ?, is_business = ?, purpose = ?, order_id = ?,
         order_manual = 1, user_edited = 1 WHERE id = ? AND is_manual = 1 AND invoice_batch_id IS NULL`,
      [...values, id]
    );
  } else {
    const r = await db.runAsync(
      `INSERT INTO trips (start_at, end_at, from_text, to_text, km_override, vehicle_category_id, driver_id, is_private, is_business, purpose, order_id,
         order_manual, user_edited, is_manual, vehicle_source, distance_m, is_estimate, point_count, road_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, 1, 'manual', 0, 0, 0, 'none')`,
      values
    );
    id = r.lastInsertRowId;
  }
  await markEditedAfterClose(id);
}

// --- nákup / výdaj ---

export type PurchaseDraft = Omit<OrderExpense, 'id' | 'orderId' | 'invoiceBatchId' | 'amountKc'> & { amountKc: number | null };

export const newPurchaseDraft = (date: string, markupPct: number): PurchaseDraft => ({
  date, amountKc: null, description: '', category: 'material', shop: '', docNumber: '', paidBy: ME_ID, note: '', rebill: true, markupPct,
});
export const purchaseDraftOf = (e: OrderExpense): PurchaseDraft => ({
  date: e.date, amountKc: e.amountKc, description: e.description, category: e.category, shop: e.shop, docNumber: e.docNumber, paidBy: e.paidBy, note: e.note, rebill: e.rebill, markupPct: e.markupPct,
});

export async function savePurchase(orderId: number, original: OrderExpense | null, d: PurchaseDraft): Promise<void> {
  if (original && expenseLocked(original)) throw new Error('Vyfakturovaný nákup nejde změnit.');
  checkDay(d.date);
  if (d.amountKc === null || !(d.amountKc > 0)) throw new Error('Zadej částku z dokladu.');
  if (d.rebill && !d.description.trim()) throw new Error('Napiš, co se koupilo. Popis jde na fakturu.');
  if (!(d.markupPct >= 0)) throw new Error('Přirážka musí být číslo, nejmíň 0.');
  const e = { ...d, amountKc: d.amountKc, description: d.description.trim(), shop: d.shop.trim(), docNumber: d.docNumber.trim(), note: d.note.trim(), markupPct: d.rebill ? d.markupPct : 0 };
  if (!original) return addExpense(orderId, e);
  // Výdaj, který se začne přeúčtovávat, je k fakturaci, i když starší podklad
  // mezitím označil všechno v zakázce.
  await (await getDb()).runAsync(
    `UPDATE order_expenses SET date = ?, amount_kc = ?, description = ?, category = ?, shop = ?, doc_number = ?, paid_by = ?, note = ?, rebill = ?, markup_pct = ?, invoice_batch_id = NULL WHERE id = ?`,
    [e.date, e.amountKc, e.description, e.category, e.shop, e.docNumber, e.paidBy, e.note, e.rebill ? 1 : 0, e.markupPct, original.id]
  );
}

// --- vlastní položka ---

export type ItemDraft = Pick<CustomItem, 'date' | 'description' | 'unit' | 'note'> & { quantity: number | null; unitPriceKc: number | null };

export const newItemDraft = (): ItemDraft => ({ date: null, description: '', quantity: 1, unit: ITEM_UNITS[0], unitPriceKc: null, note: '' });
export const itemDraftOf = (i: CustomItem): ItemDraft => ({ date: i.date, description: i.description, quantity: i.quantity, unit: i.unit, unitPriceKc: i.unitPriceKc, note: i.note });

export async function saveCustomItem(orderId: number, original: CustomItem | null, d: ItemDraft): Promise<void> {
  if (original?.invoiceBatchId) throw new Error('Vyfakturovaná položka nejde změnit.');
  if (d.date) checkDay(d.date);
  if (!d.description.trim()) throw new Error('Napiš popis položky.');
  if (d.quantity === null || !(d.quantity > 0)) throw new Error('Zadej množství.');
  if (d.unitPriceKc === null) throw new Error('Zadej cenu za jednotku.');
  const values = [d.date || null, d.description.trim(), d.quantity, d.unit, d.unitPriceKc, d.note.trim()];
  const db = await getDb();
  if (original) await db.runAsync('UPDATE order_items SET date = ?, description = ?, quantity = ?, unit = ?, unit_price_kc = ?, note = ? WHERE id = ? AND invoice_batch_id IS NULL', [...values, original.id]);
  else await db.runAsync('INSERT INTO order_items (date, description, quantity, unit, unit_price_kc, note, order_id) VALUES (?, ?, ?, ?, ?, ?, ?)', [...values, orderId]);
}

// --- přehled a koš ---

export interface TrashEntry {
  kind: EntryKind;
  id: number;
  date: string | null;
  text: string;
  amountKc: number;
}

export interface OrderEntries {
  work: DayWorkRecordWithCategory[];
  trips: ManualTrip[];
  items: CustomItem[];
  expenses: OrderExpense[];
  trash: TrashEntry[];
}

export const tripText = (t: ManualTrip) => `${t.from} → ${t.to} · ${formatNumberCs(t.km)} km`;
export const itemText = (i: CustomItem) => `${i.description} · ${customItemQuantity(i)} × ${formatKc(i.unitPriceKc)}`;

export async function listOrderEntries(orderId: number): Promise<OrderEntries> {
  const db = await getDb();
  const [work, trips, items, expenses, oldTrips, oldItems, oldExpenses, oldWork] = await Promise.all([
    listOrderWork(orderId), listManualTrips(orderId), listCustomItems(orderId), listExpenses(orderId),
    listManualTrips(orderId, true), listCustomItems(orderId, true), listExpenses(orderId, true),
    db.getAllAsync<{ id: number; record_json: string }>('SELECT id, record_json FROM order_trash WHERE order_id = ?', [orderId]),
  ]);
  const trash: TrashEntry[] = [
    ...oldWork.map((w): TrashEntry => {
      const r = JSON.parse(w.record_json) as DayWorkRecordWithCategory;
      return { kind: 'work', id: w.id, date: r.date, text: `${r.categoryName} · ${formatQuantity(r.quantity, r.unit)}`, amountKc: recordAmountKc(r) };
    }),
    ...oldTrips.map((t): TrashEntry => ({ kind: 'trip', id: t.id, date: t.date, text: tripText(t), amountKc: t.amountKc })),
    ...oldExpenses.map((e): TrashEntry => ({ kind: 'purchase', id: e.id, date: e.date, text: e.description || 'Výdaj', amountKc: purchaseBillKc(e) || e.amountKc })),
    ...oldItems.map((i): TrashEntry => ({ kind: 'item', id: i.id, date: i.date, text: itemText(i), amountKc: customItemKc(i) })),
  ].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
  return { work, trips, items: [...items].reverse(), expenses, trash };
}

const SOFT = {
  trip: { table: 'trips', del: "is_deleted = 1, deleted_by = 'user'", undo: 'is_deleted = 0, deleted_by = NULL', free: 'is_manual = 1 AND invoice_batch_id IS NULL' },
  purchase: { table: 'order_expenses', del: 'is_deleted = 1', undo: 'is_deleted = 0', free: '(rebill = 0 OR invoice_batch_id IS NULL)' },
  item: { table: 'order_items', del: 'is_deleted = 1', undo: 'is_deleted = 0', free: 'invoice_batch_id IS NULL' },
};

// Do koše zakázky (práci bez polohy tam dává deleteOrderWork).
export async function deleteEntry(kind: Exclude<EntryKind, 'work'>, id: number): Promise<void> {
  const s = SOFT[kind];
  const r = await (await getDb()).runAsync(`UPDATE ${s.table} SET ${s.del} WHERE id = ? AND ${s.free}`, [id]);
  if (r.changes === 0) throw new Error('Vyfakturovaný záznam nejde smazat.');
}

export async function restoreEntry(orderId: number, e: Pick<TrashEntry, 'kind' | 'id'>): Promise<void> {
  const db = await getDb();
  if (e.kind !== 'work') {
    await db.runAsync(`UPDATE ${SOFT[e.kind].table} SET ${SOFT[e.kind].undo} WHERE id = ?`, [e.id]);
    return;
  }
  const row = await db.getFirstAsync<{ record_json: string }>('SELECT record_json FROM order_trash WHERE id = ?', [e.id]);
  if (!row) return;
  const r = JSON.parse(row.record_json) as DayWorkRecordWithCategory;
  await addDayRecord({
    date: r.date, categoryId: r.categoryId, quantity: r.quantity, unit: r.unit, rateKc: r.rateKc, surchargePct: r.surchargePct, source: r.source,
    orderId, workerId: r.workerId, timeFrom: r.timeFrom, timeTo: r.timeTo, note: r.note, noLocation: true,
  });
  await db.runAsync('DELETE FROM order_trash WHERE id = ?', [e.id]);
}
