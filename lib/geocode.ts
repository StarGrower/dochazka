// Nejbližší obec k souřadnicím (oprava 2, F1/F2) - reverzní geokódování
// přes Apple (expo-location -> reverseGeocodeAsync, zdarma).
//
// NETRIVIÁLNÍ ROZHODNUTÍ - nedohledává se při záznamu polohy (baterie,
// na pozadí často bez sítě), ale až při ZOBRAZENÍ (ladicí deník, průběh
// dne) a exportu. Výsledky se cachují v DB podle souřadnic zaokrouhlených
// na 3 desetinná místa (~100 m). Bez internetu zůstanou jen souřadnice a
// obec se doplní při dalším otevření (chyba se necachuje).

import * as Location from 'expo-location';

import { geocodeKey } from '../packages/core/locality';
import { getGeocodeCache, putGeocodeCache } from './db';

export { geocodeKey, nearLocalityLabel } from '../packages/core/locality';

// Apple geokodér má limit na počet dotazů - jedno otevření obrazovky
// dohledá nejvýš tolik nových míst (zbytek při dalším otevření).
const MAX_LOOKUPS_PER_CALL = 25;

let inFlight: Promise<unknown> = Promise.resolve();

// Vrátí mapu klíč -> název obce pro zadané body (z cache + nově dohledané).
export function resolveLocalities(points: { latitude: number; longitude: number }[]): Promise<Map<string, string>> {
  // Jedno dohledávání najednou - dvě obrazovky by jinak dotazy zdvojily.
  const run = inFlight.then(async () => {
    const unique = new Map<string, { latitude: number; longitude: number }>();
    for (const p of points) unique.set(geocodeKey(p.latitude, p.longitude), p);
    const result = await getGeocodeCache([...unique.keys()]);

    let lookups = 0;
    for (const [key, p] of unique) {
      if (result.has(key) || lookups >= MAX_LOOKUPS_PER_CALL) continue;
      lookups++;
      try {
        const [address] = await Location.reverseGeocodeAsync({ latitude: p.latitude, longitude: p.longitude });
        const locality = address?.city ?? address?.district ?? address?.subregion ?? null;
        if (locality) {
          result.set(key, locality);
          await putGeocodeCache(key, locality);
        }
      } catch {
        break; // typicky bez sítě nebo limit - zkusí se příště
      }
    }
    return result;
  });
  inFlight = run.catch(() => {});
  return run;
}
