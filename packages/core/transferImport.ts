// Zápis balíčku (.dprenos) do databáze. Co se má stát, rozhoduje
// transferMerge.ts; tady se to provede. Stejně v telefonu i na počítači.
//
// NETRIVIÁLNÍ ROZHODNUTÍ
// - Všechno v jedné transakci: projde celé, nebo nic.
// - Triggery jsou při zápisu vypnuté (triggers_off), jinak by se přepsal čas
//   změny a mazání by založilo nové stopy.
// - Místní čísla nových řádků se přidělí předem. Záznamy na sebe odkazují do
//   kruhu (přejezd <-> položka práce), pořadím vkládání by to nešlo.
// - Zálohu dělá volající před voláním a předá jen její cestu.

import { getDb, getSyncState } from './db';
import type { BindValue, Database } from './database';
import { getIssuer, issuerAfterImport, saveIssuer } from './issuer';
import { savePeerState } from './syncPeers';
import { SYNC_ENTITIES, SYNCED_SETTINGS, type SyncEntity } from './syncSchema';
import { mapInvoiceJson, NO_ORDER } from './transferData';
import { compareWithPackage, DELETED, itemKey, summarize, type ImportItem, type ImportPlan } from './transferMerge';
import { transferError, type TransferChange, type TransferPackage, type TransferRecord, type TransferValue } from './transferFormat';
import { ME_ID } from './types';

export type ConflictChoice = 'mine' | 'theirs';

// --- čí data to jsou ---

// Databáze, do které ještě nikdo nic nezapsal (jen předvyplněné stroje).
export async function isPristine(): Promise<boolean> {
  const db = await getDb();
  for (const t of ['day_work_records', 'visits', 'trips', 'places', 'orders', 'clients', 'invoices', 'day_notes', 'side_incomes', 'sync_imports']) {
    if (await db.getFirstAsync(`SELECT 1 as x FROM ${t} LIMIT 1`)) return false;
  }
  return true;
}

// Nový profil převezme totožnost osoby z balíčku. Předvyplněné stroje a
// šablony pryč - přijdou z telefonu a byly by dvakrát.
export async function adoptPerson(personUuid: string): Promise<void> {
  if (!(await isPristine())) throw new Error('Profil už obsahuje data.');
  await (await getDb()).withExclusiveTransactionAsync(async (txn) => {
    await txn.runAsync("INSERT OR REPLACE INTO sync_state (key, value) VALUES ('triggers_off', '1')");
    await txn.execAsync('DELETE FROM work_categories; DELETE FROM machine_templates; DELETE FROM sync_deleted; DELETE FROM change_log;');
    await txn.runAsync(`DELETE FROM settings WHERE key IN (${SYNCED_SETTINGS.map(() => '?').join(', ')})`, SYNCED_SETTINGS);
    await txn.runAsync('UPDATE people SET uuid = ? WHERE id = ?', [personUuid, ME_ID]);
    await txn.runAsync("DELETE FROM sync_state WHERE key = 'triggers_off'");
  });
}

export async function personUuid(): Promise<string | null> {
  return (await (await getDb()).getFirstAsync<{ uuid: string }>('SELECT uuid FROM people WHERE id = ?', [ME_ID]))?.uuid ?? null;
}

// --- zápis ---

const ROWS_PER_INSERT = 100;

async function insertMany(db: Database, into: string, columns: string[], rows: BindValue[][]): Promise<void> {
  for (let i = 0; i < rows.length; i += ROWS_PER_INSERT) {
    const part = rows.slice(i, i + ROWS_PER_INSERT);
    const one = `(${columns.map(() => '?').join(', ')})`;
    await db.runAsync(`INSERT OR REPLACE INTO ${into} (${columns.join(', ')}) VALUES ${part.map(() => one).join(', ')}`, part.flat());
  }
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

const scalar = (v: TransferValue | undefined): string | number | null => {
  if (v === undefined || v === null) return null;
  if (typeof v === 'object') throw transferError('corrupt');
  return v;
};

class Writer {
  private columns = new Map<string, Set<string>>();
  private ids = new Map<string, Map<string, number>>(); // tabulka -> uuid -> místní číslo
  private fresh = new Set<string>(); // řádky, které v databázi ještě nejsou
  private txn: Database;
  private p: TransferPackage;

  constructor(txn: Database, p: TransferPackage) {
    this.txn = txn;
    this.p = p;
  }

  async prepare(write: ImportItem[]): Promise<void> {
    for (const t of [...SYNC_ENTITIES.map((e) => e.table), 'invoice_items', 'invoice_versions', 'invoice_reminders']) {
      this.columns.set(t, new Set((await this.txn.getAllAsync<{ name: string }>(`PRAGMA table_info(${t})`)).map((c) => c.name)));
    }
    for (const e of SYNC_ENTITIES) {
      if (e.naturalKey) continue;
      const rows = await this.txn.getAllAsync<{ id: number; uuid: string }>(`SELECT id, uuid FROM ${e.table}`);
      const ids = new Map(rows.map((r) => [r.uuid, r.id]));
      // Číslo smazaného řádku se nikdy nepoužije znovu (staré odkazy).
      const used = await this.txn.getFirstAsync<{ seq: number }>('SELECT seq FROM sqlite_sequence WHERE name = ?', [e.table]);
      let next = Math.max(used?.seq ?? 0, rows.reduce((m, r) => Math.max(m, r.id), 0)) + 1;
      for (const i of write) {
        if (i.table !== e.table || ids.has(i.uuid)) continue;
        ids.set(i.uuid, next++);
        this.fresh.add(itemKey(e.table, i.uuid));
      }
      this.ids.set(e.table, ids);
    }
  }

  private ref = (table: string, uuid: unknown): number | null => {
    if (typeof uuid !== 'string') return null;
    if (table === 'orders' && uuid === NO_ORDER) return -1;
    return this.ids.get(table)?.get(uuid) ?? null;
  };

  // Jen sloupce, které tabulka opravdu má - názvy v balíčku jsou cizí text.
  private values(table: string, data: Record<string, TransferValue>, skip: string[] = []): [string, BindValue][] {
    const known = this.columns.get(table)!;
    return Object.entries(data)
      .filter(([c]) => known.has(c) && c !== 'id' && !skip.includes(c))
      .map(([c, v]) => [c, scalar(v)]);
  }

  async write(e: SyncEntity, r: TransferRecord): Promise<void> {
    const isNew = this.fresh.has(itemKey(e.table, r.uuid));
    const cols = new Map<string, BindValue>(this.values(e.table, r.data, ['uuid', 'updated_at']));
    for (const [c, table] of Object.entries(e.refs ?? {})) if (cols.has(c)) cols.set(c, this.ref(table, r.data[c]));
    for (const [c, value] of Object.entries(e.added ?? {})) if (!cols.has(c)) cols.set(c, value);
    cols.set('updated_at', r.updatedAt);
    if (r.geo) for (const c of e.geo ?? []) cols.set(c, r.geo[c] ?? null);

    if (e.table === 'settings') {
      if (!SYNCED_SETTINGS.includes(String(r.data.key))) return;
      if (r.data.key === 'default_category_ids') {
        const ids = (JSON.parse(String(r.data.value)) as string[]).map((u) => this.ref('work_categories', u)).filter((x) => x !== null);
        cols.set('value', JSON.stringify(ids));
      }
    }
    if (e.naturalKey) {
      await insertMany(this.txn, e.table, [...cols.keys()], [[...cols.values()]]);
      return;
    }

    if (e.table === 'places') {
      if (r.geo) cols.set('coords_hidden', 0);
      else if (isNew) for (const [c, v] of [['latitude', 0], ['longitude', 0], ['coords_hidden', 1]] as const) cols.set(c, v);
    }
    if (e.table === 'invoices') cols.set('carry_json', mapInvoiceJson(r.data.carry_json, this.ref));
    if (e.table === 'photos') {
      const image = this.p.files[`fotky/${r.uuid}.jpg`];
      // Obrázek se nikdy nemění; ten z balíčku může být bez údajů o místě.
      if (isNew && !image) throw transferError('corrupt');
      if (isNew) cols.set('data', toBase64(image));
    }

    const id = this.ids.get(e.table)!.get(r.uuid) as number;
    const names = [...cols.keys()];
    if (isNew) {
      await this.txn.runAsync(`INSERT INTO ${e.table} (id, uuid, ${names.join(', ')}) VALUES (?, ?, ${names.map(() => '?').join(', ')})`, [id, r.uuid, ...cols.values()]);
    } else {
      await this.txn.runAsync(`UPDATE ${e.table} SET ${names.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...cols.values(), id]);
    }
    if (e.table === 'orders') {
      await this.txn.runAsync('DELETE FROM order_places WHERE order_id = ?', [id]);
      const places = ((r.data.places ?? []) as string[]).map((u) => this.ref('places', u)).filter((x) => x !== null);
      await insertMany(this.txn, 'order_places', ['order_id', 'place_id'], places.map((place) => [id, place]));
    }
    if (e.table === 'invoices') await this.writeInvoiceParts(id, r);
  }

  private async writeInvoiceParts(id: number, r: TransferRecord): Promise<void> {
    const rows = (name: string) => (r.data[name] ?? []) as Record<string, TransferValue>[];
    const insert = async (table: string, row: Record<string, TransferValue>, extra: [string, BindValue][] = []) => {
      const cols = new Map<string, BindValue>([...this.values(table, row, ['invoice_id']), ['invoice_id', id], ...extra]);
      await this.txn.runAsync(`INSERT INTO ${table} (${[...cols.keys()].join(', ')}) VALUES (${[...cols].map(() => '?').join(', ')})`, [...cols.values()]);
    };
    await this.txn.runAsync('DELETE FROM invoice_items WHERE invoice_id = ?', [id]);
    for (const i of rows('items')) await insert('invoice_items', i);
    await this.txn.runAsync('DELETE FROM invoice_reminders WHERE invoice_id = ?', [id]);
    for (const m of rows('reminders')) await insert('invoice_reminders', m);
    // PDF, které balíček nemá, zůstane to dosavadní.
    const pdfs = new Map(
      (await this.txn.getAllAsync<{ uuid: string; pdf: Uint8Array | null }>('SELECT uuid, pdf FROM invoice_versions WHERE invoice_id = ?', [id])).map((v) => [v.uuid, v.pdf])
    );
    await this.txn.runAsync('DELETE FROM invoice_versions WHERE invoice_id = ?', [id]);
    for (const v of rows('versions')) {
      await insert('invoice_versions', v, [
        ['snapshot_json', mapInvoiceJson(v.snapshot_json, this.ref)],
        ['pdf', this.p.files[`faktury/${String(v.uuid)}.pdf`] ?? pdfs.get(String(v.uuid)) ?? null],
      ]);
    }
  }

  async remove(e: SyncEntity, uuid: string): Promise<void> {
    if (e.naturalKey) {
      const parts = uuid.split('|');
      await this.txn.runAsync(
        `DELETE FROM ${e.table} WHERE ${e.naturalKey.map((c) => `${c} = ?`).join(' AND ')}`,
        e.naturalKey.map((c, i) => (e.refs?.[c] ? this.ref(e.refs[c], parts[i]) : parts[i] ?? null))
      );
      return;
    }
    const id = this.ids.get(e.table)!.get(uuid);
    if (id === undefined) return;
    const parts: Record<string, string[]> = { orders: ['order_places.order_id'], trips: ['route_points.trip_id'], invoices: ['invoice_items.invoice_id', 'invoice_versions.invoice_id', 'invoice_reminders.invoice_id'] };
    for (const part of parts[e.table] ?? []) {
      const [table, column] = part.split('.');
      await this.txn.runAsync(`DELETE FROM ${table} WHERE ${column} = ?`, [id]);
    }
    await this.txn.runAsync(`DELETE FROM ${e.table} WHERE id = ?`, [id]);
  }

  // Trasa se mění jen u přejezdů, kde platí verze z balíčku.
  async writeRoutes(skip: Set<string>): Promise<void> {
    for (const route of this.p.routes) {
      const id = this.ids.get('trips')?.get(route.trip);
      if (id === undefined || skip.has(route.trip)) continue;
      const have = await this.txn.getFirstAsync<{ c: number }>('SELECT COUNT(*) as c FROM route_points WHERE trip_id = ?', [id]);
      if (have?.c === route.points.length) continue;
      await this.txn.runAsync('DELETE FROM route_points WHERE trip_id = ?', [id]);
      await insertMany(this.txn, 'route_points', ['trip_id', 'timestamp', 'latitude', 'longitude', 'accuracy_m', 'speed_mps'], route.points.map((x) => [id, ...x]));
    }
  }
}

// Záznam změn se jen doplňuje: co už tu je, zůstává.
async function writeChanges(txn: Database, changes: TransferChange[]): Promise<void> {
  for (let i = 0; i < changes.length; i += ROWS_PER_INSERT) {
    const part = changes.slice(i, i + ROWS_PER_INSERT);
    await txn.runAsync(
      `INSERT OR IGNORE INTO change_log (uuid, at, device, table_name, record_uuid, day, title, action, changes_json)
       VALUES ${part.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ')}`,
      part.flatMap((c) => [c.uuid, c.at, c.device, c.table, c.record, c.day, c.title, c.action, c.changes])
    );
  }
}

// Konflikt bez volby = chyba, nic se nerozhoduje potichu.
export async function applyImport(p: TransferPackage, choices: Record<string, ConflictChoice>, backupPath: string | null): Promise<ImportPlan> {
  if ((await personUuid()) !== p.manifest.person.uuid) throw new Error('Balíček patří jiné osobě.');
  const comparison = await compareWithPackage(p);
  const plan = summarize(comparison);
  if (plan.older) return plan;

  const write: ImportItem[] = [];
  const remove: ImportItem[] = [];
  const keepMine = new Set<string>(); // přejezdy, kde platí moje verze
  for (const i of comparison.items) {
    let take = i.action === 'add' || i.action === 'take' || i.action === 'delete';
    if (i.action === 'conflict') {
      const choice = choices[itemKey(i.table, i.uuid)];
      if (!choice) throw new Error('U některého rozdílu není vybraná verze.');
      take = choice === 'theirs';
    }
    if (take) (i.incoming ? write : remove).push(i);
    else if (i.table === 'trips' && i.action !== 'same') keepMine.add(i.uuid);
  }

  const entity = new Map(SYNC_ENTITIES.map((e) => [e.table, e]));
  const { deviceId, branchId, packageId, seq, person } = p.manifest;
  const deletedAt = new Map(p.deleted.map((d) => [itemKey(d.table, d.uuid), d.deletedAt]));
  const now = new Date().toISOString();
  const full = p.manifest.scope.kind === 'all';
  const me = await getSyncState();
  const seen = p.manifest.seen?.find((s) => s.deviceId === me.deviceId && s.branchId === me.branchId)?.any ?? 0;
  const incomesSeen = p.manifest.sideIncomes?.seen.find((s) => s.deviceId === me.deviceId && s.branchId === me.branchId)?.any ?? 0;
  const issuerNow = await getIssuer();
  const issuer = issuerAfterImport(issuerNow, p.manifest.issuer ?? { who: 'sender', term: 0 }, full);
  await (await getDb()).withExclusiveTransactionAsync(async (txn) => {
    await txn.runAsync("INSERT OR REPLACE INTO sync_state (key, value) VALUES ('triggers_off', '1')");
    const w = new Writer(txn, p);
    await w.prepare(write);
    for (const i of write) {
      await w.write(entity.get(i.table)!, i.incoming!);
      await txn.runAsync('DELETE FROM sync_deleted WHERE table_name = ? AND uuid = ?', [i.table, i.uuid]);
    }
    for (const i of remove) {
      await w.remove(entity.get(i.table)!, i.uuid);
      await txn.runAsync('INSERT OR REPLACE INTO sync_deleted (table_name, uuid, deleted_at) VALUES (?, ?, ?)', [i.table, i.uuid, deletedAt.get(itemKey(i.table, i.uuid)) ?? now]);
    }
    await w.writeRoutes(keepMine);
    await writeChanges(txn, p.changes);

    // Základ = co poslala druhá strana, i když u rozdílu platí moje verze
    // (příště je to moje úprava, ne nový rozdíl). Smazané, co jsem nikdy
    // neměl, se nepamatuje.
    const based = comparison.items.filter((i) => i.version.hash !== DELETED || i.action !== 'same' || i.local !== null);
    await insertMany(txn, 'sync_base', ['device_id', 'branch_id', 'table_name', 'uuid', 'hash', 'geo_hash'], based.map((i) => [deviceId, branchId, i.table, i.uuid, i.version.hash, i.version.geo]));
    await insertMany(txn, 'sync_peers', ['device_id', 'branch_id', 'last_seq', 'last_package_id', 'person_name', 'last_imported_at'], [[deviceId, branchId, seq, packageId, person.name, now]]);
    await savePeerState(txn, { deviceId, branchId, seq, full, myBranch: me.branchId, exportSeq: me.exportSeq, seen });
    if (p.manifest.sideIncomes) await savePeerState(txn, { deviceId, branchId, seq, full, myBranch: me.branchId, exportSeq: me.exportSeq, seen: incomesSeen }, 'prijmy');
    if (issuer !== issuerNow) await saveIssuer(issuer, txn);
    await txn.runAsync('INSERT INTO sync_imports (package_id, device_id, branch_id, seq, imported_at, backup_path, summary_json) VALUES (?, ?, ?, ?, ?, ?, ?)', [
      packageId, deviceId, branchId, seq, now, backupPath, JSON.stringify(plan.counts),
    ]);
    await txn.runAsync("DELETE FROM sync_state WHERE key = 'triggers_off'");
  });
  return plan;
}

export interface ImportLog {
  importedAt: string;
  backupPath: string | null;
  counts: Partial<ImportPlan['counts']>;
}

export async function lastImport(): Promise<ImportLog | null> {
  const r = await (await getDb()).getFirstAsync<{ imported_at: string; backup_path: string | null; summary_json: string }>(
    'SELECT imported_at, backup_path, summary_json FROM sync_imports ORDER BY id DESC LIMIT 1'
  );
  return r && { importedAt: r.imported_at, backupPath: r.backup_path, counts: JSON.parse(r.summary_json) as ImportLog['counts'] };
}
