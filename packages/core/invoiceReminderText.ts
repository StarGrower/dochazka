// Text upomínky ze šablony (Nastavení -> Moje údaje) - čistá funkce.

import { czDate } from './invoiceCalc';
import { kcInvoice } from './invoiceReport';
import type { Invoice } from './types';

export const REMINDER_FIELDS = ['{cislo}', '{castka}', '{splatnost}', '{ucet}', '{vs}', '{jmeno}'];

export function reminderText(template: string, inv: Pick<Invoice, 'number' | 'totalKc' | 'dueDate' | 'supplier' | 'payment'>): string {
  const account = inv.payment === 'transfer' ? inv.supplier.bankAccount : '';
  // Bez účtu (nevyplněný / hotově) vypadne celá věta s číslem účtu.
  const text = account ? template : template.replace(/[^.!?\n]*\{ucet\}[^.!?\n]*[.!?]?[ ]?/g, ' ').replace(/ {2,}/g, ' ');
  const values: Record<string, string> = {
    '{cislo}': inv.number,
    '{castka}': kcInvoice(inv.totalKc),
    '{splatnost}': czDate(inv.dueDate),
    '{ucet}': account,
    '{vs}': inv.number,
    '{jmeno}': inv.supplier.name,
  };
  return text
    .replace(/\{[a-z]+\}/g, (key) => values[key] ?? key)
    .replace(/ /g, ' ')
    .trim();
}
