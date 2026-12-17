// Porovnání balíčku s databází - co by import udělal. Nic nezapisuje, zápis
// je v transferImport.ts.
//
// Rozhoduje otisk obsahu, ne čas (hodiny telefonu a počítače se liší).
// "Základ" = otisk verze z posledního úspěšného přenosu s daným zařízením:
//   moje = balíček            nic
//   moje = základ             vzít z balíčku (i smazání)
//   balíček = základ          nechat moje
//   jinak                     konflikt, rozhodne člověk
// Základ znám ze dvou stran: co jsem naposledy dostal já (sync_base) a co
// druhá strana potvrdila, že dostala ode mě (acks v balíčku). Platí novější;
// když to nejde poznat, musí oba vést ke stejnému výsledku, jinak konflikt.
// Bez základu (první přenos): stejný obsah nic, jiný konflikt. Co v balíčku
// chybí, se nemaže - maže jen výslovný tombstone.
//
// Odkaz na záznam, který není u mě ani v balíčku (částečný export, měkký
// odkaz), se bere jako prázdný ještě PŘED porovnáním. Jinak by se uložený
// záznam lišil od balíčku a příště by vypadal jako moje úprava. Až odkazovaný
// záznam přijde, otisk se změní a odkaz se doplní.

import { getDb, getSyncState } from './db';
import { isSideIncome, SYNC_ENTITIES, type SyncEntity } from './syncSchema';
import { getPeerState } from './syncPeers';
import { collectRecords, mapInvoiceJson, NO_ORDER } from './transferData';
import { contentHash, transferError, type TransferPackage, type TransferRecord, type TransferValue } from './transferFormat';

export const DELETED = 'smazano';

// Otisk záznamu; `geo` null = polohy nejsou známé (přenos bez poloh) a
// porovnávat se nemají.
export interface Version {
  hash: string;
  geo: string | null;
}

export type MergeAction = 'same' | 'add' | 'take' | 'delete' | 'keep' | 'conflict';

const equal = (a: Version, b: Version) => a.hash === b.hash && (a.geo === null || b.geo === null || a.geo === b.geo);

export function decide(local: Version | null, base: Version | null, incoming: Version | null): MergeAction {
  if (!incoming) return 'keep';
  const gone = incoming.hash === DELETED;
  // Nikdy jsem ho neměl. (Byl-li už přenesený a teď chybí, je to smazání.)
  if (!local && !base) return gone ? 'same' : 'add';
  const mine = local ?? { hash: DELETED, geo: null };
  if (equal(mine, incoming)) return 'same';
  if (!base) return 'conflict';
  if (equal(mine, base)) return gone ? 'delete' : 'take';
  if (equal(incoming, base)) return 'keep';
  return 'conflict';
}

// Novější ze dvou známých základů. null = nejde poznat.
export function newerBase(seen: { any: number; full: number } | null, peer: { exportSeq: number; seenAtFull: number } | null): 'ack' | 'base' | null {
  if (!seen || !peer) return null;
  if (seen.full > peer.exportSeq) return 'ack'; // načetli můj balíček, který vznikl až po mém posledním načtení
  if (seen.any === peer.seenAtFull) return 'base'; // od mého posledního načtení ode mě nic nedostali
  return null;
}

export interface ImportItem {
  table: string;
  uuid: string;
  action: MergeAction;
  incoming: TransferRecord | null; // null = v balíčku smazaný
  local: TransferRecord | null; // null = u mě není
  version: Version; // co se po importu stane základem
}

export interface Comparison {
  older: boolean; // už byl načtený novější balíček z téhož zařízení - nic se nezmění
  items: ImportItem[];
  duplicateNumbers: string[]; // čísla, která má moje vystavená faktura i jiná z balíčku
}

export const itemKey = (table: string, uuid: string) => `${table}/${uuid}`;

// Nevyřešitelné odkazy jako prázdné (viz nahoře).
function dropUnknownRefs(e: SyncEntity, r: TransferRecord, known: Set<string>): TransferRecord {
  const ref = (table: string, id: unknown) =>
    typeof id === 'string' && ((table === 'orders' && id === NO_ORDER) || known.has(itemKey(table, id))) ? id : null;
  const data = { ...r.data };
  for (const [col, table] of Object.entries(e.refs ?? {})) if (col in data) data[col] = ref(table, data[col]);
  if (e.table === 'orders') data.places = ((data.places ?? []) as string[]).filter((p) => ref('places', p));
  if (e.table === 'settings' && data.key === 'default_category_ids') {
    data.value = JSON.stringify((JSON.parse(String(data.value)) as string[]).filter((c) => ref('work_categories', c)));
  }
  if (e.table === 'invoices') {
    data.carry_json = mapInvoiceJson(data.carry_json, ref);
    data.versions = ((data.versions ?? []) as Record<string, TransferValue>[]).map((v) => ({ ...v, snapshot_json: mapInvoiceJson(v.snapshot_json, ref) }));
  }
  return { ...r, data, hash: contentHash(data) };
}

export async function compareWithPackage(p: TransferPackage): Promise<Comparison> {
  const db = await getDb();
  const from = [p.manifest.deviceId, p.manifest.branchId];
  const me = await getSyncState();
  if (me.deviceId === p.manifest.deviceId) throw transferError('own');
  const peer = await db.getFirstAsync<{ last_seq: number }>('SELECT last_seq FROM sync_peers WHERE device_id = ? AND branch_id = ?', from);
  if (peer && p.manifest.seq < peer.last_seq) return { older: true, items: [], duplicateNumbers: [] };

  const local = new Map<string, TransferRecord>();
  const known = new Set<string>();
  for (const [table, rows] of Object.entries((await collectRecords({ kind: 'all' }, true, true)).records)) {
    for (const r of rows) {
      local.set(itemKey(table, r.uuid), r);
      known.add(itemKey(table, r.uuid));
    }
  }
  for (const [table, rows] of Object.entries(p.records)) for (const r of rows) known.add(itemKey(table, r.uuid));
  const mine = new Map<string, Version>([...local].map(([k, r]) => [k, { hash: r.hash, geo: r.geoHash ?? null }]));
  // Místo bez souřadnic se od balíčku se souřadnicemi liší (mají se doplnit).
  for (const h of await db.getAllAsync<{ uuid: string }>('SELECT uuid FROM places WHERE coords_hidden = 1')) {
    const v = mine.get(itemKey('places', h.uuid));
    if (v) v.geo = 'skryto';
  }
  for (const d of await db.getAllAsync<{ t: string; uuid: string }>('SELECT table_name as t, uuid FROM sync_deleted')) {
    if (!mine.has(itemKey(d.t, d.uuid))) mine.set(itemKey(d.t, d.uuid), { hash: DELETED, geo: null });
  }
  const base = new Map(
    (await db.getAllAsync<{ t: string; uuid: string; hash: string; geo_hash: string | null }>('SELECT table_name as t, uuid, hash, geo_hash FROM sync_base WHERE device_id = ? AND branch_id = ?', from)).map(
      (b): [string, Version] => [itemKey(b.t, b.uuid), { hash: b.hash, geo: b.geo_hash }]
    )
  );

  const isMe = (x: { deviceId: string; branchId: string }) => x.deviceId === me.deviceId && x.branchId === me.branchId;
  const acks = new Map(p.acks.filter(isMe).map((a): [string, Version] => [itemKey(a.table, a.uuid), { hash: a.hash, geo: a.geoHash }]));
  const common = newerBase(p.manifest.seen?.find(isMe) ?? null, await getPeerState(p.manifest.deviceId, p.manifest.branchId, me.branchId));
  const incomes = newerBase(p.manifest.sideIncomes?.seen.find(isMe) ?? null, await getPeerState(p.manifest.deviceId, p.manifest.branchId, me.branchId, 'prijmy'));

  const items: ImportItem[] = [];  const add = (table: string, uuid: string, incoming: TransferRecord | null) => {
    const k = itemKey(table, uuid);
    const newer = isSideIncome(table, uuid) ? incomes : common;
    const bases = [base.get(k) ?? null, acks.get(k) ?? null];
    const [old, ack] = newer === 'ack' && bases[1] ? [bases[1], bases[1]] : newer === 'base' && bases[0] ? [bases[0], bases[0]] : [bases[0] ?? bases[1], bases[1] ?? bases[0]];
    const version: Version = incoming ? { hash: incoming.hash, geo: incoming.geoHash ?? null } : { hash: DELETED, geo: null };
    const one = decide(mine.get(k) ?? null, old, version);
    const action = one === decide(mine.get(k) ?? null, ack, version) ? one : 'conflict';
    // Přenos bez poloh: dřív známý otisk poloh platí dál.
    items.push({ table, uuid, action, incoming, local: local.get(k) ?? null, version: { hash: version.hash, geo: version.geo ?? (incoming ? base.get(k)?.geo ?? null : null) } });
  };
  const present = new Set<string>();
  for (const e of SYNC_ENTITIES) {
    for (const r of p.records[e.table] ?? []) {
      present.add(itemKey(e.table, r.uuid));
      add(e.table, r.uuid, dropUnknownRefs(e, r, known));
    }
  }
  const tables = new Set(SYNC_ENTITIES.map((e) => e.table));
  for (const d of p.deleted) if (tables.has(d.table) && !present.has(itemKey(d.table, d.uuid))) add(d.table, d.uuid, null);
  const issuedNumber = (r: TransferRecord) => (r.data.status !== 'draft' && r.data.is_deleted !== 1 ? String(r.data.number) : null);
  const numbers = new Map<string, string>();
  for (const [k, r] of local) {
    const n = k.startsWith('invoices/') ? issuedNumber(r) : null;
    if (n) numbers.set(n, r.uuid);
  }
  const duplicateNumbers = (p.records.invoices ?? []).filter((r) => {
    const n = issuedNumber(r);
    return n !== null && numbers.has(n) && numbers.get(n) !== r.uuid;
  }).map((r) => String(r.data.number));
  return { older: false, items, duplicateNumbers };
}

export interface ImportPlan {
  older: boolean;
  counts: Record<MergeAction, number>;
  changes: { table: string; uuid: string; action: Exclude<MergeAction, 'same' | 'keep'> }[];
}

export function summarize(c: Comparison): ImportPlan {
  const plan: ImportPlan = { older: c.older, counts: { same: 0, add: 0, take: 0, delete: 0, keep: 0, conflict: 0 }, changes: [] };
  for (const { table, uuid, action } of c.items) {
    plan.counts[action]++;
    if (action !== 'same' && action !== 'keep') plan.changes.push({ table, uuid, action });
  }
  return plan;
}

export const planImport = async (p: TransferPackage): Promise<ImportPlan> => summarize(await compareWithPackage(p));
