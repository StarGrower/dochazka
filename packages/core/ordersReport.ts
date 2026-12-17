// Výkaz podle zakázek (Úpravy 1–5, bod 3): každá vybraná zakázka se svými
// dny, na konci souhrn. Vzhled dnů a voleb je stejný jako u výkazu za období
// (report.ts), částky stejné jako v detailu zakázky (včetně km podle sazby
// vozidla a pevné ceny). Náklady a výsledek v něm nejsou, jde ven.

import { listPlaces } from './db';
import { formatKc, formatNumberCs, formatQuantity, safeFileName, toIsoDate } from './format';
import { effectiveOrders, getOrderDetail, kmRates, listOrders, listPeople, orderForPlace } from './orders';
import { collectDays, daysTableHtml, documentHtml, esc, headHtml, publicPlaceNames, rowsForExport, signatureHtml, summaryLabel, summarize, workTableHtml, xlsxFromSheets, type DayPick, type ReportData, type ReportOptions, type XlsxColumnFormat } from './report';
import { sortDays } from './dayOrder';
import { EXPENSE_LABEL } from './orderReport';
import { customItemKc, customItemQuantity, purchaseBillKc } from './orderStats';
import { tripKm } from './tripPlan';
import { listAllTrips, type OmittedTrips } from './tripKind';
import type { AppSettings, Order, OrderStatus } from './types';

export type OrdersReportOptions = Pick<ReportOptions, 'withPrices' | 'withMap' | 'detailed' | 'dayOrder' | 'withNotes' | 'hidePrivateTrips' | 'signatureSvgPath'>;

export interface OrderPart {
  order: Order;
  from: string | null; // první a poslední den práce
  to: string | null;
  data: ReportData;
  amountKc: number; // pevná cena (+ nákupy a položky), jinak podle ceníku
  fixed: boolean;
  purchases: { date: string; name: string; amountKc: number }[]; // jen k přeúčtování, bez obchodu a přirážky
  items: { date: string; name: string; quantity: string; amountKc: number }[];
}

export interface OrdersReport {
  options: OrdersReportOptions;
  parts: OrderPart[]; // v pořadí výběru
  omitted: OmittedTrips;
}

// --- výběr zakázek (stejný v telefonu i na počítači) ---

export interface OrderFilter {
  clientId: number | null; // null = všichni
  status: OrderStatus | null;
}
export const filterOrders = (orders: Order[], f: OrderFilter) => orders.filter((o) => (f.clientId === null || o.clientId === f.clientId) && (f.status === null || o.status === f.status));

// Nabídka filtru: jen odběratelé a stavy, které nějaká zakázka má.
export function orderFilterChoices(orders: Order[]): { clients: { id: number; name: string }[]; statuses: OrderStatus[] } {
  const clients = new Map<number, string>();
  for (const o of orders) if (o.clientId !== null && o.clientName) clients.set(o.clientId, o.clientName);
  const all: OrderStatus[] = ['preparing', 'running', 'done', 'invoiced', 'paid'];
  return {
    clients: [...clients].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'cs')),
    statuses: all.filter((s) => orders.some((o) => o.status === s)),
  };
}

// Vybrat vše / zrušit platí pro zobrazené, ostatní vybrané zůstanou.
export const toggleAll = (selected: number[], visible: Order[], on: boolean): number[] => {
  const ids = visible.map((o) => o.id);
  const rest = selected.filter((id) => !ids.includes(id));
  return on ? [...rest, ...ids] : rest;
};

// --- data ---

export async function collectOrdersReport(orderIds: number[], options: OrdersReportOptions): Promise<OrdersReport> {
  const [eff, orders, places, people, rates] = await Promise.all([effectiveOrders(), listOrders(), listPlaces(true), listPeople(true), kmRates()]);
  const trips = await listAllTrips(eff);
  const hidePrivate = options.hidePrivateTrips ?? true;
  const workerNames = new Map(people.map((p) => [p.id, p.name]));
  const omitted: OmittedTrips = { count: 0, km: 0 };
  const parts: OrderPart[] = [];
  for (const id of orderIds) {
    const detail = await getOrderDetail(id, null, eff);
    if (!detail) continue;
    const { order, stats } = detail;
    // Soukromá jízda, kterou už zakázka vyfakturovala, v ní zůstává (jako v detailu).
    const counted = (tripId: number) => eff.trips.get(tripId) === id;
    const belongs = (tripId: number) => counted(tripId) || eff.privateOrder.get(tripId) === id;
    const dates = new Set(stats.days.map((d) => d.date));
    for (const t of trips) if (counted(t.id) || (belongs(t.id) && !hidePrivate)) dates.add(toIsoDate(new Date(t.startAt)));
    // Soukromé jízdy zakázky ve dnech, které ve výkazu vůbec nejsou.
    const outside = trips.filter((t) => belongs(t.id) && !counted(t.id) && hidePrivate && !dates.has(toIsoDate(new Date(t.startAt))));
    omitted.count += outside.length;
    omitted.km += outside.reduce((s, t) => s + tripKm(t), 0);

    const pick: DayPick = {
      stay: (placeId, date) => placeId !== null && orderForPlace(orders, placeId, date) === id,
      record: (r) => eff.records.get(r.id) === id,
      trip: (t) => belongs(t.id),
      isPrivate: (t) => !counted(t.id),
      // Km se účtují jen u jízd, jejichž km nejsou v Práci a strojích.
      tripAmountKc: (t) =>
        !counted(t.id) || (t.workRecordId !== null && eff.records.has(t.workRecordId)) ? 0 : tripKm(t) * ((t.vehicleCategoryId !== null ? rates.byId.get(t.vehicleCategoryId) : undefined) ?? rates.defaultRate),
      recordNotes: true,
    };
    const days = await collectDays([...dates].sort(), pick, { eff, places, hidePrivate, omitted });
    const full: ReportOptions = { ...options, from: detail.firstDate ?? '', to: detail.lastDate ?? '', placeIds: null, workerId: null };
    parts.push({
      order,
      from: detail.firstDate,
      to: detail.lastDate,
      data: { options: full, days, omitted: { count: 0, km: 0 }, ...summarize(days, workerNames), workerNames, placeNames: publicPlaceNames(places) },
      amountKc: stats.billableKc,
      fixed: order.priceMode === 'fixed' && order.fixedPriceKc !== null,
      purchases: detail.expenses.filter((e) => e.rebill).map((e) => ({ date: e.date, name: e.description || EXPENSE_LABEL[e.category], amountKc: purchaseBillKc(e) })),
      items: detail.items.map((i) => ({ date: i.date ?? '', name: i.description, quantity: customItemQuantity(i), amountKc: customItemKc(i) })),
    });
  }
  return { options, parts, omitted };
}

// Volba, která nemění data, jen vzhled (náhled se přegeneruje bez databáze).
export const withOptions = (r: OrdersReport, change: Partial<OrdersReportOptions>): OrdersReport => ({
  ...r,
  options: { ...r.options, ...change },
  parts: r.parts.map((p) => ({ ...p, data: { ...p.data, options: { ...p.data.options, ...change } } })),
});

// Samostatný soubor pro každou zakázku.
export const splitOrders = (r: OrdersReport): OrdersReport[] => r.parts.map((p) => ({ ...r, parts: [p], omitted: { count: 0, km: 0 } }));

// Jména souborů bez přípony; dvě stejně pojmenované zakázky se nepřepíšou.
export function ordersFileNames(reports: OrdersReport[]): string[] {
  const used = new Set<string>();
  return reports.map((r) => {
    const base = r.parts.length === 1 ? `Zakazka-${safeFileName(r.parts[0].order.name)}` : `Zakazky-${toIsoDate(new Date())}`;
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base}-${n}`;
    used.add(name.toLowerCase());
    return name;
  });
}

const czDate = (iso: string) => `${Number(iso.slice(8, 10))}. ${Number(iso.slice(5, 7))}. ${iso.slice(0, 4)}`;
const periodOf = (p: OrderPart) => (!p.from || !p.to ? 'bez práce' : p.from === p.to ? czDate(p.from) : `${czDate(p.from)} – ${czDate(p.to)}`);
const km1 = (n: number) => formatNumberCs(Math.round(n * 10) / 10);
const sum = (parts: OrderPart[], f: (p: OrderPart) => number) => parts.reduce((s, p) => s + f(p), 0);

// Nákupy a vlastní položky za dny zakázky.
function extrasHtml(p: OrderPart): string {
  const { withPrices, dayOrder } = p.data.options;
  const section = (name: string, rows: { date: string; name: string; quantity?: string; amountKc: number }[]) =>
    rows.length === 0
      ? ''
      : `<table class="days"><tr><th>${name}</th><th></th><th class="r"></th>${withPrices ? '<th class="r">Kč</th>' : ''}</tr>${rows
          .map((r) => `<tr><td style="white-space:nowrap">${r.date ? czDate(r.date) : ''}</td><td style="width:60%">${esc(r.name)}</td><td class="r">${esc(r.quantity ?? '')}</td>${withPrices ? `<td class="r">${formatKc(r.amountKc)}</td>` : ''}</tr>`)
          .join('')}</table>`;
  return section('Nákupy', sortDays(p.purchases, dayOrder ?? 'asc')) + section('Položky', p.items);
}

async function partHtml(p: OrderPart, first: boolean): Promise<string> {
  const { data } = p;
  const { withPrices } = data.options;
  const out = [
    `<div class="order"${first ? '' : ' style="page-break-before:always;break-before:page"'}>`,
    `<h1>${esc(p.order.name)}</h1>`,
    `<div class="meta">${[p.order.clientName ? `Odběratel: ${esc(p.order.clientName)}` : '', `Období: ${periodOf(p)}`].filter(Boolean).join(' · ')}</div>`,
    `<div class="sum"><div>${summaryLabel(data)}</div>${withPrices ? `<div class="total">${formatKc(p.amountKc)}${p.fixed ? `<div class="mut">pevná cena${p.purchases.length + p.items.length > 0 ? ' + nákupy a položky' : ''}</div>` : ''}</div>` : ''}</div>`,
    workTableHtml(data),
  ];
  if (p.fixed && withPrices) out.push(`<p class="mut">Částky u prací a dnů jsou podle ceníku, účtuje se pevná cena${p.purchases.length + p.items.length > 0 ? ' a k ní nákupy a položky' : ''}.</p>`);
  const bare = p.purchases.length + p.items.length > 0 ? '' : '<p class="mut">Na zakázce zatím není žádná práce.</p>';
  out.push(data.days.length > 0 ? await daysTableHtml(data) : bare, extrasHtml(p), '</div>');
  return out.join('\n');
}

function totalHtml(r: OrdersReport): string {
  const { withPrices } = r.options;
  const rows = r.parts.map(
    (p) => `<tr><td>${esc(p.order.name)}${p.order.clientName ? `<br/><span class="mut">${esc(p.order.clientName)}</span>` : ''}</td><td>${periodOf(p)}</td><td class="r">${quantities(p.data.totals)}</td><td class="r">${km1(p.data.totals.tripKm)}</td>${withPrices ? `<td class="r">${formatKc(p.amountKc)}</td>` : ''}</tr>`
  );
  const t = { hour: sum(r.parts, (p) => p.data.totals.hour), day: sum(r.parts, (p) => p.data.totals.day) };
  return (
    `<div style="page-break-inside:avoid;break-inside:avoid"><h1>Souhrn zakázek</h1><table class="days"><tr><th>Zakázka</th><th>Období</th><th class="r">Práce</th><th class="r">Km</th>${withPrices ? '<th class="r">Kč</th>' : ''}</tr>${rows.join('')}` +
    `<tr class="tot"><td>Celkem (${r.parts.length})</td><td></td><td class="r">${quantities(t)}</td><td class="r">${km1(sum(r.parts, (p) => p.data.totals.tripKm))}</td>${withPrices ? `<td class="r">${formatKc(sum(r.parts, (p) => p.amountKc))}</td>` : ''}</tr></table></div>`
  );
}
const quantities = (t: { hour: number; day: number }) => [t.hour > 0 || t.day === 0 ? formatQuantity(t.hour, 'hour') : '', t.day > 0 ? formatQuantity(t.day, 'day') : ''].filter(Boolean).join(' + ');

export async function ordersReportHtml(r: OrdersReport, settings: AppSettings): Promise<string> {
  const parts = [headHtml(settings)];
  for (const [i, p] of r.parts.entries()) parts.push(await partHtml(p, i === 0));
  if (r.parts.length > 1) parts.push(totalHtml(r));
  parts.push(signatureHtml(r.options.signatureSvgPath));
  return documentHtml(parts);
}

// Excel nesnese v názvu listu : \ / ? * [ ], víc než 31 znaků ani dva stejné názvy.
export function sheetNames(names: string[]): string[] {
  const used = new Set(['souhrn']);
  return names.map((raw) => {
    const base = raw.replace(/[:\\/?*[\]]/g, ' ').replace(/^'+|'+$/g, '').trim() || 'Zakázka';
    let name = base.slice(0, 31).trim();
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base.slice(0, 31 - ` (${n})`.length).trim()} (${n})`;
    used.add(name.toLowerCase());
    return name;
  });
}

export function ordersReportXlsx(r: OrdersReport): Uint8Array {
  const { withPrices, withNotes } = r.options;
  const n2 = (x: number) => formatNumberCs(Math.round(x * 100) / 100).replace(/\s/g, '');
  const names = sheetNames(r.parts.map((p) => p.order.name));
  const sheets: Parameters<typeof xlsxFromSheets>[0] = r.parts.map((p, i) => {
    const rows = rowsForExport(p.data);
    const head = rows[0];
    const formats: Partial<Record<number, XlsxColumnFormat>> = {};
    if (withPrices) for (const c of ['Sazba Kč', 'Částka Kč']) formats[head.indexOf(c)] = 'kc';
    if (withNotes) formats[head.length - 1] = 'text';
    const total = head.map(() => '');
    total[0] = 'Celkem';
    total[head.indexOf('Km přejezdů')] = n2(p.data.totals.tripKm);
    if (withPrices) total[head.indexOf('Částka Kč')] = n2(p.data.totals.amountKc);
    const line = (kind: string, date: string, name: string, amountKc: number) =>
      head.map((c) => (c === 'Datum' ? date : c === 'Stroj / práce' ? `${kind}: ${name}` : c === 'Částka Kč' ? n2(amountKc) : ''));
    const extras = [...sortDays(p.purchases, r.options.dayOrder ?? 'asc').map((x) => line('Nákup', x.date, x.name, x.amountKc)), ...p.items.map((x) => line('Položka', x.date, `${x.name} · ${x.quantity}`, x.amountKc))];
    if (extras.length > 0) total[0] = 'Celkem práce a km';
    const extra = (p.fixed || extras.length > 0) && withPrices ? [head.map((c, k) => (k === 0 ? (p.fixed ? (extras.length > 0 ? 'Pevná cena + nákupy a položky' : 'Pevná cena') : 'Celkem') : c === 'Částka Kč' ? n2(p.amountKc) : ''))] : [];
    return { name: names[i], rows: [...rows, total, ...extras, ...extra], formats };
  });
  const row = (name: string, client: string, from: string, to: string, hours: number, days: number, km: number, amount: number) => [name, client, from, to, n2(hours), n2(days), n2(km), ...(withPrices ? [n2(amount)] : [])];
  sheets.push({
    name: 'Souhrn',
    rows: [
      ['Zakázka', 'Odběratel', 'Od', 'Do', 'Hodiny', 'Dny práce', 'Km', ...(withPrices ? ['Částka Kč'] : [])],
      ...r.parts.map((p) => row(p.order.name, p.order.clientName ?? '', p.from ?? '', p.to ?? '', p.data.totals.hour, p.data.totals.day, p.data.totals.tripKm, p.amountKc)),
      row('Celkem', '', '', '', sum(r.parts, (p) => p.data.totals.hour), sum(r.parts, (p) => p.data.totals.day), sum(r.parts, (p) => p.data.totals.tripKm), sum(r.parts, (p) => p.amountKc)),
    ],
    formats: { 0: 'text', 1: 'text', 4: 'h', ...(withPrices ? { 7: 'kc' as const } : {}) },
  });
  return xlsxFromSheets(sheets);
}
