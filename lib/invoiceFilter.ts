// Výpis faktur - čisté funkce: stav po splatnosti, filtry (stav + měsíc
// vystavení + odběratel, kombinují se) a texty. Testy: scripts/test-invoice.ts.

import { daysBetweenIso, daysLabel } from './invoiceCalc';
import type { Invoice } from './types';

export type InvoiceFilter = 'all' | 'draft' | 'issued' | 'overdue' | 'paid' | 'cancelled';

type Row = Pick<Invoice, 'status' | 'dueDate' | 'issueDate' | 'client'>;

// Po splatnosti = vystavená, nezaplacená a splatnost už byla (v den
// splatnosti ještě ne). Počítá se vždy z dneška, nikam se neukládá.
export const daysOverdue = (i: Pick<Invoice, 'status' | 'dueDate'>, today: string): number =>
  i.status === 'issued' && i.dueDate < today ? daysBetweenIso(i.dueDate, today) : 0;

export const overdueLabel = (days: number) => `${daysLabel(days)} po splatnosti`;

// "1 faktura", "2 faktury", "5 faktur"
export const invoicesLabel = (n: number) => `${n} ${n === 1 ? 'faktura' : n >= 2 && n <= 4 ? 'faktury' : 'faktur'}`;

export const clientKey = (i: Pick<Invoice, 'client'>) => (i.client?.name ?? '').trim();

export function matchesFilter(i: Row, f: { status: InvoiceFilter; month: string | null; client: string | null }, today: string): boolean {
  const late = daysOverdue(i, today) > 0;
  // "Vystavené" = všechny nezaplacené, i ty po splatnosti.
  const statusOk = f.status === 'all' ? true : f.status === 'overdue' ? late : i.status === f.status;
  return statusOk && (f.month === null || i.issueDate.slice(0, 7) === f.month) && (f.client === null || clientKey(i) === f.client);
}

const MONTHS = ['leden', 'únor', 'březen', 'duben', 'květen', 'červen', 'červenec', 'srpen', 'září', 'říjen', 'listopad', 'prosinec'];

// "2026-11" -> "listopad 2026"
export const monthLabel = (month: string) => `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;

// Nabídka filtrů: jen měsíce a odběratelé, které ve fakturách jsou.
export const monthsOf = (list: Row[]) => [...new Set(list.map((i) => i.issueDate.slice(0, 7)))].sort().reverse();
export const clientsOf = (list: Row[]) => [...new Set(list.map(clientKey).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'cs'));
