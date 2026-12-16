// Načtení z telefonu krok za krokem: soubor -> heslo -> náhled -> záloha ->
// zápis, a vrácení. Rozhodování a zápis dělá společné jádro.

import { getDb, SCHEMA_VERSION, snapshotDatabaseTo } from '../../packages/core/db';
import { getIssuer, issuerAfterRollback, saveIssuer } from '../../packages/core/issuer';
import { NEW_SYNC_BRANCH_SQL } from '../../packages/core/syncSchema';
import { readEnvelope, transferError, TransferError, unpackZip, type Envelope, type TransferPackage } from '../../packages/core/transferFormat';
import { adoptPerson, applyImport, isPristine, lastImport, type ConflictChoice } from '../../packages/core/transferImport';
import { compareWithPackage, type ImportPlan } from '../../packages/core/transferMerge';
import { buildPreview, type ImportPreview } from '../../packages/core/transferPreview';
import { openSealed } from './crypto';
import { getSecret, newBackupPath, readFile, restoreBackup, setSecret } from './platform';
import { activate, activeProfile, closeActive, dropProfile, listProfiles, saveProfile } from './profiles';

export interface OpenedFile {
  name: string;
  envelope: Envelope;
}

export async function openFile(path: string): Promise<OpenedFile> {
  return { name: path.split(/[\\/]/).pop() ?? path, envelope: readEnvelope(await readFile(path)) };
}

// Uložená hesla (každý telefon může mít jiné), poslední použité první.
export async function savedPasswords(): Promise<string[]> {
  try {
    const list = JSON.parse((await getSecret()) ?? '[]') as unknown;
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

const isWrongPassword = (e: unknown) => e instanceof TransferError && e.code === 'password';

// null = žádné uložené heslo nesedí, musí ho napsat člověk.
export async function unlockWithSaved(f: OpenedFile): Promise<TransferPackage | null> {
  for (const password of await savedPasswords()) {
    try {
      return unpackZip(await openSealed(f.envelope, password), SCHEMA_VERSION);
    } catch (e) {
      if (!isWrongPassword(e)) throw e;
    }
  }
  return null;
}

export async function unlock(f: OpenedFile, password: string, remember: boolean): Promise<TransferPackage> {
  const p = unpackZip(await openSealed(f.envelope, password), SCHEMA_VERSION);
  if (remember) await rememberPassword(password);
  return p;
}

export const rememberPassword = async (password: string) => setSecret(JSON.stringify([password, ...(await savedPasswords()).filter((x) => x !== password)].slice(0, 10)));

export const forgetPasswords = () => setSecret(null);

export interface Prepared {
  pkg: TransferPackage;
  preview: ImportPreview;
  isNew: boolean; // osoba na tomhle počítači ještě není
  previous: string | null; // kdo byl zobrazený předtím
}

export async function prepare(pkg: TransferPackage): Promise<Prepared> {
  const { uuid } = pkg.manifest.person;
  if (!/^[0-9a-f]{32}$/.test(uuid)) throw transferError('corrupt');
  const previous = activeProfile();
  const isNew = !(await listProfiles()).some((p) => p.id === uuid);
  await activate(uuid);
  if (await isPristine()) await adoptPerson(uuid);
  return { pkg, preview: buildPreview(await compareWithPackage(pkg), pkg, await getIssuer()), isNew, previous };
}

export async function cancel(p: Prepared): Promise<void> {
  if (p.isNew) await dropProfile(p.pkg.manifest.person.uuid);
  if (p.previous) await activate(p.previous);
}

const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');

export async function confirm(p: Prepared, choices: Record<string, ConflictChoice>): Promise<ImportPlan> {
  const { uuid, name } = p.pkg.manifest.person;
  const backup = await newBackupPath(uuid, `${stamp()}-pred-nactenim`);
  await snapshotDatabaseTo(backup); // nepovede se záloha = nenačte se nic
  const plan = await applyImport(p.pkg, choices, backup);
  await saveProfile({ id: uuid, name });
  return plan;
}

// Vrátí databázi do stavu před posledním načtením.
export async function undoLastImport(): Promise<void> {
  const id = activeProfile();
  const last = await lastImport();
  if (!id || !last?.backupPath) throw new Error('Není co vrátit.');
  const issuer = await getIssuer();
  await closeActive();
  try {
    await restoreBackup(id, last.backupPath);
  } finally {
    await activate(id);
  }
  await (await getDb()).execAsync(NEW_SYNC_BRANCH_SQL); // historie se rozešla
  await saveIssuer(issuerAfterRollback(issuer, await getIssuer()));
  if (!(await lastImport()) && (await isPristine())) {
    await dropProfile(id);
    const [next] = await listProfiles();
    if (next) await activate(next.id);
  }
}
