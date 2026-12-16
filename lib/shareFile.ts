// Sdílení vygenerovaných souborů (PDF z HTML přes expo-print, XLSX/CSV) -
// systémové Sdílet (e-mail, WhatsApp, Soubory, AirDrop).

import { File, Paths } from 'expo-file-system';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';

import DochazkaNative from '../modules/dochazka-native/src/DochazkaNative';

import { A4_REPORT, printableHtml, type PdfPage } from './pdfPage';

// Název souboru bez diakritiky a zvláštních znaků.
export function safeFileName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

// PDF do dočasné složky pod daným názvem (i s příponou).
export async function pdfFileFromHtml(html: string, fileName: string, page: PdfPage): Promise<File> {
  const printed = await Print.printToFileAsync({ html: printableHtml(html, page), ...page });
  const target = new File(Paths.cache, fileName);
  if (target.exists) target.delete();
  await new File(printed.uri).move(target);
  return target;
}

export async function sharePdf(file: File, dialogTitle: string): Promise<void> {
  await Sharing.shareAsync(file.uri, { mimeType: 'application/pdf', dialogTitle });
}

export async function sharePdfFromHtml(html: string, baseName: string, dialogTitle: string, page: PdfPage = A4_REPORT): Promise<void> {
  const target = await pdfFileFromHtml(html, `${safeFileName(baseName)}.pdf`, page);
  await Sharing.shareAsync(target.uri, { mimeType: 'application/pdf', dialogTitle });
}

// Víc souborů a/nebo text najednou. Vrací, jestli uživatel sdílení dokončil.
export async function shareFiles(files: File[], text = ''): Promise<boolean> {
  return DochazkaNative.shareItems(text, files.map((f) => decodeURIComponent(f.uri.replace(/^file:\/\//, ''))));
}

export function cacheFile(content: Uint8Array | string, fileName: string): File {
  const target = new File(Paths.cache, fileName);
  if (target.exists) target.delete();
  target.create();
  target.write(content);
  return target;
}

export async function shareBytes(content: Uint8Array | string, fileName: string, mimeType: string, dialogTitle: string): Promise<void> {
  const target = cacheFile(content, fileName);
  await Sharing.shareAsync(target.uri, { mimeType, dialogTitle });
}

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
