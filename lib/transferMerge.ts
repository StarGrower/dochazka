// Porovnání balíčku s databází - co by import udělal. PŘÍPRAVA: nic
// nezapisuje a v appce zatím není zapojené (zapne se s etapou C).
//
// Rozhoduje otisk obsahu, ne čas (hodiny telefonu a počítače se liší).
// "Základ" = otisk verze z posledního úspěšného přenosu s daným zařízením:
//   moje = balíček            nic
//   moje = základ             vzít z balíčku (i smazání)
//   balíček = základ          nechat moje
//   jinak                     konflikt, rozhodne člověk
// Bez základu (první přenos): stejný obsah nic, jiný konflikt. Co v balíčku
// chybí, se nemaže - maže jen výslovný tombstone.

import { getDb } from './db';
import { collectRecords, isKnownTable } from './transferData';
import type { TransferPackage } from './transferFormat';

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

export interface ImportPlan {
  older: boolean; // už byl načtený novější balíček z téhož zařízení - nic se nezmění
  counts: Record<MergeAction, number>;
  changes: { table: string; uuid: string; action: Exclude<MergeAction, 'same' | 'keep'> }[];
}

export async function planImport(p: TransferPackage): Promise<ImportPlan> {
  const db = await getDb();
  const from = [p.manifest.deviceId, p.manifest.branchId];
  const peer = await db.getFirstAsync<{ last_seq: number }>('SELECT last_seq FROM sync_peers WHERE device_id = ? AND branch_id = ?', from);
  const plan: ImportPlan = { older: !!peer && p.manifest.seq < peer.last_seq, counts: { same: 0, add: 0, take: 0, delete: 0, keep: 0, conflict: 0 }, changes: [] };
  if (plan.older) return plan;

  const id = (table: string, uuid: string) => `${table}/${uuid}`;
  const local = new Map<string, Version>();
  for (const [table, rows] of Object.entries((await collectRecords({ kind: 'all' }, true)).records)) {
    for (const r of rows) local.set(id(table, r.uuid), { hash: r.hash, geo: r.geoHash ?? null });
  }
  for (const d of await db.getAllAsync<{ t: string; uuid: string }>('SELECT table_name as t, uuid FROM sync_deleted')) {
    if (!local.has(id(d.t, d.uuid))) local.set(id(d.t, d.uuid), { hash: DELETED, geo: null });
  }
  const base = new Map(
    (await db.getAllAsync<{ t: string; uuid: string; hash: string; geo_hash: string | null }>('SELECT table_name as t, uuid, hash, geo_hash FROM sync_base WHERE device_id = ? AND branch_id = ?', from)).map(
      (b): [string, Version] => [id(b.t, b.uuid), { hash: b.hash, geo: b.geo_hash }]
    )
  );

  const check = (table: string, uuid: string, incoming: Version) => {
    if (!isKnownTable(table)) return;
    const action = decide(local.get(id(table, uuid)) ?? null, base.get(id(table, uuid)) ?? null, incoming);
    plan.counts[action]++;
    if (action !== 'same' && action !== 'keep') plan.changes.push({ table, uuid, action });
  };
  const present = new Set<string>();
  for (const [table, rows] of Object.entries(p.records)) {
    for (const r of rows) {
      present.add(id(table, r.uuid));
      check(table, r.uuid, { hash: r.hash, geo: r.geoHash ?? null });
    }
  }
  for (const d of p.deleted) if (!present.has(id(d.table, d.uuid))) check(d.table, d.uuid, { hash: DELETED, geo: null });
  return plan;
}
