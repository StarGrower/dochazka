// Hlídání splatnosti - místní upozornění v 8:00 den po splatnosti a znovu
// po 7 dnech (8. den po splatnosti).
//
// Stav faktury "po splatnosti" se nikam neukládá (lib/invoiceFilter.ts ho
// počítá z dneška). Upozornění se neplánují při jednotlivých událostech:
// po každé změně a při startu appky se spočítá, co má být naplánované, a
// sladí se s tím, co v telefonu opravdu je (i po obnově zálohy do nového
// telefonu, kde v systému není naplánované nic).

import DochazkaNative from '../modules/dochazka-native/src/DochazkaNative';
import { deleteReminderState, getSettings, listReminderStates, setReminderState } from './db';
import { addDaysIso, daysLabel } from './invoiceCalc';
import { kcInvoice } from './invoiceReport';
import { listInvoices } from './invoices';
import type { Invoice } from './types';

const PREFIX = 'inv|';
const HOUR = 8;
const DAYS_AFTER_DUE = [1, 8];
// iOS drží nejvýš 64 naplánovaných upozornění na appku - zbytek patří
// připomenutí zápisu; nejbližší mají přednost, další se doplní při startu.
const MAX_PLANNED = 40;

export interface PlannedReminder {
  key: string;
  fireAtMs: number;
  title: string;
  body: string;
  data: string;
}

// Čistá funkce - co má být naplánované. Minulé termíny se neposílají zpětně.
export function planInvoiceReminders(invoices: Pick<Invoice, 'id' | 'number' | 'status' | 'dueDate' | 'totalKc' | 'client'>[], nowMs: number, enabled: boolean): PlannedReminder[] {
  if (!enabled) return [];
  return invoices
    .filter((i) => i.status === 'issued' && i.id !== null)
    .flatMap((i) =>
      DAYS_AFTER_DUE.map((days, idx) => {
        const [y, m, d] = addDaysIso(i.dueDate, days).split('-').map(Number);
        const who = i.client?.name.trim();
        return {
          key: `${PREFIX}${i.id}|${idx + 1}`,
          fireAtMs: new Date(y, m - 1, d, HOUR).getTime(),
          title: 'Faktura po splatnosti',
          body: `Faktura ${i.number} (${[who, kcInvoice(i.totalKc)].filter(Boolean).join(', ')}) je ${daysLabel(days)} po splatnosti.`,
          data: JSON.stringify({ kind: 'invoice', date: i.dueDate, invoiceId: i.id }),
        };
      })
    )
    .filter((p) => p.fireAtMs > nowMs)
    .sort((a, b) => a.fireAtMs - b.fireAtMs || a.key.localeCompare(b.key))
    .slice(0, MAX_PLANNED);
}

async function sync(nowMs: number): Promise<void> {
  const { invoiceOverdueReminders } = await getSettings();
  const invoices = await listInvoices();
  const planned = planInvoiceReminders(invoices, nowMs, invoiceOverdueReminders);
  const states = new Map((await listReminderStates(PREFIX)).map((s) => [s.key, s]));
  const pending = new Set(await DochazkaNative.pendingNotificationIds());

  for (const p of planned) {
    const payload = JSON.stringify([p.fireAtMs, p.body]);
    if (pending.has(p.key) && states.get(p.key)?.payload === payload) continue;
    DochazkaNative.scheduleNotification(p.key, p.title, p.body, p.fireAtMs, [], p.data);
    await setReminderState(p.key, 'scheduled', new Date(p.fireAtMs).toISOString(), payload);
  }

  const wanted = new Set(planned.map((p) => p.key));
  const open = new Set(invoices.filter((i) => i.status === 'issued').map((i) => i.id));
  for (const key of new Set([...states.keys(), ...[...pending].filter((k) => k.startsWith(PREFIX))])) {
    if (wanted.has(key)) continue;
    // Zrušit naplánované i doručené. Jen u faktury, která je pořád
    // nezaplacená, se už doručené upozornění v centru oznámení nechá.
    if (pending.has(key) || !open.has(Number(key.split('|')[1]))) DochazkaNative.cancelNotification(key);
    await deleteReminderState(key);
  }
}

// Souběžná volání (start appky + návrat na popředí) jdou po sobě.
let queue: Promise<void> = Promise.resolve();

export function syncInvoiceReminders(nowMs?: number): Promise<void> {
  queue = queue.then(() => sync(nowMs ?? Date.now())).catch(() => {});
  return queue;
}
