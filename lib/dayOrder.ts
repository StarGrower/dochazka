// Řazení dnů ve výpisech (výkazy, příloha faktury): od nejstaršího / od
// nejnovějšího. Otáčí se jen pořadí dnů - uvnitř dne zůstávají záznamy podle
// času začátku. Součty a souhrny se počítají vždy z neseřazených dat.

import type { DayOrder } from './types';

export const DAY_ORDER_LABEL: Record<DayOrder, string> = { asc: 'Od nejstaršího', desc: 'Od nejnovějšího' };

// Stabilní řazení podle data; řádky stejného dne si nechají pořadí.
export function sortDays<T extends { date: string }>(rows: T[], order: DayOrder): T[] {
  const sign = order === 'desc' ? -1 : 1;
  return [...rows].sort((a, b) => sign * a.date.localeCompare(b.date));
}

// Čas začátku "7:30" / "07:30" pro porovnání; bez času až na konec dne.
export function compareStart(a: string | null | undefined, b: string | null | undefined): number {
  const minutes = (t: string | null | undefined) => {
    const m = /^(\d{1,2}):(\d{2})/.exec(t ?? '');
    return m ? Number(m[1]) * 60 + Number(m[2]) : 24 * 60 + 1;
  };
  return minutes(a) - minutes(b);
}
