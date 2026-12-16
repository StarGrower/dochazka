// ARES (veřejný registr ekonomických subjektů) - doplnění odběratele podle
// IČO a hledání podle jména. Oficiální REST API, bez klíče a zdarma:
// https://ares.gov.cz/stranky/vyvojar-info
// popis: https://ares.gov.cz/ekonomicke-subjekty-v-be/rest/v3/api-docs
// - detail: GET /ekonomicke-subjekty/{ico}
// - hledání: POST /ekonomicke-subjekty/vyhledat { obchodniJmeno, sidlo: { textovaAdresa }, pocet, start }
//
// Na server jde JEN zadané IČO, nebo hledaný text (a obec) - nic dalšího
// z appky. Neplatné IČO se ohlásí bez dotazu.

import type { InvoiceParty } from './types';

const BASE = 'https://ares.gov.cz/ekonomicke-subjekty-v-be/rest/ekonomicke-subjekty';
const TIMEOUT_MS = 10000;

export const ARES_MIN_CHARS = 3;
export const ARES_MAX_RESULTS = 10;

export interface AresSubject extends InvoiceParty {
  town: string; // obec sídla (řádek našeptávače)
}

export interface AresSearch {
  items: AresSubject[];
  more: boolean; // je jich víc, než se ukazuje -> "Upřesni hledání"
}

// Chyba s textem přímo pro uživatele.
export class AresError extends Error {}

interface AresRaw {
  ico?: string;
  obchodniJmeno?: string;
  dic?: string;
  sidlo?: { nazevObce?: string; textovaAdresa?: string };
}

// "1234567" -> "01234567" (ARES i faktura mají 8 číslic)
export function normalizeIco(text: string): string | null {
  const digits = text.replace(/\s/g, '');
  return /^\d{1,8}$/.test(digits) ? digits.padStart(8, '0') : null;
}

// Kontrolní číslice IČO (váhy 8..2, mod 11).
export function icoValid(text: string): boolean {
  const ico = normalizeIco(text);
  if (!ico || ico === '00000000') return false;
  const sum = [...ico.slice(0, 7)].reduce((s, c, i) => s + Number(c) * (8 - i), 0);
  return (11 - (sum % 11)) % 10 === Number(ico[7]);
}

// "Letenská 525/15, Malá Strana, 11800 Praha 1" -> PSČ s mezerou jako na faktuře.
export const formatAresAddress = (address: string) => address.replace(/(^|[\s,])(\d{3})(\d{2})(?=\s+\D)/, '$1$2 $3').trim();

function toSubject(r: AresRaw): AresSubject | null {
  if (!r.ico || !r.obchodniJmeno) return null; // záznam bez IČO se na fakturu nehodí
  return { name: r.obchodniJmeno.trim(), ico: r.ico, dic: r.dic ?? '', address: formatAresAddress(r.sidlo?.textovaAdresa ?? ''), town: r.sidlo?.nazevObce ?? '' };
}

// `signal` = zrušení volajícím (další písmeno v hledání) -> vyhodí AbortError.
async function request(path: string, body: object | null, signal?: AbortSignal): Promise<{ status: number; json: unknown }> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, TIMEOUT_MS);
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  signal?.addEventListener('abort', abort);
  try {
    const res = await fetch(`${BASE}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: body ? { Accept: 'application/json', 'Content-Type': 'application/json' } : { Accept: 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    return { status: res.status, json: await res.json().catch(() => null) };
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new AresError(timedOut ? 'ARES neodpovídá. Zkus to za chvíli, nebo údaje vyplň ručně.' : 'ARES není dostupný - zkontroluj připojení k internetu, nebo údaje vyplň ručně.');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

export async function aresByIco(text: string, signal?: AbortSignal): Promise<AresSubject> {
  const ico = normalizeIco(text);
  if (!ico || !icoValid(ico)) throw new AresError('IČO není platné - zkontroluj, jestli v něm není překlep.');
  const { status, json } = await request(`/${ico}`, null, signal);
  if (status === 404) throw new AresError(`IČO ${ico} v ARES není.`);
  const subject = status === 200 ? toSubject((json ?? {}) as AresRaw) : null;
  if (!subject) throw new AresError('ARES teď nejde načíst. Zkus to za chvíli, nebo údaje vyplň ručně.');
  return subject;
}

export async function aresSearch(name: string, town: string, signal?: AbortSignal): Promise<AresSearch> {
  const query = name.trim();
  if (query.length < ARES_MIN_CHARS) return { items: [], more: false };
  const { status, json } = await request(
    '/vyhledat',
    { obchodniJmeno: query, ...(town.trim() ? { sidlo: { textovaAdresa: town.trim() } } : {}), pocet: ARES_MAX_RESULTS, start: 0 },
    signal
  );
  if (status === 400 && (json as { subKod?: string } | null)?.subKod === 'VYSTUP_PRILIS_MNOHO_VYSLEDKU') return { items: [], more: true };
  if (status === 404) return { items: [], more: false };
  if (status !== 200) throw new AresError('Hledání v ARES teď nejde. Zkus to za chvíli, nebo údaje vyplň ručně.');
  const { pocetCelkem = 0, ekonomickeSubjekty = [] } = (json ?? {}) as { pocetCelkem?: number; ekonomickeSubjekty?: AresRaw[] };
  return {
    items: ekonomickeSubjekty.map(toSubject).filter((s): s is AresSubject => s !== null).slice(0, ARES_MAX_RESULTS),
    more: pocetCelkem > ARES_MAX_RESULTS,
  };
}

const FIELD_LABEL = { name: 'Jméno', address: 'Adresa', ico: 'IČO', dic: 'DIČ' } as const;

// Co se doplněním změní. Prázdná hodnota z ARES nic nemaže (DIČ u
// neplátce); `overwritten` = vyplněná pole, která by se přepsala.
export function aresChanges(current: InvoiceParty, found: InvoiceParty): { patch: Partial<InvoiceParty>; overwritten: string[] } {
  const patch: Partial<InvoiceParty> = {};
  const overwritten: string[] = [];
  for (const key of ['name', 'address', 'ico', 'dic'] as const) {
    const before = current[key].trim();
    if (!found[key] || found[key] === before) continue;
    patch[key] = found[key];
    // stejné IČO jen doplněné nulami není přepis
    if (before && !(key === 'ico' && normalizeIco(before) === found.ico)) overwritten.push(`${FIELD_LABEL[key]}: ${before} → ${found[key]}`);
  }
  return { patch, overwritten };
}
