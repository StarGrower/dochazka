// Úpravy jednoho dne najednou (počítač): rozdělaný den -> kontrola -> zápis
// všeho v jedné transakci. Jednotlivé zápisy a ceny jsou tytéž jako v
// telefonu (db.ts, orders.ts, workCalc.ts).

import { addDayRecord, deleteDayRecord, deleteTrip, deleteVisit, getDb, setDayNote, updateDayRecord, updateTripUserFields, updateVisitTimes, type TripWithState } from './db';
import { defectWarningFor } from './machines';
import { setRecordOrder, setTripOrder } from './orders';
import { proposeStayRecord } from './stayProposal';
import type { AppSettings, DayWorkRecord, Person, RateUnit, TripPrivacy, VisitWithPlace, WorkCategory } from './types';
import { applyRounding, priceForRecord } from './workCalc';

export interface RecordDraft {
  key: string;
  original: DayWorkRecord | null; // null = nový zápis
  categoryId: number;
  quantity: number | null; // null = prázdné pole
  unit: RateUnit;
  placeId: number | null;
  order: number | null; // null = automaticky podle místa, -1 = bez zakázky
  workerId: number;
  timeFrom: string; // '' = nevyplněno
  timeTo: string;
  note: string;
  deleted: boolean;
}

export interface VisitDraft {
  original: VisitWithPlace;
  from: string; // HH:MM místního času, '' = neznámý / probíhá
  to: string;
  deleted: boolean;
}

export interface TripDraft {
  original: TripWithState;
  km: number | null; // null = podle měření
  privacy: TripPrivacy;
  vehicleId: number | null;
  order: number | null;
  deleted: boolean;
}

export interface DayDraft {
  records: RecordDraft[];
  visits: VisitDraft[];
  trips: TripDraft[];
  note: string;
}

export interface DayContext {
  settings: AppSettings;
  categories: WorkCategory[]; // i smazané
  people: Person[];
}

const two = (n: number) => String(n).padStart(2, '0');
export const clockOf = (iso: string | null): string => {
  if (!iso) return '';
  const d = new Date(iso);
  return `${two(d.getHours())}:${two(d.getMinutes())}`;
};
const padClock = (t: string | null) => (t ? t.padStart(5, '0') : '');

export const recordDraft = (r: DayWorkRecord): RecordDraft => ({
  key: `r${r.id}`, original: r, categoryId: r.categoryId, quantity: r.quantity, unit: r.unit, placeId: r.placeId, order: r.orderManual ? r.orderId : null,
  workerId: r.workerId, timeFrom: padClock(r.timeFrom), timeTo: padClock(r.timeTo), note: r.note, deleted: false,
});

export function dayDraft(records: DayWorkRecord[], visits: VisitWithPlace[], trips: TripWithState[], note: string): DayDraft {
  return {
    records: records.map(recordDraft),
    visits: visits.map((v) => ({ original: v, from: v.startUncertain ? '' : clockOf(v.startAt), to: clockOf(v.endAt), deleted: false })),
    trips: trips.map((t) => ({ original: t, km: t.kmOverride, privacy: t.privacy, vehicleId: t.vehicleCategoryId, order: t.orderManual ? t.orderId : null, deleted: false })),
    note,
  };
}

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

// Hodiny z časů "od - do"; přes půlnoc se počítá do dalšího dne.
export function hoursBetween(from: string, to: string, settings: AppSettings): number | null {
  if (!CLOCK.test(from) || !CLOCK.test(to) || from === to) return null;
  const min = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  return applyRounding(((min(to) - min(from) + 1440) % 1440) / 60, settings);
}

// Množství, které appka k pobytu navrhuje (přestávka, zaokrouhlení).
export const stayHours = (ms: number, c: DayContext): number => proposeStayRecord(ms, null, c.settings, c.categories)?.quantity ?? applyRounding(ms / 3600000, c.settings);

// Čas pobytu na tomtéž dni, kdy začal / skončil (pobyt přes půlnoc).
function withClock(iso: string, clock: string): string {
  const d = new Date(iso);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), Number(clock.slice(0, 2)), Number(clock.slice(3))).toISOString();
}

// null = beze změny
function visitTimes(v: VisitDraft, date: string): { startAt: string; endAt: string | null } | null {
  const o = v.original;
  const fromChanged = v.from !== (o.startUncertain ? '' : clockOf(o.startAt));
  const toChanged = v.to !== clockOf(o.endAt);
  if (!fromChanged && !toChanged) return null;
  const name = o.placeName ?? 'Neznámé místo';
  if (!CLOCK.test(v.from)) throw new Error(`${name}: doplň čas od.`);
  if (v.to && !CLOCK.test(v.to)) throw new Error(`${name}: čas do není platný.`);
  if (!v.to && o.endAt) throw new Error(`${name}: doplň čas do.`);
  const startAt = fromChanged ? withClock(o.startAt, v.from) : o.startAt;
  const endAt = !v.to ? null : toChanged ? withClock(o.endAt ?? `${date}T12:00:00`, v.to) : o.endAt;
  if (endAt && Date.parse(endAt) <= Date.parse(startAt)) throw new Error(`${name}: čas do musí být po čase od.`);
  return { startAt, endAt };
}

const recordChanged = (r: RecordDraft): boolean => {
  if (!r.original) return !r.deleted;
  const a = recordDraft(r.original);
  return (Object.keys(a) as (keyof RecordDraft)[]).some((k) => k !== 'original' && a[k] !== r[k]);
};
const tripChanged = (t: TripDraft) => {
  const o = t.original;
  return { fields: t.km !== o.kmOverride || t.privacy !== o.privacy || t.vehicleId !== o.vehicleCategoryId, order: t.order !== (o.orderManual ? o.orderId : null) };
};

export function isDayChanged(d: DayDraft, originalNote: string): boolean {
  return (
    d.note !== originalNote ||
    d.records.some(recordChanged) ||
    d.visits.some((v) => v.deleted || v.from !== (v.original.startUncertain ? '' : clockOf(v.original.startAt)) || v.to !== clockOf(v.original.endAt)) ||
    d.trips.some((t) => t.deleted || tripChanged(t).fields || tripChanged(t).order)
  );
}

// Sazba se mění jen při změně práce, jednotky nebo pracovníka - dosavadní
// zápis si jinak drží cenu ze dne, kdy vznikl.
export function draftPrice(date: string, r: RecordDraft, c: DayContext): { rateKc: number; surchargePct: number } {
  const o = r.original;
  const worker = c.people.find((p) => p.id === r.workerId) ?? null;
  const category = c.categories.find((x) => x.id === r.categoryId);
  const same = o && o.categoryId === r.categoryId && o.workerId === r.workerId;
  if (o && same && o.unit === r.unit) return { rateKc: o.rateKc, surchargePct: o.surchargePct };
  if (!category) throw new Error('Vyber práci.');
  const price = priceForRecord(date, category, r.unit, c.settings, worker);
  return o && same ? { rateKc: price.rateKc, surchargePct: o.surchargePct } : price;
}

// Vrací upozornění na závadu stroje (jako telefon), jinak null.
export async function saveDay(date: string, draft: DayDraft, originalNote: string, c: DayContext): Promise<string | null> {
  const records = draft.records.filter(recordChanged);
  // Nejdřív zkontrolovat všechno, pak teprve psát.
  const visits = draft.visits.filter((v) => !v.deleted).flatMap((v) => {
    const times = visitTimes(v, date);
    return times ? [{ id: v.original.id, ...times }] : [];
  });
  const prices = new Map<RecordDraft, ReturnType<typeof draftPrice>>();
  for (const r of records) {
    if (r.original?.invoiceBatchId && (r.deleted || r.categoryId !== r.original.categoryId || r.quantity !== r.original.quantity || r.unit !== r.original.unit)) {
      throw new Error('Vyfakturovaný zápis nejde změnit.');
    }
    if (r.deleted) continue;
    const name = c.categories.find((x) => x.id === r.categoryId)?.name ?? 'Zápis';
    if (r.quantity === null || !(r.quantity > 0)) throw new Error(`${name}: doplň množství.`);
    if (r.unit === 'hour' && r.quantity > 24) throw new Error(`${name}: den má jen 24 hodin.`);
    if (!!r.timeFrom !== !!r.timeTo) throw new Error(`${name}: doplň čas od i do, nebo nech obojí prázdné.`);
    prices.set(r, draftPrice(date, r, c));
  }
  for (const t of draft.trips) if (t.km !== null && !(t.km >= 0)) throw new Error('Přejezd: km nejsou platné.');
  const note = draft.note.trim() ? draft.note : '';
  if (c.settings.dayNoteRequired && !note && draft.records.some((r) => !r.deleted)) throw new Error('Doplň poznámku ke dni (je nastavená jako povinná).');

  const added = records.filter((r) => !r.original && !r.deleted);
  const warning = await defectWarningFor(date, added.map((r) => r.categoryId));

  const db = await getDb();
  await db.execAsync('BEGIN IMMEDIATE');
  try {
    for (const r of records) {
      const o = r.original;
      if (r.deleted) {
        if (o) await deleteDayRecord(o.id);
        continue;
      }
      const common = {
        categoryId: r.categoryId, quantity: r.quantity as number, unit: r.unit, placeId: r.placeId, workerId: r.workerId,
        timeFrom: r.timeFrom || null, timeTo: r.timeTo || null, note: r.note.trim(), ...prices.get(r)!,
      };
      if (!o) {
        await addDayRecord({ date, source: 'manual', orderId: r.order, ...common });
        continue;
      }
      await updateDayRecord(o.id, common);
      if (r.order !== (o.orderManual ? o.orderId : null)) await setRecordOrder(o.id, r.order);
    }
    for (const v of draft.visits) if (v.deleted) await deleteVisit(v.original.id);
    for (const v of visits) await updateVisitTimes(v.id, v.startAt, v.endAt);
    for (const t of draft.trips) {
      if (t.deleted) {
        await deleteTrip(t.original.id);
        continue;
      }
      const changed = tripChanged(t);
      if (changed.fields) await updateTripUserFields(t.original.id, { kmOverride: t.km, privacy: t.privacy, vehicleCategoryId: t.vehicleId });
      if (changed.order) await setTripOrder(t.original.id, t.order);
    }
    if (note !== originalNote) await setDayNote(date, note);
    await db.execAsync('COMMIT');
  } catch (e) {
    await db.execAsync('ROLLBACK');
    throw e;
  }
  return warning;
}
