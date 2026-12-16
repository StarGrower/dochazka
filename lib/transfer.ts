// Přenos do počítače v appce: balíček (lib/transferData.ts) -> ZIP ->
// šifrovaný soubor .dprenos (nativní modul, heslo z Klíčenky) -> systémové
// Sdílet. Data telefon opouští jen tímhle souborem a jen když ho uživatel
// sám pošle.
//
// Opačný směr (readTransfer + planImport v lib/transferMerge.ts) je hotový,
// ale v appce zatím není nikde zapojený - zapne se s etapou C.

import { File, Paths } from 'expo-file-system';

import DochazkaNative from '../modules/dochazka-native/src/DochazkaNative';
import { getInternalValue, SCHEMA_VERSION, setInternalValue } from './db';
import { safeFileName, todayIso } from './format';
import { cacheFile, shareFiles } from './shareFile';
import { buildPackage, type ExportOptions } from './transferData';
import { packToZip, summaryText, TRANSFER_EXTENSION, unpackZip, type TransferManifest, type TransferPackage } from './transferFormat';

const KEY_LAST_EXPORT = 'transfer.last_export';
const KEY_NO_LOCATIONS = 'transfer.no_locations';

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

// --- připraveno pro etapu C ---

// password '' = heslo z Klíčenky.
export async function readTransfer(path: string, password = ''): Promise<TransferPackage> {
  const zip = new File(Paths.cache, `nacteni-${Date.now()}.zip`);
  try {
    await DochazkaNative.decryptTransfer(path, localPath(zip), password);
    return unpackZip(await zip.bytes(), SCHEMA_VERSION);
  } finally {
    if (zip.exists) zip.delete();
  }
}
