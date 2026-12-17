// Formát balíčku pro přenos (.dprenos) - bez DB a bez React Native, stejný
// kód použije appka, skripty i desktop.
//
//   DPRENOS1 | délka hlavičky (4 B, big-endian) | hlavička (JSON)
//            | AES-256-GCM(ZIP) + tag 16 B | SHA-256 všeho předchozího (32 B)
//
// - Nešifrovaná hlavička má jen parametry šifry. Osoba, zařízení, rozsah i
//   počty jsou v manifestu UVNITŘ šifry - kdo heslo nemá, nic se nedozví.
//   Hlavička je ověřená spolu se šifrou (AAD), změna se pozná.
// - Součet na konci není ochrana (tou je GCM): pozná poškozený nebo
//   nedostažený soubor ještě před heslem, takže "špatné heslo" a "poškozený
//   soubor" jsou dvě různé hlášky.
// - Klíč: PBKDF2-HMAC-SHA256, nová sůl a nonce pro každý balíček.

import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';

import type { TransferIssuer } from './issuer';
import { sha256Hex } from './sha256';

export const TRANSFER_FORMAT = 1;
export const TRANSFER_MAGIC = 'DPRENOS1';
export const BACKUP_MAGIC = 'DOCHZK01';
export const TRANSFER_EXTENSION = '.dprenos';
export const PBKDF2_ITERATIONS = 600_000;
export const PBKDF2_MAX_ITERATIONS = 10_000_000; // víc = poškozený nebo podvržený soubor
export const MIN_PASSWORD_LENGTH = 12;

export type TransferErrorCode = 'not_transfer' | 'is_backup' | 'corrupt' | 'newer' | 'password' | 'own';

export class TransferError extends Error {
  code: TransferErrorCode;
  constructor(code: TransferErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

export const TRANSFER_MESSAGES: Record<TransferErrorCode, string> = {
  not_transfer: 'Tohle není soubor pro přenos z Docházky.',
  is_backup: 'Tohle je záloha, ne přenos. Zálohu obnovíš v Nastavení → Záloha.',
  corrupt: 'Soubor je poškozený nebo neúplný. Pošli ho znovu.',
  newer: 'Soubor je z novější verze Docházky. Nejdřív aktualizuj tuhle appku.',
  password: 'Špatné heslo pro přenos.',
  own: 'Tenhle soubor vznikl na tomhle zařízení. Načti ho na tom druhém.',
};
export const transferError = (code: TransferErrorCode) => new TransferError(code, TRANSFER_MESSAGES[code]);

// Heslo se píše na dvou zařízeních: "ř" z Macu a z Windows může mít jiné
// bajty a klávesnice iPhonu ráda přidá mezeru na konec.
export const normalizePassword = (password: string) => password.trim().normalize('NFC');

export interface TransferHeader {
  format: number;
  kdf: 'PBKDF2-HMAC-SHA256';
  iterations: number;
  salt: string; // base64, 16 B
  nonce: string; // base64, 12 B
  cipher: 'AES-256-GCM';
}

export interface Envelope {
  header: TransferHeader;
  aad: Uint8Array; // vše před šifrou (vstupuje do ověření)
  sealed: Uint8Array; // šifra + tag
}

// Vše před šifrou - skládá ji odesílatel (Swift, node) a čte příjemce.
export function buildPrefix(header: TransferHeader): Uint8Array {
  const json = strToU8(JSON.stringify(header));
  const out = new Uint8Array(12 + json.length);
  out.set(strToU8(TRANSFER_MAGIC));
  new DataView(out.buffer).setUint32(8, json.length);
  out.set(json, 12);
  return out;
}

export function buildEnvelope(prefix: Uint8Array, sealed: Uint8Array): Uint8Array {
  const body = new Uint8Array(prefix.length + sealed.length);
  body.set(prefix);
  body.set(sealed, prefix.length);
  const out = new Uint8Array(body.length + 32);
  out.set(body);
  out.set(hexToBytes(sha256Hex(body)), body.length);
  return out;
}

const hexToBytes = (hex: string) => Uint8Array.from(hex.match(/../g) ?? [], (h) => parseInt(h, 16));

export function readEnvelope(file: Uint8Array): Envelope {
  const magic = strFromU8(file.subarray(0, 8), true);
  if (magic === BACKUP_MAGIC) throw transferError('is_backup');
  // Novější formát má jiné číslo na konci značky.
  if (/^DPRENOS\d$/.test(magic) && magic !== TRANSFER_MAGIC) throw transferError('newer');
  if (magic !== TRANSFER_MAGIC) throw transferError('not_transfer');
  if (file.length < 12 + 2 + 16 + 32) throw transferError('corrupt');
  const body = file.subarray(0, file.length - 32);
  const sum = hexToBytes(sha256Hex(body));
  if (!sum.every((b, i) => b === file[body.length + i])) throw transferError('corrupt');

  const length = new DataView(file.buffer, file.byteOffset).getUint32(8);
  if (12 + length + 16 > body.length) throw transferError('corrupt');
  let header: TransferHeader;
  try {
    header = JSON.parse(strFromU8(body.subarray(12, 12 + length))) as TransferHeader;
  } catch {
    throw transferError('corrupt');
  }
  if (typeof header.format !== 'number') throw transferError('corrupt');
  if (header.format > TRANSFER_FORMAT) throw transferError('newer');
  const { iterations } = header;
  if (
    header.kdf !== 'PBKDF2-HMAC-SHA256' || header.cipher !== 'AES-256-GCM' ||
    !Number.isInteger(iterations) || iterations < PBKDF2_ITERATIONS || iterations > PBKDF2_MAX_ITERATIONS ||
    !/^[A-Za-z0-9+/]{22}==$/.test(header.salt) || !/^[A-Za-z0-9+/]{16}$/.test(header.nonce)
  ) {
    throw transferError('corrupt');
  }
  return { header, aad: body.subarray(0, 12 + length), sealed: body.subarray(12 + length) };
}

// --- obsah (ZIP uvnitř šifry) ---

export type TransferValue = string | number | null | TransferValue[] | { [key: string]: TransferValue };

export interface TransferRecord {
  uuid: string; // u záznamů bez uuid přirozený klíč (datum, místo, …)
  updatedAt: string | null;
  hash: string; // otisk `data`
  data: Record<string, TransferValue>;
  // Souřadnice zvlášť; v přenosu "bez poloh" chybí i s otiskem (z otisku by
  // šly souřadnice uhodnout).
  geo?: Record<string, number | null>;
  geoHash?: string;
}

export type TransferScope = { kind: 'all' } | { kind: 'period'; from: string; to: string } | { kind: 'order'; orderUuid: string; orderName: string };

export interface TransferSummary {
  days: number;
  orders: number;
  invoices: number;
  clients: number;
}

export interface TransferManifest {
  format: number;
  schema: number; // verze databáze odesílatele (PRAGMA user_version)
  packageId: string;
  seq: number; // pořadí balíčku v rámci větve
  deviceId: string;
  branchId: string;
  issuingDeviceId: string; // kdo vystavuje faktury (číselnou řadu); '' = jiné zařízení
  issuer?: TransferIssuer; // chybí v balíčcích před etapou C
  // Co odesílatel naposledy načetl: pořadí balíčku vůbec a balíčku se všemi daty.
  seen?: { deviceId: string; branchId: string; any: number; full: number }[];
  // Jen v balíčku s příležitostnými příjmy; mají vlastní pořadí (syncPeers.ts).
  sideIncomes?: { seen: { deviceId: string; branchId: string; any: number; full: number }[] };
  person: { uuid: string; name: string };
  createdAt: string;
  scope: TransferScope;
  noLocations: boolean;
  omitted: Record<string, string[]>; // vynechané sloupce: tabulka -> sloupce
  counts: Record<string, number>; // záznamů v data/<tabulka>.json
  files: { photos: number; invoicePdfs: number; routes: number };
  summary: TransferSummary;
}

export interface TransferTombstone {
  table: string;
  uuid: string;
  deletedAt: string;
}

// Otisk verze, kterou má odesílatel od příjemce - jeho potvrzení příjmu.
export interface TransferAck {
  deviceId: string;
  branchId: string;
  table: string;
  uuid: string;
  hash: string;
  geoHash: string | null;
}

export interface TransferRoute {
  trip: string; // uuid přejezdu
  points: [string, number, number, number | null, number | null][]; // čas, šířka, délka, přesnost m, rychlost m/s
}

// Řádek záznamu změn (changeLogSchema.ts).
export interface TransferChange {
  uuid: string;
  at: string;
  device: string;
  table: string;
  record: string; // uuid záznamu
  day: string | null;
  title: string;
  action: string;
  changes: string; // JSON {sloupec: [předtím, potom]}
}

export interface TransferPackage {
  manifest: TransferManifest;
  records: Record<string, TransferRecord[]>;
  deleted: TransferTombstone[];
  acks: TransferAck[];
  routes: TransferRoute[];
  changes: TransferChange[];
  files: Record<string, Uint8Array>; // fotky/<uuid>.jpg, faktury/<uuid verze>.pdf
}

export function canonicalJson(value: TransferValue | undefined): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

export const contentHash = (value: TransferValue) => sha256Hex(canonicalJson(value));

export function packToZip(p: TransferPackage): Uint8Array {
  const json = (v: unknown): [Uint8Array, { level: 6 }] => [strToU8(JSON.stringify(v)), { level: 6 }];
  const entries: Zippable = {
    'manifest.json': json(p.manifest),
    'data/_smazano.json': json(p.deleted),
    'data/_potvrzeni.json': json(p.acks),
    'data/_zmeny.json': json(p.changes),
  };
  for (const [table, rows] of Object.entries(p.records)) entries[`data/${table}.json`] = json(rows);
  if (p.routes.length > 0) entries['data/_trasy.json'] = json(p.routes);
  // Fotky a PDF už komprimované jsou.
  for (const [name, bytes] of Object.entries(p.files)) entries[name] = [bytes, { level: 0 }];
  return zipSync(entries);
}

export function unpackZip(zip: Uint8Array, knownSchema: number): TransferPackage {
  let entries: Record<string, Uint8Array>;
  let manifest: TransferManifest;
  try {
    entries = unzipSync(zip);
    manifest = JSON.parse(strFromU8(entries['manifest.json'])) as TransferManifest;
  } catch {
    throw transferError('corrupt');
  }
  if (manifest.format > TRANSFER_FORMAT || manifest.schema > knownSchema) throw transferError('newer');
  const read = <T>(name: string): T[] => (entries[name] ? (JSON.parse(strFromU8(entries[name])) as T[]) : []);
  try {
    const records: Record<string, TransferRecord[]> = {};
    for (const [table, count] of Object.entries(manifest.counts)) {
      records[table] = read<TransferRecord>(`data/${table}.json`);
      const ok = records[table].length === count && records[table].every((r) => r.hash === contentHash(r.data) && (!r.geo || r.geoHash === contentHash(r.geo)));
      if (!ok) throw transferError('corrupt');
    }
    const files: Record<string, Uint8Array> = {};
    for (const [name, bytes] of Object.entries(entries)) if (!name.startsWith('data/') && name !== 'manifest.json') files[name] = bytes;
    return {
      manifest,
      records,
      deleted: read<TransferTombstone>('data/_smazano.json'),
      acks: read<TransferAck>('data/_potvrzeni.json'),
      routes: read<TransferRoute>('data/_trasy.json'),
      changes: read<TransferChange>('data/_zmeny.json'), // balíček z verze databáze 13 ho nemá
      files,
    };
  } catch {
    throw transferError('corrupt');
  }
}

// --- popisky ---

const plural = (n: number, one: string, few: string, many: string) => `${n} ${n === 1 ? one : n >= 2 && n <= 4 ? few : many}`;

// "46 dní, 3 zakázky, 9 faktur, 4 odběratelé, bez poloh"
export function summaryText(m: Pick<TransferManifest, 'summary' | 'noLocations' | 'sideIncomes'>): string {
  const s = m.summary;
  return [
    plural(s.days, 'den', 'dny', 'dní'),
    plural(s.orders, 'zakázka', 'zakázky', 'zakázek'),
    plural(s.invoices, 'faktura', 'faktury', 'faktur'),
    plural(s.clients, 'odběratel', 'odběratelé', 'odběratelů'),
    m.noLocations ? 'bez poloh' : 'včetně poloh',
    ...(m.sideIncomes ? ['včetně příležitostných příjmů'] : []),
  ].join(', ');
}

export function scopeText(scope: TransferScope): string {
  const d = (iso: string) => `${Number(iso.slice(8, 10))}. ${Number(iso.slice(5, 7))}. ${iso.slice(0, 4)}`;
  if (scope.kind === 'period') return `období ${d(scope.from)} – ${d(scope.to)}`;
  if (scope.kind === 'order') return `zakázka ${scope.orderName}`;
  return 'všechna data';
}
