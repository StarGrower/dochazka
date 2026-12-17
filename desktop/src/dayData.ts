// Data jednoho dne pro Přehled i Detail dne. Výpočty jsou z jádra a musí
// vyjít stejně jako v telefonu (app/day/[date].tsx).

import { buildDayTimeline, localDayBounds, type TimelineItem } from '../../packages/core/dayTimeline';
import { getDayNote, getDayRecords, getSettings, getVisitsForDay, listCategories, listPlaces, listRoutePointsForTrips, type TripWithState } from '../../packages/core/db';
import { effectiveOrders, listOrders, listPeople } from '../../packages/core/orders';
import { listChanges, type ChangeEntry } from '../../packages/core/changeLog';
import type { DayContext } from '../../packages/core/dayEdit';
import { getTripsForDay } from '../../packages/core/tripKind';
import { tripKm } from '../../packages/core/tripPlan';
import { ME_ID, type DayWorkRecordWithCategory, type Order, type Person, type Place, type RoutePoint, type VisitWithPlace } from '../../packages/core/types';

export interface DayRecord extends DayWorkRecordWithCategory {
  placeName: string | null;
  orderName: string | null;
  workerName: string | null; // null = já
  from: string | null; // čas ze zápisu, jinak z jediného pobytu na místě
  to: string | null;
}

export interface DayData {
  date: string;
  records: DayRecord[];
  timeline: TimelineItem<VisitWithPlace>[];
  trips: TripWithState[];
  points: Map<number, RoutePoint[]>;
  placeNames: Map<number, string>;
  note: string;
  visits: VisitWithPlace[];
  places: Place[];
  orders: Order[];
  workers: Person[]; // nabídka, bez smazaných
  context: DayContext;
  changes: ChangeEntry[];
  hours: number; // moje
  km: number; // pracovní
}

const clock = (ms: number) => new Date(ms).toLocaleTimeString('cs-CZ', { hour: 'numeric', minute: '2-digit' });

export async function loadDay(date: string): Promise<DayData> {
  const [records, visits, trips, note, places, orders, eff, people, settings, categories, changes, active] = await Promise.all([
    getDayRecords(date), getVisitsForDay(date), getTripsForDay(date), getDayNote(date), listPlaces(true), listOrders(), effectiveOrders(), listPeople(true),
    getSettings(), listCategories(true), listChanges({ day: date, limit: 200 }), listPeople(),
  ]);
  const placeNames = new Map(places.map((p) => [p.id, p.name]));
  const orderNames = new Map(orders.map((o) => [o.id, o.name]));
  const workers = new Map(people.map((p) => [p.id, p.name]));
  const timeline = buildDayTimeline(visits, date, Date.now());
  const { startMs, endMs } = localDayBounds(date);
  // Přejezd patří ke dni, kdy začal (stejně jako v kalendáři).
  const own = trips.filter((t) => Date.parse(t.startAt) >= startMs && Date.parse(t.startAt) < endMs);
  return {
    date, note, timeline, trips, placeNames, visits, orders, changes, workers: active,
    places: places.filter((p) => !p.isDeleted),
    context: { settings, categories, people },
    points: await listRoutePointsForTrips(trips.map((t) => t.id)),
    records: records.map((r) => {
      const stays = timeline.filter((i) => i.kind === 'stay' && r.placeId !== null && i.visit.placeId === r.placeId);
      const only = stays.length === 1 && stays[0].kind === 'stay' && r.workerId === ME_ID ? stays[0] : null;
      return {
        ...r,
        placeName: r.placeId === null ? null : placeNames.get(r.placeId) ?? 'Smazané místo',
        orderName: orderNames.get(eff.records.get(r.id) ?? -1) ?? null,
        workerName: r.workerId === ME_ID ? null : workers.get(r.workerId) ?? 'Pracovník',
        from: r.timeFrom ?? (only ? clock(only.segStartMs) : null),
        to: r.timeTo ?? (only ? (only.ongoing ? null : clock(only.segEndMs)) : null),
      };
    }),
    hours: records.filter((r) => r.workerId === ME_ID && r.unit === 'hour').reduce((s, r) => s + r.quantity, 0),
    km: own.filter((t) => !t.isPrivate).reduce((s, t) => s + tripKm(t), 0),
  };
}
