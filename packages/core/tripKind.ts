// Soukromé a služební jízdy (Úpravy 1–5, bod 4) - jedno místo pro kalendář,
// den, výkazy i knihu jízd.
//
// - Ruční volba je uložená u jízdy: is_private = soukromá, is_business =
//   služební. Obojí 0 = automaticky.
// - Automatika se dopočítává (effectiveOrders v orders.ts): služební je jízda
//   se zakázkou, s km v Práci a strojích, nebo jízda řidiče na pracovní
//   místo (z něj), kde má ten den zápis práce. Všechno ostatní je soukromé.

import { rawAllTrips, rawMonthTripKm, rawTripsForDay, type TripWithState } from './db';
import { toIsoDate } from './format';
import { effectiveOrders, type EffectiveOrders } from './orders';
import type { TripPrivacy } from './types';

const withKind = (trips: TripWithState[], eff: EffectiveOrders): TripWithState[] =>
  trips.map((t) => ({ ...t, isPrivate: eff.privateTrips.has(t.id), autoPrivate: eff.autoPrivate.has(t.id) }));

// Rozdělaná úprava: ruční volba, jinak automatika (jízda s vybranou zakázkou je služební).
export const privacyNow = (privacy: TripPrivacy, autoPrivate: boolean, orderId: number | null): boolean =>
  privacy === 'auto' ? autoPrivate && !(orderId !== null && orderId > 0) : privacy === 'private';

// Přejezdy zasahující do místního dne.
export async function getTripsForDay(date: string, eff?: EffectiveOrders): Promise<TripWithState[]> {
  return withKind(await rawTripsForDay(date), eff ?? (await effectiveOrders()));
}

export async function listAllTrips(eff?: EffectiveOrders): Promise<TripWithState[]> {
  return withKind(await rawAllTrips(), eff ?? (await effectiveOrders()));
}

// Služební km podle místního dne začátku přejezdu (kalendář).
export async function getMonthTripKm(year: number, month: number): Promise<Record<string, number>> {
  const [rows, eff] = await Promise.all([rawMonthTripKm(year, month), effectiveOrders()]);
  const result: Record<string, number> = {};
  for (const r of rows) {
    if (eff.privateTrips.has(r.id)) continue;
    const key = toIsoDate(new Date(r.startAt));
    result[key] = (result[key] ?? 0) + r.km;
  }
  return result;
}

export interface OmittedTrips {
  count: number;
  km: number;
}

// "Vynecháno: 3 soukromé jízdy, 84 km"; null = nic vynechaného.
export function omittedText(o: OmittedTrips): string | null {
  if (o.count === 0) return null;
  const noun = o.count === 1 ? 'soukromá jízda' : o.count < 5 ? 'soukromé jízdy' : 'soukromých jízd';
  return `Vynecháno: ${o.count} ${noun}, ${Math.round(o.km)} km`;
}
