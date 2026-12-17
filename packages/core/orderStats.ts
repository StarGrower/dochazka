// Přehled zakázky (etapa 5) - ČISTÉ výpočty (testované): k fakturaci po
// strojích/pracích a km, náklady (palivo, výdaje), výsledek a Kč/h, lidé,
// dny, rozpočet. Nic se neukládá - počítá se vždy ze zápisů.
//
// - položky práce: sazba a příplatek uložené v okamžiku zápisu
// - přejezdy na místa zakázky: km × sazba Kč/km vozidla (jen přejezdy,
//   jejichž km ještě nejsou v Práci a strojích - jinak by se počítaly 2×)
// - pevná cena: k fakturaci = pevná cena (rozpis jen pro informaci) + nákupy
//   k přeúčtování a vlastní položky, ty se k ní vždycky přičítají
// - nákup je vždycky náklad; s přeúčtováním je navíc v „K fakturaci“
// - servis se do nákladů NEPOČÍTÁ (zadání)

import type { CustomItem, ExpenseCategory, OrderExpense, OrderPriceMode, RateUnit } from './types';
import { formatNumberCs, formatQuantity } from './format';
import { round2 } from './invoiceCalc';

export interface StatsRecord {
  categoryId: number;
  categoryName: string;
  color: string;
  unit: RateUnit;
  quantity: number;
  rateKc: number;
  surchargePct: number;
  date: string;
  workerId: number; // kdo pracoval (people.id)
  invoiceBatchId: number | null;
  note?: string; // poznámka jen pro tuhle zakázku (migrace v11)
}

export interface StatsTrip {
  km: number;
  rateKc: number; // Kč/km vozidla
  date: string;
  invoiceBatchId: number | null;
}

export interface StatsExpense {
  amountKc: number;
  category: ExpenseCategory;
  date: string;
  billKc?: number; // kolik se přeúčtuje (0 = jen náklad)
  invoiceBatchId?: number | null;
}

export interface StatsItem {
  id: number;
  description: string;
  quantity: number;
  unit: string;
  unitPriceKc: number;
  invoiceBatchId: number | null;
}

// Částka nákupu pro zákazníka: doklad + přirážka; 0 = nepřeúčtuje se.
export const purchaseBillKc = (e: Pick<OrderExpense, 'amountKc' | 'rebill' | 'markupPct'>) => (e.rebill ? round2(e.amountKc * (1 + e.markupPct / 100)) : 0);
export const customItemKc = (i: Pick<CustomItem, 'quantity' | 'unitPriceKc'>) => round2(i.quantity * i.unitPriceKc);
export const customItemQuantity = (i: Pick<CustomItem, 'quantity' | 'unit'>) => `${formatNumberCs(i.quantity)} ${i.unit}`;

export interface OrderStatsInput {
  priceMode: OrderPriceMode;
  fixedPriceKc: number | null;
  budgetKc: number | null;
  records: StatsRecord[];
  trips: StatsTrip[];
  expenses: StatsExpense[];
  items?: StatsItem[];
  fuelCostKc: number;
  fuelLiters: number;
  invoicedKc: number; // součet vystavených podkladů
  people: Map<number, string>;
  dayNotes?: Map<string, string>; // poznámky ke dnům (date -> text)
}

export interface OrderStats {
  lines: { categoryId: number; name: string; color: string; quantityLabel: string; amountKc: number }[];
  km: number;
  kmAmountKc: number;
  purchasesKc: number; // nákupy k přeúčtování
  purchaseCount: number;
  items: { id: number; name: string; quantityLabel: string; amountKc: number }[]; // vlastní položky
  extrasKc: number; // nákupy k přeúčtování + položky
  unbilledExtrasKc: number;
  ratesTotalKc: number; // podle ceníku (práce + km + nákupy + položky)
  billableKc: number; // k fakturaci celkem (pevná cena / podle ceníku)
  unbilledKc: number; // ještě nevyfakturováno
  hours: number;
  expensesKc: number;
  expensesByCategory: { category: ExpenseCategory; amountKc: number }[];
  fuelCostKc: number;
  fuelLiters: number;
  resultKc: number;
  kcPerHour: number | null;
  people: { id: number; name: string; hours: number }[];
  // hours = součet hodinových zápisů dne (všechny práce a lidé), items =
  // rozpis po druzích práce (pro PDF, když je jich víc než jeden), note =
  // poznámka ke dni + poznámky záznamů téhle zakázky (každá na řádek).
  days: { date: string; amountKc: number; hours: number; items: { name: string; quantityLabel: string }[]; note: string }[];
  budgetPct: number | null; // ratesTotal / rozpočet
}

// "8 h", "8 h + 1 den" - množství jednoho druhu práce ve všech jednotkách.
const quantityLabel = (e: { hour: number; day: number; km: number }) =>
  [e.hour > 0 ? formatQuantity(e.hour, 'hour') : null, e.day > 0 ? formatQuantity(e.day, 'day') : null, e.km > 0 ? formatQuantity(e.km, 'km') : null]
    .filter(Boolean)
    .join(' + ');

const amount = (r: Pick<StatsRecord, 'quantity' | 'rateKc' | 'surchargePct'>) => r.quantity * r.rateKc * (1 + r.surchargePct / 100);

export function computeOrderStats(input: OrderStatsInput): OrderStats {
  const byCategory = new Map<number, { name: string; color: string; hour: number; day: number; km: number; amountKc: number }>();
  const byDay = new Map<string, number>();
  const hoursByDay = new Map<string, number>();
  const itemsByDay = new Map<string, Map<number, { name: string; hour: number; day: number; km: number }>>();
  const byPerson = new Map<number, number>();
  const recordNotesByDay = new Map<string, string[]>();
  let hours = 0;
  let unbilledRates = 0;

  for (const r of input.records) {
    const a = amount(r);
    const entry = byCategory.get(r.categoryId) ?? { name: r.categoryName, color: r.color, hour: 0, day: 0, km: 0, amountKc: 0 };
    entry[r.unit] += r.quantity;
    entry.amountKc += a;
    byCategory.set(r.categoryId, entry);
    byDay.set(r.date, (byDay.get(r.date) ?? 0) + a);
    const dayItems = itemsByDay.get(r.date) ?? new Map();
    const item = dayItems.get(r.categoryId) ?? { name: r.categoryName, hour: 0, day: 0, km: 0 };
    item[r.unit] += r.quantity;
    dayItems.set(r.categoryId, item);
    itemsByDay.set(r.date, dayItems);
    if (r.unit === 'hour') {
      hoursByDay.set(r.date, (hoursByDay.get(r.date) ?? 0) + r.quantity);
      hours += r.quantity;
      byPerson.set(r.workerId, (byPerson.get(r.workerId) ?? 0) + r.quantity);
    }
    if (r.invoiceBatchId === null) unbilledRates += a;
    const note = r.note?.trim();
    if (note) {
      const list = recordNotesByDay.get(r.date) ?? [];
      if (!list.includes(note)) list.push(note);
      recordNotesByDay.set(r.date, list);
    }
  }

  let km = 0;
  let kmAmountKc = 0;
  for (const t of input.trips) {
    const a = t.km * t.rateKc;
    km += t.km;
    kmAmountKc += a;
    byDay.set(t.date, (byDay.get(t.date) ?? 0) + a);
    if (t.invoiceBatchId === null) unbilledRates += a;
  }

  const lines = [...byCategory.entries()]
    .map(([categoryId, e]) => ({
      categoryId,
      name: e.name,
      color: e.color,
      quantityLabel: quantityLabel(e),
      amountKc: e.amountKc,
    }))
    .sort((a, b) => b.amountKc - a.amountKc);

  const purchases = input.expenses.filter((e) => (e.billKc ?? 0) > 0);
  const purchasesKc = purchases.reduce((s, e) => s + (e.billKc ?? 0), 0);
  const items = input.items ?? [];
  const extrasKc = purchasesKc + items.reduce((s, i) => s + customItemKc(i), 0);
  const unbilledExtrasKc =
    purchases.filter((e) => (e.invoiceBatchId ?? null) === null).reduce((s, e) => s + (e.billKc ?? 0), 0) +
    items.filter((i) => i.invoiceBatchId === null).reduce((s, i) => s + customItemKc(i), 0);

  const ratesTotalKc = lines.reduce((s, l) => s + l.amountKc, 0) + kmAmountKc + extrasKc;
  const fixed = input.priceMode === 'fixed' && input.fixedPriceKc !== null;
  const billableKc = fixed ? (input.fixedPriceKc as number) + extrasKc : ratesTotalKc;
  const unbilledKc = fixed ? Math.max(0, billableKc - input.invoicedKc) : unbilledRates + unbilledExtrasKc;

  const expenseMap = new Map<ExpenseCategory, number>();
  for (const e of input.expenses) expenseMap.set(e.category, (expenseMap.get(e.category) ?? 0) + e.amountKc);
  const expensesKc = input.expenses.reduce((s, e) => s + e.amountKc, 0);
  const resultKc = billableKc - expensesKc - input.fuelCostKc;

  const budget = input.budgetKc;
  return {
    lines,
    km,
    kmAmountKc,
    purchasesKc,
    purchaseCount: purchases.length,
    items: items.map((i) => ({ id: i.id, name: i.description, quantityLabel: customItemQuantity(i), amountKc: customItemKc(i) })),
    extrasKc,
    unbilledExtrasKc,
    ratesTotalKc,
    billableKc,
    unbilledKc,
    hours,
    expensesKc,
    expensesByCategory: [...expenseMap.entries()].map(([category, amountKc]) => ({ category, amountKc })),
    fuelCostKc: input.fuelCostKc,
    fuelLiters: input.fuelLiters,
    resultKc,
    kcPerHour: hours > 0 ? resultKc / hours : null,
    people: [...byPerson.entries()].map(([id, h]) => ({ id, name: input.people.get(id) ?? 'Neznámý', hours: h })).sort((a, b) => b.hours - a.hours),
    days: [...byDay.entries()]
      .map(([date, amountKc]) => ({
        date,
        amountKc,
        hours: hoursByDay.get(date) ?? 0,
        items: [...(itemsByDay.get(date)?.values() ?? [])].map((i) => ({ name: i.name, quantityLabel: quantityLabel(i) })),
        note: dayNoteText(input.dayNotes?.get(date), recordNotesByDay.get(date) ?? []),
      }))
      .sort((a, b) => b.date.localeCompare(a.date)),
    budgetPct: budget && budget > 0 ? (ratesTotalKc / budget) * 100 : null,
  };
}

// Poznámka dne do výkazu zakázky: poznámka ke dni a pod ní poznámky
// záznamů zakázky (bez opakování stejného textu).
export function dayNoteText(dayNote: string | undefined, recordNotes: string[]): string {
  const day = dayNote?.trim() ?? '';
  return [day, ...recordNotes.filter((n) => n !== day)].filter(Boolean).join('\n');
}

// Blížení k rozpočtu (zadání: "upozornění při blížení").
export const BUDGET_WARN_PCT = 90;
