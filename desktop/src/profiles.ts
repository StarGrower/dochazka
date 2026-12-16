// Lidé na tomhle počítači. Každý má vlastní databázi (lide\<uuid>), seznam
// a nastavení počítače jsou ve spolecne.db.

import type { Database } from '../../packages/core/database';
import { setDeviceKind } from '../../packages/core/changeLog';
import { closeDatabaseForRestore, initDb } from '../../packages/core/db';
import { openDatabase, removeProfile, selectDatabase } from './platform';

export interface Profile {
  id: string; // uuid osoby z telefonu
  name: string;
}

let shared: Database;
let active: string | null = null;

export async function openShared(): Promise<void> {
  shared = await openDatabase('spolecne');
  await shared.execAsync(`
    CREATE TABLE IF NOT EXISTS osoby (id TEXT PRIMARY KEY NOT NULL, jmeno TEXT NOT NULL, zalozeno TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS nastaveni (klic TEXT PRIMARY KEY NOT NULL, hodnota TEXT NOT NULL);
  `);
}

export const listProfiles = () => shared.getAllAsync<Profile>('SELECT id, jmeno as name FROM osoby ORDER BY zalozeno');

export async function saveProfile(p: Profile): Promise<void> {
  await shared.runAsync('INSERT INTO osoby (id, jmeno, zalozeno) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET jmeno = excluded.jmeno', [p.id, p.name, new Date().toISOString()]);
}

export async function activate(id: string): Promise<void> {
  if (active === id) return;
  await closeActive();
  selectDatabase(id);
  active = id;
  await initDb();
  await setDeviceKind('pocitac');
}

export async function closeActive(): Promise<void> {
  if (active) await closeDatabaseForRestore();
  active = null;
}

export const activeProfile = () => active;

// Jen pro profil bez načtených dat (zrušené nebo vrácené první načtení).
export async function dropProfile(id: string): Promise<void> {
  if (active === id) await closeActive();
  await removeProfile(id);
  await shared.runAsync('DELETE FROM osoby WHERE id = ?', [id]);
}

export const getPreference = async (key: string) => (await shared.getFirstAsync<{ hodnota: string }>('SELECT hodnota FROM nastaveni WHERE klic = ?', [key]))?.hodnota ?? null;
export const setPreference = (key: string, value: string) => shared.runAsync('INSERT OR REPLACE INTO nastaveni (klic, hodnota) VALUES (?, ?)', [key, value]);
