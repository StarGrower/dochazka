// Spojení okna s Rustem (src-tauri/src/lib.rs) a databáze pro společné jádro.

import { invoke as tauriInvoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';

import { setDatabaseDriver, type BindValue, type Database } from '../../packages/core/database';

async function invoke<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  if (import.meta.env.DEV && !isTauri()) {
    // náhled v prohlížeči, viz dev/backend.ts
    const r = await fetch('/__dev', { method: 'POST', body: JSON.stringify({ cmd, args }) });
    if (!r.ok) throw new Error(await r.text());
    return (cmd === 'file_read' || cmd === 'pdf_make' ? r.arrayBuffer() : r.json()) as Promise<T>;
  }
  try {
    return await tauriInvoke<T>(cmd, args);
  } catch (e) {
    throw e instanceof Error ? e : new Error(String(e)); // Rust vrací chybu jako text
  }
}

// --- databáze ---

const toBase64 = (bytes: Uint8Array) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const pack = (v: BindValue) => (v instanceof Uint8Array ? { $b: toBase64(v) } : v);
const unpack = (v: unknown) => (v !== null && typeof v === 'object' ? Uint8Array.from(atob((v as { $b: string }).$b), (c) => c.charCodeAt(0)) : v);

// Na soubor je jedno připojení. Dokud běží transakce, ostatní dotazy čekají,
// jinak by se do ní přimíchaly.
export async function openDatabase(db: string): Promise<Database> {
  const path = await invoke<string>('db_open', { db });
  let free: Promise<void> = Promise.resolve();

  const direct: Database = {
    databasePath: path,
    execAsync: (sql) => invoke('db_exec', { db, sql }),
    runAsync: (sql, params = []) => invoke('db_run', { db, sql, params: params.map(pack) }),
    async getAllAsync<T>(sql: string, params: BindValue[] = []) {
      const rows = await invoke<Record<string, unknown>[]>('db_all', { db, sql, params: params.map(pack) });
      for (const r of rows) for (const k in r) r[k] = unpack(r[k]);
      return rows as T[];
    },
    async getFirstAsync<T>(sql: string, params: BindValue[] = []) {
      return (await direct.getAllAsync<T>(sql, params))[0] ?? null;
    },
    withExclusiveTransactionAsync: () => Promise.reject(new Error('Transakce v transakci.')),
    closeAsync: () => invoke('db_close', { db }),
  };

  const whenFree = async <T>(task: () => Promise<T>): Promise<T> => {
    await free;
    return task();
  };
  return {
    databasePath: path,
    execAsync: (sql) => whenFree(() => direct.execAsync(sql)),
    runAsync: (sql, params) => whenFree(() => direct.runAsync(sql, params)),
    getFirstAsync: (sql, params) => whenFree(() => direct.getFirstAsync(sql, params)),
    getAllAsync: (sql, params) => whenFree(() => direct.getAllAsync(sql, params)),
    closeAsync: () => whenFree(() => direct.closeAsync()),
    async withExclusiveTransactionAsync(task) {
      const before = free;
      let release = () => {};
      free = before.then(() => new Promise<void>((r) => (release = r)));
      await before;
      try {
        await direct.execAsync('BEGIN IMMEDIATE');
        try {
          await task(direct);
          await direct.execAsync('COMMIT');
        } catch (e) {
          await direct.execAsync('ROLLBACK');
          throw e;
        }
      } finally {
        release();
      }
    },
  };
}

// Jádro zná jednu databázi; která osoba to je, určuje profiles.ts.
let person = '';
export const selectDatabase = (id: string) => {
  person = id;
};
setDatabaseDriver({ open: () => openDatabase(person), remove: (): Promise<void> => invoke('profile_remove', { db: person }) });

// --- zálohy, soubory, heslo ---

export const newBackupPath = (db: string, name: string) => invoke<string>('backup_new', { db, name });
export const restoreBackup = (db: string, backup: string) => invoke<void>('db_restore', { db, backup });
export const removeProfile = (db: string) => invoke<void>('profile_remove', { db });
export const pickPackage = () => invoke<string | null>('pick_package');
export const pickSave = (name: string) => invoke<string | null>('pick_save', { name });
export const pickFolder = () => invoke<string | null>('pick_folder');
export const showFile = (path: string) => invoke<void>('file_show', { path });
// Vrací skutečnou cestu: ve vybrané složce se nic nepřepisuje, jméno dostane číslo.
export async function writeFile(path: string, bytes: Uint8Array): Promise<string> {
  if (import.meta.env.DEV && !isTauri()) return invoke('file_write', { path, bytes: toBase64(bytes) });
  return tauriInvoke<string>('file_write', bytes, { headers: { cesta: toBase64(new TextEncoder().encode(path)) } }).catch((e) => {
    throw e instanceof Error ? e : new Error(String(e));
  });
}
// Šířka a výška v bodech, okraje v CSS stránky.
export const makePdf = async (html: string, width: number, height: number) => new Uint8Array(await invoke<ArrayBuffer>('pdf_make', { html, width, height }));
export const openedFiles = () => invoke<string[]>('opened_files');
export const readFile = async (path: string) => new Uint8Array(await invoke<ArrayBuffer>('file_read', { path }));
export const getSecret = () => invoke<string | null>('secret_get');
export const setSecret = (value: string | null) => invoke<void>('secret_set', { value });
export const helloAvailable = () => invoke<boolean>('hello_available');
export const helloVerify = () => invoke<boolean>('hello_verify'); // false = člověk okno zavřel
const on = <T>(event: string, fn: (v: T) => void) => (isTauri() ? listen<T>(event, (e) => fn(e.payload)) : Promise.resolve(() => {}));
export const onFilesOpened = (fn: () => void) => on<null>('files-opened', fn);
export const onFilesDragged = (fn: (over: boolean) => void) => on<boolean>('files-dragged', fn);

// Zavření okna: `allow` vrátí false, když se má nejdřív zeptat.
export function onCloseRequested(allow: () => boolean): () => void {
  if (!isTauri()) return () => {};
  const off = getCurrentWindow().onCloseRequested((e) => {
    if (!allow()) e.preventDefault();
  });
  return () => void off.then((f) => f());
}
export const closeWindow = () => void getCurrentWindow().destroy();
