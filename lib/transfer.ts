// Přenos do počítače v appce: balíček (lib/transferData.ts) -> ZIP ->
// šifrovaný soubor .dprenos (nativní modul, heslo z Klíčenky) -> systémové
// Sdílet. Data telefon opouští jen tímhle souborem a jen když ho uživatel
// sám pošle.
//
// Opačný směr: soubor z počítače -> náhled -> záloha -> sloučení, a vrácení.

import { Directory, File, Paths } from 'expo-file-system';

import DochazkaNative from '../modules/dochazka-native/src/DochazkaNative';
import { replaceDatabaseWith } from './backup';
import { getDatabasePath, getInternalValue, SCHEMA_VERSION, setInternalValue, snapshotDatabaseTo } from './db';
import { safeFileName, todayIso } from './format';
import { cacheFile, shareFiles } from './shareFile';
import { getIssuer } from './issuer';
import { buildPackage, confirmHandOver, type ExportOptions } from './transferData';
import { applyImport, lastImport, personUuid, type ConflictChoice } from './transferImport';
import { compareWithPackage, type ImportPlan } from './transferMerge';
import { buildPreview, type ImportPreview } from './transferPreview';
import { runExclusive } from './visits';
import { packToZip, summaryText, TRANSFER_EXTENSION, unpackZip, type TransferManifest, type TransferPackage } from './transferFormat';

const KEY_LAST_EXPORT = 'transfer.last_export';
const KEY_NO_LOCATIONS = 'transfer.no_locations';
const KEY_ISSUER_ASKED = 'transfer.issuer_asked';

export interface ExportRecord {
  at: string; // ISO
  fileName: string;
  size: number;
  text: string; // "46 dní, 3 zakázky, …"
}

const localPath = (f: File) => decodeURIComponent(f.uri.replace(/^file:\/\//, ''));

export function transferFileName(personName: string, date = todayIso()): string {
  return `Dochazka_${safeFileName(personName) || 'Ja'}_${date}${TRANSFER_EXTENSION}`;
}

export async function exportTransfer(options: ExportOptions): Promise<{ file: File; record: ExportRecord; manifest: TransferManifest }> {
  if (!DochazkaNative.hasTransferPassword()) throw new Error('Nejdřív nastav heslo pro přenos.');
  // Dřívější soubory v dočasné složce už nejsou k ničemu.
  for (const item of Paths.cache.list()) if (item instanceof File && item.name.endsWith(TRANSFER_EXTENSION)) item.delete();

  const pack = await buildPackage(options);
  // Nešifrovaný ZIP je v telefonu jen po dobu šifrování (stejně jako snímek
  // databáze u zálohy).
  const zip = cacheFile(packToZip(pack), `prenos-${pack.manifest.packageId}.zip`);
  const file = new File(Paths.cache, transferFileName(pack.manifest.person.name));
  let size: number;
  try {
    size = await DochazkaNative.encryptTransfer(localPath(zip), localPath(file));
  } finally {
    zip.delete();
  }
  await confirmHandOver(pack);
  const record: ExportRecord = { at: pack.manifest.createdAt, fileName: file.name, size, text: summaryText(pack.manifest) };
  await setInternalValue(KEY_LAST_EXPORT, JSON.stringify(record));
  return { file, record, manifest: pack.manifest };
}

export const shareTransfer = (file: File) => shareFiles([file]);

export async function getLastExport(): Promise<ExportRecord | null> {
  try {
    return JSON.parse((await getInternalValue(KEY_LAST_EXPORT)) ?? 'null') as ExportRecord | null;
  } catch {
    return null;
  }
}

// Výchozí je "bez poloh" - přesné souřadnice odcházejí jen na výslovné přání.
export const getNoLocations = async () => (await getInternalValue(KEY_NO_LOCATIONS)) !== '0';
export const setNoLocations = (value: boolean) => setInternalValue(KEY_NO_LOCATIONS, value ? '1' : '0');

// Kdo má vystavovat faktury, se appka zeptá jednou, při prvním přenosu všeho.
export const wasIssuerAsked = async () => (await getInternalValue(KEY_ISSUER_ASKED)) === '1';
export const markIssuerAsked = () => setInternalValue(KEY_ISSUER_ASKED, '1');

// --- načtení z počítače ---

const BEFORE_IMPORT = /^dochazka-pred-nactenim-.*\.db$/;

const pathOf = (uriOrPath: string) => decodeURIComponent(uriOrPath.replace(/^file:\/\//, ''));

// Výběr v Souborech; null = zrušeno.
export async function pickTransfer(): Promise<string | null> {
  try {
    return await DochazkaNative.pickBackupFileToTemp();
  } catch (err) {
    if (/zruš/i.test(String(err))) return null;
    throw err;
  }
}

// password '' = heslo z Klíčenky.
export async function readTransfer(path: string, password = ''): Promise<TransferPackage> {
  const zip = new File(Paths.cache, `nacteni-${Date.now()}.zip`);
  try {
    await DochazkaNative.decryptTransfer(pathOf(path), localPath(zip), password);
    return unpackZip(await zip.bytes(), SCHEMA_VERSION);
  } finally {
    if (zip.exists) zip.delete();
  }
}

// Kopie vybraného nebo přijatého souboru už není potřeba.
export const forgetTransferFile = (path: string) => DochazkaNative.deleteLocalFile(pathOf(path));

export async function previewTransfer(p: TransferPackage): Promise<ImportPreview> {
  if (p.manifest.person.uuid !== (await personUuid())) {
    throw new Error(`Soubor patří jiné osobě (${p.manifest.person.name}). Do téhle docházky ho načíst nejde.`);
  }
  return buildPreview(await compareWithPackage(p), p, await getIssuer());
}

const databaseFolder = async () => {
  const path = await getDatabasePath();
  return path.slice(0, path.lastIndexOf('/'));
};

// Ve frontě s pobyty, ať událost polohy nezapisuje doprostřed.
export const confirmTransfer = (p: TransferPackage, choices: Record<string, ConflictChoice>): Promise<ImportPlan> =>
  runExclusive(async () => {
    const folder = await databaseFolder();
    const name = `dochazka-pred-nactenim-${Date.now()}.db`;
    await setInternalValue(`backup.${name}`, new Date().toISOString()); // „Smazat všechna data“ ji najde
    await snapshotDatabaseTo(`${folder}/${name}`); // nepovede se záloha = nenačte se nic
    const plan = await applyImport(p, choices, name);
    // Vrátit jde jen poslední načtení, starší kopie jen zabírají místo.
    for (const item of new Directory(`file://${encodeURI(folder)}`).list()) {
      if (item instanceof File && BEFORE_IMPORT.test(item.name) && item.name !== name) item.delete();
    }
    return plan;
  });

// Kopie z doby před posledním načtením. (V databázi je jen název, cesta
// ke složce appky se po aktualizaci mění.)
export async function undoableImport(): Promise<{ importedAt: string; path: string } | null> {
  const last = await lastImport();
  if (!last?.backupPath) return null;
  const path = `${await databaseFolder()}/${last.backupPath}`;
  return new File(`file://${encodeURI(path)}`).exists ? { importedAt: last.importedAt, path } : null;
}

// Po návratu se appka sama znovu načte.
export const undoTransfer = (path: string) => runExclusive(() => replaceDatabaseWith(path));
