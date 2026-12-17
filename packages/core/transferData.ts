// Obsah balíčku pro přenos: výběr záznamů z databáze podle rozsahu, převod
// místních čísel řádků na uuid a vynechání poloh. Zápis do souboru a
// šifrování: lib/transfer.ts, formát: lib/transferFormat.ts.
//
// NETRIVIÁLNÍ ROZHODNUTÍ
// - Částečný export (období, zakázka) si vždy vezme i to, na co záznamy
//   odkazují (stroj, místo, zakázka, odběratel, člověk…), jinak by na
//   počítači chyběly názvy. Měkké odkazy (softRefs) nic nepřidávají.
// - Faktura se přenáší celá: položky, verze i s PDF a upomínky jsou uvnitř
//   jejího záznamu. Stejně tak místa uvnitř zakázky.
// - "Bez přesných poloh" nevynechává jen body tras: pryč jsou souřadnice
//   pobytů, přejezdů, tankování i uložených míst a metadata fotek (EXIF).
// - Ladicí deník, surové události polohy a cache názvů obcí se nepřenášejí
//   nikdy.

import { getDb, getSettings, getSyncState, nextExportSeq, SCHEMA_VERSION } from './db';
import { toIsoDate } from './format';
import { getIssuer, issuerForPackage, saveIssuer, type IssuerState } from './issuer';
import { effectiveOrders } from './orders';
import { seenPackages } from './syncPeers';
import { isSideIncome, SYNC_ENTITIES, SYNCED_SETTINGS, UUID_SQL, type SyncEntity } from './syncSchema';
import {
  contentHash,
  TRANSFER_FORMAT,
  type TransferAck,
  type TransferChange,
  type TransferManifest,
  type TransferPackage,
  type TransferRecord,
  type TransferRoute,
  type TransferScope,
  type TransferTombstone,
  type TransferValue,
} from './transferFormat';
import { ME_ID } from './types';

type Row = Record<string, string | number | null>;

export type ExportScope = { kind: 'all' } | { kind: 'period'; from: string; to: string } | { kind: 'order'; orderId: number };

export interface ExportOptions {
  scope: ExportScope;
  noLocations: boolean;
  handOver?: boolean; // předat druhé straně vystavování faktur (jen se všemi daty)
  sideIncomes?: boolean; // včetně příležitostných příjmů: jen mezi mými zařízeními, tedy jen se všemi daty
}

interface Loaded {
  rows: Map<string, Row[]>; // tabulka -> řádky
  byId: Map<string, Map<number, Row>>;
  orderPlaces: { order_id: number; place_id: number }[];
  // Místa přenesená bez souřadnic: 0, 0 v databázi není poloha, ven nejde.
  hiddenPlaces: Set<number>;
}

const entityOf = new Map(SYNC_ENTITIES.map((e) => [e.table, e]));

async function load(): Promise<Loaded> {
  const db = await getDb();
  const rows = new Map<string, Row[]>();
  const byId = new Map<string, Map<number, Row>>();
  for (const e of SYNC_ENTITIES) {
    const columns = (await db.getAllAsync<{ name: string }>(`PRAGMA table_info(${e.table})`)).map((c) => c.name).filter((c) => !e.skip?.includes(c));
    let list = await db.getAllAsync<Row>(`SELECT ${columns.join(', ')} FROM ${e.table} ${e.where ? `WHERE ${e.where}` : ''}`);
    if (e.table === 'settings') list = list.filter((r) => SYNCED_SETTINGS.includes(String(r.key)));
    rows.set(e.table, list);
    byId.set(e.table, new Map(list.filter((r) => typeof r.id === 'number').map((r) => [r.id as number, r])));
  }
  const orderPlaces = await db.getAllAsync<{ order_id: number; place_id: number }>('SELECT order_id, place_id FROM order_places');
  const hidden = await db.getAllAsync<{ id: number }>('SELECT id FROM places WHERE coords_hidden = 1');
  return { rows, byId, orderPlaces, hiddenPlaces: new Set(hidden.map((p) => p.id)) };
}

// --- výběr podle rozsahu ---

const dayOf = (value: string | number | null): string | null =>
  value === null ? null : /^\d{4}-\d{2}-\d{2}$/.test(String(value)) ? String(value) : toIsoDate(new Date(String(value)));

// Sloupce, podle kterých záznam patří do období (dva = od-do).
const PERIOD_COLUMNS: Record<string, string[]> = {
  day_work_records: ['date'], day_notes: ['date'], order_expenses: ['date'], order_items: ['date'], visits: ['start_at', 'end_at'], trips: ['start_at', 'end_at'],
  invoice_batches: ['created_at'], invoices: ['issue_date'], counter_readings: ['read_at'], service_records: ['done_at'], defects: ['created_at'],
  fuel_entries: ['fueled_at'], fuel_stock_moves: ['moved_at'], logbook_gaps: ['from_at', 'to_at'],
};

async function selectRows(l: Loaded, scope: ExportScope): Promise<Map<string, Set<Row>>> {
  const chosen = new Map<string, Set<Row>>(SYNC_ENTITIES.map((e) => [e.table, new Set<Row>()]));
  const take = (table: string, filter: (r: Row) => boolean) => {
    for (const r of l.rows.get(table) ?? []) if (filter(r)) chosen.get(table)!.add(r);
  };
  if (scope.kind === 'all') {
    for (const e of SYNC_ENTITIES) take(e.table, () => true);
    return chosen;
  }

  take('settings', () => true);
  take('people', (r) => r.id === ME_ID);
  if (scope.kind === 'period') {
    for (const [table, [from, to]] of Object.entries(PERIOD_COLUMNS)) {
      take(table, (r) => {
        const start = dayOf(r[from] ?? (table === 'order_items' ? r.created_at : null)); // položka datum mít nemusí
        // probíhající pobyt (bez konce) sahá do dneška
        const end = to ? dayOf(r[to]) ?? toIsoDate(new Date()) : start;
        return start !== null && end !== null && start <= scope.to && end >= scope.from;
      });
    }
    take('logbook_months', (r) => String(r.month) >= scope.from.slice(0, 7) && String(r.month) <= scope.to.slice(0, 7));
  } else {
    // Zakázka: i práce a přejezdy, které k ní patří jen automaticky podle
    // místa (v záznamu zakázka uložená není).
    const eff = await effectiveOrders();
    const mine = (r: Row) => r.order_id === scope.orderId;
    take('orders', (r) => r.id === scope.orderId);
    take('day_work_records', (r) => eff.records.get(r.id as number) === scope.orderId);
    take('trips', (r) => eff.trips.get(r.id as number) === scope.orderId);
    for (const table of ['order_expenses', 'order_items', 'invoice_batches', 'invoices']) take(table, mine);
    const days = new Set([...chosen.get('day_work_records')!].map((r) => String(r.date)));
    for (const t of chosen.get('trips')!) days.add(dayOf(t.start_at)!);
    const places = new Set(l.orderPlaces.filter((p) => p.order_id === scope.orderId).map((p) => p.place_id));
    take('visits', (r) => places.has(r.place_id as number) && days.has(dayOf(r.start_at)!));
    take('day_notes', (r) => days.has(String(r.date)));
  }

  // Dotáhnout odkazované záznamy (dokud něco přibývá).
  const defaults = l.rows.get('settings')!.find((r) => r.key === 'default_category_ids');
  for (const id of parseIds(defaults?.value)) {
    const row = l.byId.get('work_categories')!.get(id);
    if (row) chosen.get('work_categories')!.add(row);
  }
  for (let grew = true; grew; ) {
    grew = false;
    const pull = (table: string, id: string | number | null) => {
      const row = typeof id === 'number' ? l.byId.get(table)!.get(id) : undefined;
      if (!row || chosen.get(table)!.has(row)) return;
      chosen.get(table)!.add(row);
      grew = true;
    };
    for (const e of SYNC_ENTITIES) {
      const hard = Object.entries(e.refs ?? {}).filter(([col]) => !e.softRefs?.includes(col));
      for (const r of [...chosen.get(e.table)!]) {
        for (const [col, table] of hard) pull(table, r[col]);
        if (e.table === 'orders') for (const p of l.orderPlaces) if (p.order_id === r.id) pull('places', p.place_id);
      }
    }
  }
  return chosen;
}

// --- záznam bez místních čísel ---

function parseIds(value: string | number | null | undefined): number[] {
  try {
    const ids = JSON.parse(String(value ?? '[]')) as unknown;
    return Array.isArray(ids) ? ids.filter((x): x is number => typeof x === 'number') : [];
  } catch {
    return [];
  }
}

// order_id -1 = ručně "bez zakázky".
export const NO_ORDER = 'bez-zakazky';

// JSON faktury (snímek verze, převzaté zbytky) má uvnitř místní čísla - při
// exportu se mění na uuid, při importu zpátky.
export function mapInvoiceJson(text: unknown, ref: (table: string, id: unknown) => string | number | null): string | null {
  if (typeof text !== 'string') return null;
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return text;
  }
  const tables: Record<string, string> = { orderId: 'orders', clientId: 'clients', invoiceBatchId: 'invoice_batches', invoiceId: 'invoices' };
  const fix = (o: Record<string, unknown>) => {
    for (const [k, table] of Object.entries(tables)) if (k in o) o[k] = ref(table, o[k]);
  };
  if (Array.isArray(v)) v.forEach((x) => fix(x as Record<string, unknown>));
  else if (v && typeof v === 'object') {
    const snapshot = v as Record<string, unknown>;
    if ('id' in snapshot) snapshot.id = ref('invoices', snapshot.id);
    fix(snapshot);
    if (Array.isArray(snapshot.carries)) snapshot.carries.forEach((c) => fix(c as Record<string, unknown>));
  }
  return JSON.stringify(v);
}

class Converter {
  private l: Loaded;
  constructor(l: Loaded) {
    this.l = l;
  }

  // Odkaz na řádek, který už neexistuje, jako prázdný.
  ref(table: string, id: unknown): string | null {
    if (typeof id !== 'number') return null;
    if (table === 'orders' && id === -1) return NO_ORDER;
    const row = this.l.byId.get(table)?.get(id);
    return row ? String(row.uuid) : null;
  }

  key(e: SyncEntity, r: Row): string {
    if (!e.naturalKey) return String(r.uuid);
    return e.naturalKey.map((c) => (e.refs?.[c] ? this.ref(e.refs[c], r[c]) ?? '' : String(r[c]))).join('|');
  }

  invoiceJson(text: string | number | null): string | null {
    return mapInvoiceJson(text, (table, id) => this.ref(table, id));
  }

  record(e: SyncEntity, r: Row, extra: Record<string, TransferValue>, withGeo: boolean): TransferRecord {
    const data: Record<string, TransferValue> = {};
    for (const [col, value] of Object.entries(r)) {
      if (col === 'id' || col === 'uuid' || col === 'updated_at' || e.geo?.includes(col)) continue;
      if (e.added && col in e.added && value === e.added[col]) continue;
      const ref = e.refs?.[col];
      data[col] = ref ? this.ref(ref, value) : value;
    }
    if (e.table === 'settings' && r.key === 'default_category_ids') {
      data.value = JSON.stringify(parseIds(r.value).map((id) => this.ref('work_categories', id)).filter(Boolean));
    }
    if (e.table === 'invoices') data.carry_json = this.invoiceJson(r.carry_json);
    Object.assign(data, extra);
    const record: TransferRecord = { uuid: this.key(e, r), updatedAt: (r.updated_at as string | null) ?? null, hash: contentHash(data), data };
    if (withGeo && e.geo && !(e.table === 'places' && this.l.hiddenPlaces.has(r.id as number))) {
      record.geo = Object.fromEntries(e.geo.map((c) => [c, r[c] as number | null]));
      record.geoHash = contentHash(record.geo);
    }
    return record;
  }
}

// Vnořené části: místa zakázky, položky + verze + upomínky faktury.
async function nested(l: Loaded, c: Converter): Promise<(table: string, r: Row) => Record<string, TransferValue>> {
  const db = await getDb();
  const group = <T extends Row>(rows: T[]) => {
    const m = new Map<number, T[]>();
    for (const r of rows) m.set(r.invoice_id as number, [...(m.get(r.invoice_id as number) ?? []), r]);
    return m;
  };
  const items = group(await db.getAllAsync<Row>('SELECT * FROM invoice_items ORDER BY invoice_id, sort_order, id'));
  // Jestli už je PDF vygenerované, do otisku nepatří (dogeneruje se později).
  const versions = group(await db.getAllAsync<Row>('SELECT invoice_id, uuid, version, kind, created_at, number, issue_date, total_kc, snapshot_json FROM invoice_versions ORDER BY invoice_id, version'));
  const reminders = group(await db.getAllAsync<Row>('SELECT * FROM invoice_reminders ORDER BY invoice_id, sent_at, id'));
  const strip = (r: Row): Record<string, TransferValue> => {
    const { id: _id, invoice_id: _invoice, ...rest } = r;
    return rest;
  };
  return (table, r): Record<string, TransferValue> => {
    const id = r.id as number;
    if (table === 'orders') {
      return { places: l.orderPlaces.filter((p) => p.order_id === id).map((p) => c.ref('places', p.place_id)).filter((u) => u !== null).sort() };
    }
    if (table !== 'invoices') return {};
    return {
      // uuid položky se při každém uložení konceptu mění - pořadí stačí
      items: (items.get(id) ?? []).map((i) => {
        const { uuid: _uuid, ...rest } = strip(i);
        return rest;
      }),
      versions: (versions.get(id) ?? []).map((v) => ({ ...strip(v), snapshot_json: c.invoiceJson(v.snapshot_json) })),
      reminders: (reminders.get(id) ?? []).map(strip),
    };
  };
}

export interface CollectedRecords {
  records: Record<string, TransferRecord[]>;
  chosen: Map<string, Set<Row>>;
}

export async function collectRecords(scope: ExportScope, withGeo: boolean, sideIncomes = false): Promise<CollectedRecords> {
  const l = await load();
  const chosen = await selectRows(l, scope);
  if (!sideIncomes) for (const [table, rows] of chosen) for (const r of rows) if (isSideIncome(table, r.key)) rows.delete(r);
  const c = new Converter(l);
  const extra = await nested(l, c);
  const records: Record<string, TransferRecord[]> = {};
  for (const e of SYNC_ENTITIES) records[e.table] = [...chosen.get(e.table)!].map((r) => c.record(e, r, extra(e.table, r), withGeo));
  if (!sideIncomes) delete records.side_incomes;
  return { records, chosen };
}

// --- fotky ---

// Fotka z mobilu může mít v metadatech místo pořízení (APP1 = EXIF/XMP,
// APP13 = IPTC, COM = komentář). Obraz samotný se nemění.
export function stripJpegMetadata(jpeg: Uint8Array): Uint8Array {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) return jpeg;
  const parts: Uint8Array[] = [jpeg.subarray(0, 2)];
  let pos = 2;
  while (pos + 4 <= jpeg.length && jpeg[pos] === 0xff && jpeg[pos + 1] !== 0xda) {
    const marker = jpeg[pos + 1];
    const end = pos + 2 + jpeg[pos + 2] * 256 + jpeg[pos + 3];
    if (marker !== 0xe1 && marker !== 0xed && marker !== 0xfe) parts.push(jpeg.subarray(pos, end));
    pos = end;
  }
  parts.push(jpeg.subarray(pos));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

// Obyčejný cyklus: Uint8Array.from přes řetězec je u stovek fotek v telefonu
// znatelně pomalejší.
function fromBase64(text: string): Uint8Array {
  const binary = atob(text);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

// --- celý balíček ---

export async function buildPackage(options: ExportOptions): Promise<TransferPackage> {
  const db = await getDb();
  const { issuer } = issuerForPackage(await getIssuer(), options.handOver ?? false, options.scope.kind === 'all');
  const withGeo = !options.noLocations;
  const sideIncomes = options.sideIncomes === true && options.scope.kind === 'all';
  const { records, chosen } = await collectRecords(options.scope, withGeo, sideIncomes);
  // Samé prázdné polohy = odesílatel je nezná (data bez poloh); poslané by
  // na druhé straně smazaly ty skutečné.
  for (const r of Object.values(records).flat()) {
    if (r.geo && Object.values(r.geo).every((v) => v === null)) {
      delete r.geo;
      delete r.geoHash;
    }
  }
  const files: Record<string, Uint8Array> = {};

  for (const p of chosen.get('photos')!) {
    const row = await db.getFirstAsync<{ data: string | Uint8Array }>('SELECT data FROM photos WHERE id = ?', [p.id as number]);
    if (!row) continue;
    const bytes = typeof row.data === 'string' ? fromBase64(row.data) : row.data;
    files[`fotky/${p.uuid}.jpg`] = withGeo ? bytes : stripJpegMetadata(bytes);
  }
  const photos = Object.keys(files).length;
  for (const i of chosen.get('invoices')!) {
    const pdfs = await db.getAllAsync<{ uuid: string; pdf: Uint8Array }>('SELECT uuid, pdf FROM invoice_versions WHERE invoice_id = ? AND pdf IS NOT NULL', [i.id as number]);
    for (const v of pdfs) files[`faktury/${v.uuid}.pdf`] = v.pdf;
  }

  const routes: TransferRoute[] = [];
  if (withGeo) {
    for (const t of chosen.get('trips')!) {
      if (t.is_deleted === 1) continue;
      const points = await db.getAllAsync<{ timestamp: string; latitude: number; longitude: number; accuracy_m: number | null; speed_mps: number | null }>(
        'SELECT timestamp, latitude, longitude, accuracy_m, speed_mps FROM route_points WHERE trip_id = ? ORDER BY timestamp',
        [t.id as number]
      );
      if (points.length > 0) routes.push({ trip: String(t.uuid), points: points.map((p) => [p.timestamp, p.latitude, p.longitude, p.accuracy_m, p.speed_mps]) });
    }
  }

  const allowed = (x: { table: string; uuid: string }) => sideIncomes || !isSideIncome(x.table, x.uuid);
  const deleted = (await db.getAllAsync<TransferTombstone>('SELECT table_name as "table", uuid, deleted_at as deletedAt FROM sync_deleted ORDER BY deleted_at')).filter(allowed);
  const acks = (
    await db.getAllAsync<TransferAck>('SELECT device_id as deviceId, branch_id as branchId, table_name as "table", uuid, hash, geo_hash as geoHash FROM sync_base')
  ).filter(allowed);

  // Záznam změn: u částečného exportu jen k přenášeným záznamům.
  const log = await db.getAllAsync<TransferChange>(
    'SELECT uuid, at, device, table_name as "table", record_uuid as record, day, title, action, changes_json as changes FROM change_log ORDER BY id'
  );
  const sent = new Set(Object.entries(records).flatMap(([table, rows]) => rows.map((r) => `${table}/${r.uuid}`)));
  const changes = options.scope.kind === 'all' ? log : log.filter((c) => sent.has(`${c.table}/${c.record}`));

  const alive = (table: string) => [...chosen.get(table)!].filter((r) => r.is_deleted !== 1).length;
  const me = [...chosen.get('people')!].find((r) => r.id === ME_ID);
  const { profileName } = await getSettings();
  const seq = await nextExportSeq();
  const { deviceId, branchId } = await getSyncState();
  const packageId = (await db.getFirstAsync<{ id: string }>(`SELECT ${UUID_SQL} as id`))!.id;
  const manifest: TransferManifest = {
    format: TRANSFER_FORMAT,
    schema: SCHEMA_VERSION,
    packageId,
    seq,
    deviceId,
    branchId,
    issuingDeviceId: issuer.who === 'sender' ? deviceId : '',
    issuer,
    seen: await seenPackages(),
    ...(sideIncomes ? { sideIncomes: { seen: await seenPackages('prijmy') } } : {}),
    person: { uuid: String(me?.uuid ?? ''), name: profileName.trim() || String(me?.name ?? 'Já') },
    createdAt: new Date().toISOString(),
    scope: scopeForManifest(options.scope, chosen),
    noLocations: options.noLocations,
    omitted: options.noLocations ? Object.fromEntries(SYNC_ENTITIES.filter((e) => e.geo).map((e) => [e.table, e.geo as string[]])) : {},
    counts: Object.fromEntries(Object.entries(records).map(([t, r]) => [t, r.length])),
    files: { photos, invoicePdfs: Object.keys(files).length - photos, routes: routes.length },
    summary: {
      days: new Set([...chosen.get('day_work_records')!].map((r) => r.date)).size,
      orders: alive('orders'),
      invoices: alive('invoices'),
      clients: alive('clients'),
    },
  };
  return { manifest, records, deleted, acks, routes, changes, files };
}

// Po zapsání souboru s předáním: tohle zařízení přestává vystavovat.
export async function confirmHandOver(p: TransferPackage): Promise<void> {
  const { issuer } = p.manifest;
  if (issuer?.who === 'receiver') await saveIssuer({ role: 'offered', term: issuer.term } satisfies IssuerState);
}

function scopeForManifest(scope: ExportScope, chosen: Map<string, Set<Row>>): TransferScope {
  if (scope.kind !== 'order') return scope;
  const order = [...chosen.get('orders')!].find((r) => r.id === scope.orderId);
  if (!order) throw new Error('Zakázka už neexistuje.');
  return { kind: 'order', orderUuid: String(order.uuid), orderName: String(order.name) };
}

// Pro lib/transferMerge.ts - jen tabulky, které tahle verze zná.
export const isKnownTable = (table: string) => entityOf.has(table);
