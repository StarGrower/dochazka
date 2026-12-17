// Práce zapsaná přímo v zakázce, bez místa a polohy (Úpravy 1–5, bod 2).
//
// NETRIVIÁLNÍ ROZHODNUTÍ - je to obyčejný zápis práce (day_work_records) s
// ruční zakázkou a příznakem no_location, ne nová tabulka: počítá se tak sám
// do zakázky, výkazů, faktur i kalendáře a nic se nemusí sčítat ze dvou míst.

import { hoursBetween } from './dayEdit';
import { addDayRecord, deleteDayRecord, getDb, getSettings, listCategories, listNoLocationRecords, updateDayRecord } from './db';
import { defectWarningFor } from './machines';
import { effectiveOrders, listPeople } from './orders';
import type { AppSettings, DayWorkRecordWithCategory } from './types';
import { priceForRecord } from './workCalc';

export const NO_LOCATION_LABEL = 'ruční záznam bez polohy';

export interface OrderWorkDraft {
  date: string; // RRRR-MM-DD
  categoryId: number | null;
  workerId: number;
  timeFrom: string; // '' = nevyplněno
  timeTo: string;
  hours: number | null;
  note: string;
}

export const orderWorkDraft = (r: DayWorkRecordWithCategory): OrderWorkDraft => ({
  date: r.date, categoryId: r.categoryId, workerId: r.workerId, timeFrom: r.timeFrom ?? '', timeTo: r.timeTo ?? '', hours: r.quantity, note: r.note,
});

// "7:00", "7.00" i "7" -> "07:00"; nesmysl zůstane, jak je (odmítne ho uložení).
export function normalizeClock(text: string): string {
  const m = /^(\d{1,2})(?:[:.](\d{2}))?$/.exec(text.trim());
  return m ? `${m[1].padStart(2, '0')}:${m[2] ?? '00'}` : text.trim();
}

// Hodiny z časů (zaokrouhlené podle nastavení); null = časy nejsou úplné.
export const hoursFromTimes = (from: string, to: string, settings: AppSettings): number | null => hoursBetween(normalizeClock(from), normalizeClock(to), settings);

export async function listOrderWork(orderId: number): Promise<DayWorkRecordWithCategory[]> {
  const [records, eff] = await Promise.all([listNoLocationRecords(), effectiveOrders()]);
  return records.filter((r) => eff.records.get(r.id) === orderId);
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

// Vrací upozornění na závadu stroje, jinak null. Chyba = text pro člověka.
export async function saveOrderWork(orderId: number, original: DayWorkRecordWithCategory | null, d: OrderWorkDraft): Promise<string | null> {
  if (original?.invoiceBatchId) throw new Error('Vyfakturovaný zápis nejde změnit.');
  if (!DAY.test(d.date) || Number.isNaN(Date.parse(d.date))) throw new Error('Vyber datum.');
  const settings = await getSettings();
  const category = (await listCategories(true)).find((c) => c.id === d.categoryId);
  if (!category) throw new Error('Vyber druh práce nebo stroj.');
  const timeFrom = d.timeFrom.trim() ? normalizeClock(d.timeFrom) : null;
  const timeTo = d.timeTo.trim() ? normalizeClock(d.timeTo) : null;
  if (!timeFrom !== !timeTo) throw new Error('Doplň čas od i do, nebo nech obojí prázdné.');
  if (timeFrom && timeTo && (!CLOCK.test(timeFrom) || !CLOCK.test(timeTo))) throw new Error('Čas napiš jako 7:00.');
  const hours = d.hours ?? hoursFromTimes(d.timeFrom, d.timeTo, settings);
  if (hours === null || !(hours > 0)) throw new Error('Zadej čas od–do, nebo počet hodin.');
  if (hours > 24) throw new Error('Den má jen 24 hodin.');

  const fields = { date: d.date, categoryId: category.id, quantity: hours, unit: 'hour' as const, workerId: d.workerId, timeFrom, timeTo, note: d.note.trim() };
  // Cena se mění jen se dnem, prací nebo pracovníkem (jako v detailu dne).
  const same = original && original.date === d.date && original.categoryId === category.id && original.workerId === d.workerId && original.unit === 'hour';
  const worker = (await listPeople(true)).find((p) => p.id === d.workerId) ?? null;
  const price = same ? { rateKc: original.rateKc, surchargePct: original.surchargePct } : priceForRecord(d.date, category, 'hour', settings, worker);
  if (original) {
    await updateDayRecord(original.id, { ...fields, ...price });
    return null;
  }
  const warning = await defectWarningFor(d.date, [category.id]);
  await addDayRecord({ ...fields, ...price, source: 'manual', orderId, noLocation: true });
  return warning;
}

export async function deleteOrderWork(r: DayWorkRecordWithCategory): Promise<void> {
  if (r.invoiceBatchId) throw new Error('Vyfakturovaný zápis nejde smazat.');
  // Zápis práce se maže natrvalo; do koše zakázky jde jeho kopie (restoreEntry).
  if (r.orderId !== null) await (await getDb()).runAsync('INSERT INTO order_trash (order_id, record_json, deleted_at) VALUES (?, ?, ?)', [r.orderId, JSON.stringify(r), new Date().toISOString()]);
  await deleteDayRecord(r.id);
}
