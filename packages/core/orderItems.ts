// Rozklik položky zakázky až ke zdroji dat: ze kterých zápisů, jízd,
// tankování a výdajů se řádek v zakázce skládá a jak se spočítal.
//
// NETRIVIÁLNÍ ROZHODNUTÍ
// - Řádky jsou tytéž záznamy, ze kterých počítá detail zakázky (orderRecords
//   a orderTrips v orders.ts), takže součet nemůže vyjít jinak.
// - Km stroje („Tatra … + 16 km“) účtuje ZÁPIS v km. Jízdy, ze kterých
//   vznikl, jsou pod ním jen jako vysvětlení a podruhé se nesčítají.
// - Palivo není součet účtenek: je to průměr stroje (tankování / hodiny nebo
//   km) × práce na zakázce. Rozpis proto ukáže výpočet i tankování.
// - Na displeji jsou skutečná místa, do souboru (`publicFrom`…) soukromá
//   místa nikdy nejdou, stejně jako u výkazů.

import { sortDays } from './dayOrder';
import { buildDayTimeline, type TimelineStay } from './dayTimeline';
import { getDb, getVisitsForDay, listPlaces } from './db';
import { formatDayLabel, formatHodiny, formatKc, formatKcExact, formatNumberCs, formatQuantity, safeFileName, toIsoDate, UNIT_RATE_LABEL } from './format';
import { fuelCostOf, listFuelEntries } from './machines';
import { EXPENSE_LABEL } from './orderReport';
import { customItemKc, customItemQuantity, purchaseBillKc } from './orderStats';
import { effectiveOrders, expenseLocked, getOrderDetail, listCustomItems, listOrders, listPeople, orderForPlace, orderRecords, orderTrips, type FuelPart, type OrderRecordRow } from './orders';
import { MANUAL_TRIP_LABEL } from './orderEntries';
import { NO_LOCATION_LABEL } from './orderWork';
import { documentHtml, esc, headHtml, xlsxFromSheets, type XlsxColumnFormat } from './report';
import { listAllTrips } from './tripKind';
import { tripKm } from './tripPlan';
import { ME_ID, type AppSettings, type DayOrder, type Order, type RateUnit, type VisitWithPlace } from './types';
import { recordAmountKc } from './workCalc';

// Adresa položky: "prace-3" (stroj / práce), "km", "clovek-1", "palivo",
// "vydaje", "nakupy" (k přeúčtování), "polozka-5" (vlastní položka).
export const itemOfCategory = (categoryId: number) => `prace-${categoryId}`;
export const itemOfPerson = (workerId: number) => `clovek-${workerId}`;
export const ITEM_KM = 'km';
export const ITEM_FUEL = 'palivo';
export const ITEM_EXPENSES = 'vydaje';
export const ITEM_PURCHASES = 'nakupy';
export const PURCHASES_NAME = 'Materiál a nákupy';
export const itemOfCustom = (id: number) => `polozka-${id}`;

export interface ItemTrip {
  id: number;
  date: string; // den, kdy jízda začala
  time: string; // "6:43–7:05"
  from: string;
  to: string;
  publicFrom: string;
  publicTo: string;
  km: number;
  estimate: boolean;
  manual: boolean; // zapsaná rukou: bez času a trasy na mapě
}

export interface ItemRow {
  key: string;
  kind: 'record' | 'trip' | 'fuel' | 'expense' | 'purchase' | 'item';
  id: number;
  date: string;
  time: string; // '' = neznámý
  who: string;
  what: string; // stroj / práce, vozidlo, druh výdaje
  place: string;
  publicPlace: string;
  noLocation: boolean;
  unit: RateUnit | null;
  quantity: number | null;
  rateKc: number | null;
  surchargePct: number;
  amountKc: number | null; // null = cena není zadaná
  note: string;
  why: string; // proč se počítá do zakázky
  invoiced: boolean;
  trip: ItemTrip | null; // řádek je jízda
  trips: ItemTrip[]; // jízdy, ze kterých vznikl zápis km
  photoId: number | null; // účtenka
  quantityText?: string; // množství a sazba, které nejsou hodiny, dny ani km
  rateText?: string;
}

export interface OrderItem {
  order: Order;
  item: string;
  name: string;
  color: string | null;
  quantityLabel: string;
  totalKc: number; // stejné číslo jako řádek v zakázce
  workerName: string | null; // filtr osob
  calc: string[]; // jak se to počítá
  hint: string | null;
  rows: ItemRow[]; // od nejstaršího
}

const hm = (ms: number) => {
  const d = new Date(ms);
  return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const clock = (t: string) => t.replace(/^0(\d)/, '$1');
const pct = (n: number) => (n > 0 ? ` + ${formatNumberCs(n)} %` : '');
// Hodiny tu na dvě místa (jinde na jedno), ať jde množství × sazba přepočítat.
const qty = (n: number, unit: RateUnit) => (unit === 'hour' ? `${formatNumberCs(n)} h` : formatQuantity(n, unit));
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

// "46,1 h × 900 Kč/h = 41 490 Kč", zvlášť za každou sazbu a příplatek.
function calcLines(rows: ItemRow[], withName: boolean): string[] {
  const groups = new Map<string, { text: (q: number) => string; quantity: number; amountKc: number }>();
  for (const r of rows) {
    if (r.unit === null || r.quantity === null || r.rateKc === null) continue;
    const { unit, rateKc, surchargePct, what } = r;
    const key = [withName ? what : '', unit, rateKc, surchargePct].join('|');
    const g = groups.get(key) ?? { text: (q: number) => `${withName ? `${what}: ` : ''}${qty(q, unit)} × ${formatNumberCs(rateKc)} ${UNIT_RATE_LABEL[unit]}${pct(surchargePct)}`, quantity: 0, amountKc: 0 };
    g.quantity += r.quantity;
    g.amountKc += r.amountKc ?? 0;
    groups.set(key, g);
  }
  return [...groups.values()].map((g) => `${g.text(g.quantity)} = ${formatKcExact(g.amountKc)}`);
}

const fuelCalc = (p: FuelPart) => {
  const unit = p.unit === 'km' ? 'km' : 'h';
  return `${p.name}: tankování ${formatKc(p.totalKc)} / ${formatNumberCs(p.totalUsage)} ${unit} celkem = ${formatKcExact(p.totalKc / p.totalUsage)}/${unit}, na zakázce ${formatNumberCs(p.onOrder)} ${unit} = ${formatKc(p.kc)}`;
};

// null = zakázka už neexistuje. Položka bez záznamů (práce se mezitím
// přesunula jinam) se vrátí s prázdným seznamem.
export async function getOrderItem(orderId: number, item: string, workerId: number | null = null): Promise<OrderItem | null> {
  const eff = await effectiveOrders();
  const detail = await getOrderDetail(orderId, workerId, eff);
  if (!detail) return null;
  const { stats } = detail;
  const [places, people, orders] = await Promise.all([listPlaces(true), listPeople(true), listOrders()]);
  const placeById = new Map(places.map((p) => [p.id, p]));
  const nameOf = (id: number | null) => (id === null ? 'neznámé místo' : (placeById.get(id)?.name ?? 'smazané místo'));
  const publicName = (id: number | null) => {
    const p = id === null ? undefined : placeById.get(id);
    return p && (p.isPrivate || p.isHome) ? 'soukromé místo' : nameOf(id);
  };
  const person = (id: number) => people.find((p) => p.id === id)?.name ?? 'Neznámý';
  const base = { order: detail.order, item, color: null, workerName: workerId === null ? null : person(workerId), calc: [] as string[], hint: null as string | null };
  const empty = { time: '', who: '', place: '', publicPlace: '', noLocation: false, unit: null, quantity: null, rateKc: null, surchargePct: 0, note: '', why: '', trip: null, trips: [], photoId: null };
  const fixedHint = detail.order.priceMode === 'fixed' ? 'Částky jsou podle ceníku, účtuje se pevná cena zakázky.' : null;
  const toTrip = (t: { id: number; startAt: string; endAt: string; fromPlaceId: number | null; toPlaceId: number | null; km: number; isEstimate: boolean; isManual: boolean; fromText: string; toText: string }): ItemTrip => ({
    id: t.id, date: toIsoDate(new Date(t.startAt)), time: t.isManual ? '' : `${hm(Date.parse(t.startAt))}–${hm(Date.parse(t.endAt))}`,
    from: t.fromText || nameOf(t.fromPlaceId), to: t.toText || nameOf(t.toPlaceId), publicFrom: t.fromText || publicName(t.fromPlaceId), publicTo: t.toText || publicName(t.toPlaceId),
    km: t.km, estimate: t.isEstimate, manual: t.isManual,
  });

  if (item === ITEM_KM) {
    const rows = (await orderTrips(orderId, workerId, eff)).map((t): ItemRow => {
      const trip = toTrip(t);
      const why = t.isManual ? MANUAL_TRIP_LABEL : t.invoiceBatchId !== null ? 'vyfakturovaná v téhle zakázce' : t.orderManual ? 'přiřazená ručně' : orderForPlace(orders, t.toPlaceId, trip.date) === orderId ? 'cesta na místo zakázky' : 'cesta z místa zakázky';
      return {
        ...empty, key: `jizda-${t.id}`, kind: 'trip', id: t.id, date: trip.date, time: trip.time, who: person(t.driverId), what: t.vehicleName ?? 'Vozidlo',
        unit: 'km', quantity: t.km, rateKc: t.rateKc, amountKc: t.km * t.rateKc, why, note: t.note, invoiced: t.invoiceBatchId !== null, trip,
      };
    });
    return { ...base, name: 'Kilometry', quantityLabel: `${formatNumberCs(Math.round(stats.km))} km`, totalKc: stats.kmAmountKc, calc: calcLines(rows, true), hint: fixedHint, rows };
  }

  if (item === ITEM_FUEL) {
    const parts = detail.fuelParts;
    const entries = (await Promise.all(parts.map(async (p) => (await listFuelEntries(p.categoryId)).map((e) => ({ e, name: p.name }))))).flat();
    const rows = entries.sort((a, b) => a.e.fueledAt.localeCompare(b.e.fueledAt)).map(({ e, name }): ItemRow => ({
      ...empty, key: `tankovani-${e.id}`, kind: 'fuel', id: e.id, date: toIsoDate(new Date(e.fueledAt)), time: hm(Date.parse(e.fueledAt)), what: `${name} · ${formatNumberCs(e.liters)} l`,
      amountKc: e.priceTotalKc === null && e.pricePerL === null ? null : fuelCostOf(e), note: e.note, invoiced: false, photoId: e.receiptPhotoId,
    }));
    return {
      ...base, name: 'Palivo', quantityLabel: `${formatNumberCs(Math.round(stats.fuelLiters))} l`, totalKc: -stats.fuelCostKc, calc: parts.map(fuelCalc),
      hint: 'Palivo zakázky je podíl z celé spotřeby stroje, ne součet účtenek. Dole jsou všechna tankování, ze kterých průměr vyšel.', rows,
    };
  }

  if (item === ITEM_EXPENSES) {
    const rows = [...detail.expenses].reverse().map((e): ItemRow => ({
      ...empty, key: `vydaj-${e.id}`, kind: 'expense', id: e.id, date: e.date, who: e.paidBy === null ? '' : person(e.paidBy), what: EXPENSE_LABEL[e.category], amountKc: -e.amountKc,
      note: [[e.description, e.shop, e.docNumber ? `doklad ${e.docNumber}` : ''].filter(Boolean).join(' · '), e.note].filter(Boolean).join('\n'), why: e.rebill ? 'přeúčtuje se zákazníkovi' : 'jen náklad', invoiced: expenseLocked(e),
    }));
    const calc = stats.expensesByCategory.map((c) => `${EXPENSE_LABEL[c.category]} ${formatKcExact(-c.amountKc)}`);
    return { ...base, name: 'Výdaje', quantityLabel: '', totalKc: -stats.expensesKc, calc, hint: workerId === null ? null : 'Výdaje patří celé zakázce, s filtrem osoby se nepočítají.', rows };
  }

  if (item === ITEM_PURCHASES) {
    const list = detail.expenses.filter((e) => e.rebill).reverse();
    const rows = list.map((e): ItemRow => ({
      ...empty, key: `nakup-${e.id}`, kind: 'purchase', id: e.id, date: e.date, who: e.paidBy === null ? '' : person(e.paidBy), what: e.description || EXPENSE_LABEL[e.category], place: e.shop,
      amountKc: purchaseBillKc(e), rateText: `${formatKcExact(e.amountKc)}${pct(e.markupPct)}`, note: [e.docNumber ? `Doklad ${e.docNumber}` : '', e.note].filter(Boolean).join('\n'), invoiced: expenseLocked(e),
    }));
    const paid = sum(list.map((e) => e.amountKc));
    const calc = [`Doklady ${formatKcExact(paid)} + přirážka ${formatKcExact(stats.purchasesKc - paid)} = ${formatKcExact(stats.purchasesKc)}`];
    const hint = workerId !== null ? 'Nákupy patří celé zakázce, s filtrem osoby se nepočítají.' : detail.order.priceMode === 'fixed' ? 'Nákupy se přičítají k pevné ceně zakázky.' : null;
    return { ...base, name: PURCHASES_NAME, quantityLabel: rows.length > 1 ? `${rows.length}×` : '', totalKc: stats.purchasesKc, calc, hint, rows };
  }

  // Stroj, práce nebo člověk = zápisy.
  const [kind, idText] = item.split('-');
  const id = Number(idText);
  if (kind === 'polozka') {
    const i = detail.items.find((x) => x.id === id);
    const all = i ?? (await listCustomItems(orderId)).find((x) => x.id === id);
    const rate = all ? `${formatKcExact(all.unitPriceKc)}/${all.unit}` : '';
    const rows: ItemRow[] = i
      ? [{ ...empty, key: `polozka-${i.id}`, kind: 'item', id: i.id, date: i.date ?? '', what: i.description, amountKc: customItemKc(i), quantityText: customItemQuantity(i), rateText: rate, note: i.note, invoiced: i.invoiceBatchId !== null }]
      : [];
    const totalKc = i ? customItemKc(i) : 0;
    const hint = all && !i ? 'Položka patří celé zakázce, s filtrem osoby se nepočítá.' : i && detail.order.priceMode === 'fixed' ? 'Položka se přičítá k pevné ceně zakázky.' : null;
    return { ...base, name: all?.description ?? 'Položka', quantityLabel: i ? customItemQuantity(i) : '', totalKc, calc: i ? [`${customItemQuantity(i)} × ${rate} = ${formatKcExact(totalKc)}`] : [], hint, rows };
  }
  const ofPerson = kind === 'clovek';
  const records = (await orderRecords(orderId, workerId, eff)).filter((r) => (ofPerson ? r.workerId : r.categoryId) === id);
  const linked = new Map<number, ItemTrip[]>();
  if (records.some((r) => r.unit === 'km')) {
    const ids = new Set(records.map((r) => r.id));
    for (const t of await listAllTrips(eff)) {
      if (t.workRecordId === null || !ids.has(t.workRecordId)) continue;
      linked.set(t.workRecordId, [...(linked.get(t.workRecordId) ?? []), toTrip({ ...t, km: tripKm(t), isEstimate: t.isEstimate && t.kmOverride === null })]);
    }
  }
  const stays = new Map<string, TimelineStay<VisitWithPlace>[]>();
  for (const date of new Set(records.map((r) => r.date))) {
    stays.set(date, buildDayTimeline(await getVisitsForDay(date), date, Date.now()).filter((i): i is TimelineStay<VisitWithPlace> => i.kind === 'stay'));
  }
  // Můj zápis bez času nebo místa je doplní z jediného pobytu na místě zakázky.
  const stayOf = (r: OrderRecordRow): TimelineStay<VisitWithPlace> | null => {
    if (r.workerId !== ME_ID || r.noLocation || r.unit === 'km') return null;
    const list = (stays.get(r.date) ?? []).filter((s) => s.visit.placeId !== null && (r.placeId !== null ? s.visit.placeId === r.placeId : orderForPlace(orders, s.visit.placeId, r.date) === orderId));
    return list.length === 1 ? list[0] : null;
  };
  const rows = records.map((r): ItemRow => {
    const stay = stayOf(r);
    const placeId = r.placeId ?? stay?.visit.placeId ?? null;
    const own = r.timeFrom && r.timeTo ? `${clock(r.timeFrom)}–${clock(r.timeTo)}` : '';
    return {
      ...empty, key: `zapis-${r.id}`, kind: 'record', id: r.id, date: r.date, time: own || (stay ? `${hm(stay.segStartMs)}–${stay.ongoing ? 'teď' : stay.endsAfterDay ? '24:00' : hm(stay.segEndMs)}` : ''),
      who: person(r.workerId), what: r.categoryName, place: placeId === null ? '' : nameOf(placeId), publicPlace: placeId === null ? '' : publicName(placeId), noLocation: r.noLocation,
      unit: r.unit, quantity: r.quantity, rateKc: r.rateKc, surchargePct: r.surchargePct, amountKc: recordAmountKc(r), note: r.note.trim(),
      why: r.invoiceBatchId !== null ? 'vyfakturováno v téhle zakázce' : r.orderManual ? 'přiřazeno ručně' : 'podle místa',
      invoiced: r.invoiceBatchId !== null, trips: linked.get(r.id) ?? [],
    };
  });
  const line = ofPerson ? undefined : stats.lines.find((l) => l.categoryId === id);
  const category = ofPerson ? null : await (await getDb()).getFirstAsync<{ name: string; color: string }>('SELECT name, color FROM work_categories WHERE id = ?', [id]);
  return {
    ...base,
    name: ofPerson ? person(id) : (category?.name ?? 'Práce'),
    color: category?.color ?? null,
    quantityLabel: ofPerson ? formatHodiny(stats.people.find((p) => p.id === id)?.hours ?? 0) : (line?.quantityLabel ?? ''),
    totalKc: line ? line.amountKc : sum(rows.map((r) => r.amountKc ?? 0)),
    calc: calcLines(rows, ofPerson),
    hint: fixedHint,
    rows,
  };
}

// --- texty řádků (stejné v telefonu, na počítači i v souboru) ---

export function itemTotals(i: OrderItem): { quantity: string; amountKc: number } {
  const of = (u: RateUnit) => sum(i.rows.filter((r) => r.unit === u).map((r) => r.quantity ?? 0));
  const units: RateUnit[] = ['hour', 'day', 'km'];
  return { quantity: units.filter((u) => of(u) > 0).map((u) => qty(of(u), u)).join(' + '), amountKc: sum(i.rows.map((r) => r.amountKc ?? 0)) };
}
export const rowQuantity = (r: ItemRow) => r.quantityText ?? (r.unit !== null && r.quantity !== null ? qty(r.quantity, r.unit) : '');
export const rowRate = (r: ItemRow) => r.rateText ?? (r.unit !== null && r.rateKc !== null ? `${formatNumberCs(r.rateKc)} ${UNIT_RATE_LABEL[r.unit]}${pct(r.surchargePct)}` : '');
export const rowAmount = (r: ItemRow) => (r.amountKc === null ? 'bez ceny' : formatKcExact(r.amountKc));
export const tripKmText = (t: ItemTrip) => `${t.estimate ? '≈ ' : ''}${formatNumberCs(t.km)} km`;
export const itemSummary = (i: OrderItem) => `${[i.name, i.quantityLabel].filter(Boolean).join(' · ')} = ${formatKc(i.totalKc)}`;

// Zápis km upravený po přidání jízd: řekne, proč jízdy nedají stejné číslo.
export function kmMismatch(r: ItemRow): string | null {
  const km = sum(r.trips.map((t) => t.km));
  return r.trips.length > 0 && r.quantity !== null && Math.abs(km - r.quantity) > 0.06 ? `Jízdy mají ${formatNumberCs(km)} km, účtuje se zapsaných ${formatNumberCs(r.quantity)} km.` : null;
}

// --- PDF a Excel jedné položky ---

export interface ItemExportOptions {
  withPrices: boolean;
  withNotes: boolean;
  dayOrder: DayOrder;
}

export const orderItemFileName = (i: OrderItem) => `Zakazka-${safeFileName(i.order.name)}-${safeFileName(i.name)}`;
export const isCostItem = (item: string) => item === ITEM_FUEL || item === ITEM_EXPENSES; // náklady: bez částek by byly prázdné
// Přirážka k nákupu a částka na dokladu do souboru nejdou, může jít zákazníkovi.
const fileRate = (r: ItemRow) => (r.kind === 'purchase' ? '' : rowRate(r));
const fileDay = (r: ItemRow) => (r.date ? formatDayLabel(r.date) : 'bez data');
const tripPath = (t: ItemTrip) => `${t.publicFrom} → ${t.publicTo}`;
const placeText = (r: ItemRow) => r.publicPlace || (r.noLocation ? NO_LOCATION_LABEL : '');

export function orderItemHtml(i: OrderItem, settings: AppSettings, o: ItemExportOptions): string {
  const prices = o.withPrices || isCostItem(i.item);
  const person = i.item.startsWith('clovek');
  const totals = itemTotals(i);
  const rows = sortDays(i.rows, o.dayOrder).map((r) => {
    const main = r.trip ? tripPath(r.trip) : r.kind === 'record' ? placeText(r) : r.what;
    const extra = [
      person || r.trip ? r.what : '',
      r.trip ? r.why : '',
      ...r.trips.map((t) => `${t.time} ${tripPath(t)} ${tripKmText(t)}`),
      o.withNotes || r.kind === 'expense' ? r.note : '',
    ].filter(Boolean);
    const cell = [esc(main), ...extra.map((x) => `<span class="mut">${esc(x)}</span>`)].filter(Boolean).join('<br/>');
    return `<tr><td>${esc(fileDay(r))}${r.time ? `<br/><span class="mut">${esc(r.time)}</span>` : ''}</td><td>${esc(r.who)}</td><td>${cell}</td><td class="r">${esc(rowQuantity(r))}</td>${prices ? `<td class="r">${esc(fileRate(r))}</td><td class="r">${esc(rowAmount(r))}</td>` : ''}</tr>`;
  });
  const what = i.item === ITEM_KM ? 'Odkud → kam' : isCostItem(i.item) || i.item === ITEM_PURCHASES || i.item.startsWith('polozka') ? 'Položka' : 'Místo';
  return documentHtml([
    headHtml(settings),
    `<h1>${esc(i.order.name)} · ${esc(i.name)}${i.workerName && !person ? ` · ${esc(i.workerName)}` : ''}</h1>`,
    `<div class="sum"><div>${esc(i.quantityLabel)}</div>${prices ? `<div class="total">${formatKc(i.totalKc)}</div>` : ''}</div>`,
    prices && i.calc.length > 0 && i.item !== ITEM_PURCHASES ? `<p class="mut">${i.calc.map(esc).join('<br/>')}</p>` : '',
    prices && i.hint ? `<p class="mut">${esc(i.hint)}</p>` : '',
    `<table class="days"><tr><th>Den</th><th>Kdo</th><th>${what}</th><th class="r">Množství</th>${prices ? '<th class="r">Sazba</th><th class="r">Kč</th>' : ''}</tr>${rows.join('')}` +
      `<tr class="tot"><td>Celkem</td><td></td><td></td><td class="r">${esc(totals.quantity)}</td>${prices ? `<td></td><td class="r">${formatKcExact(totals.amountKc)}</td>` : ''}</tr></table>`,
  ]);
}

export function orderItemXlsx(i: OrderItem, o: ItemExportOptions): Uint8Array {
  const prices = o.withPrices || isCostItem(i.item);
  const n = (x: number | null) => (x === null ? '' : formatNumberCs(x));
  const col = (u: RateUnit, r: ItemRow) => (r.unit === u ? n(r.quantity) : '');
  const rows = sortDays(i.rows, o.dayOrder);
  const total = (u: RateUnit) => n(sum(rows.map((r) => (r.unit === u ? (r.quantity ?? 0) : 0))));
  const head = ['Datum', 'Od–do', 'Položka', 'Kdo', 'Místo / trasa', 'Hodiny', 'Dny', 'Km', ...(prices ? ['Sazba Kč', 'Příplatek %', 'Částka Kč'] : []), 'Poznámka'];
  const formats: Partial<Record<number, XlsxColumnFormat>> = { 2: 'text', 3: 'text', 4: 'text', [head.length - 1]: 'text' };
  const sheets: Parameters<typeof xlsxFromSheets>[0] = [
    {
      name: 'Rozpis',
      rows: [
        head,
        ...rows.map((r) => [
          r.date, r.time, r.quantityText ? `${r.what} · ${r.quantityText}` : r.what, r.who, r.trip ? tripPath(r.trip) : placeText(r), col('hour', r), col('day', r), col('km', r),
          ...(prices ? [n(r.rateKc), n(r.surchargePct), n(r.amountKc)] : []), o.withNotes || r.kind === 'expense' ? r.note : '',
        ]),
        ['Celkem', '', '', '', '', total('hour'), total('day'), total('km'), ...(prices ? ['', '', n(itemTotals(i).amountKc)] : []), ''],
      ],
      formats,
    },
  ];
  const trips = rows.flatMap((r) => [...(r.trip ? [{ t: r.trip, what: r.what, why: r.why }] : []), ...r.trips.map((t) => ({ t, what: r.what, why: 'km zapsané v práci' }))]);
  if (trips.length > 0) {
    sheets.push({
      name: 'Jízdy',
      rows: [['Datum', 'Od–do', 'Odkud', 'Kam', 'Km', 'Vozidlo', 'Proč se počítá'], ...trips.map(({ t, what, why }) => [t.date, t.time, t.publicFrom, t.publicTo, n(t.km), what, why])],
      formats: { 2: 'text', 3: 'text', 5: 'text', 6: 'text' },
    });
  }
  return xlsxFromSheets(sheets);
}
