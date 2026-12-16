// PDF faktury jako soubor (expo-print) a jeho uložení k verzi faktury.
//
// Vystavená faktura má u každé verze uložené PDF (invoice_versions.pdf) -
// sdílí se vždy to samé. Jen když uživatel v náhledu změní volbu (příloha,
// poznámky), vytvoří se PDF pro tohle jedno sdílení a nikam se neukládá.
// Ukládá se vždy s dny od nejstaršího; při volbě „Od nejnovějšího“ se PDF
// s výpisem prací vytvoří ze stejného snímku jen v opačném pořadí dnů.

import { type File } from 'expo-file-system';
import { zipSync } from 'fflate';

import { getSettings } from './db';
import { invoiceFileName, uniqueNames } from './invoiceFiles';
import { invoiceFontsCss } from './invoiceFonts';
import { hasWorkLog, invoiceHtml } from './invoiceReport';
import { getInvoice, getVersionInvoice, getVersionPdf, listInvoiceVersions, openDraft, setVersionPdf, versionsWithoutPdf } from './invoices';
import { A4_NO_MARGINS } from './pdfPage';
import { cacheFile, pdfFileFromHtml } from './shareFile';
import type { DayOrder, Invoice } from './types';

// `order` nezadané = poslední volba uživatele (platí i pro hromadné sdílení a upomínky).
export async function renderInvoicePdf(inv: Invoice, withNotes = false, fileName = invoiceFileName(inv), order?: DayOrder): Promise<File> {
  const dayOrder = order ?? (await getSettings()).invoiceDayOrder;
  return pdfFileFromHtml(invoiceHtml(inv, { mode: 'print', fontsCss: await invoiceFontsCss(), withNotes, dayOrder }), fileName, A4_NO_MARGINS);
}

// PDF verze - uložené, jinak vytvořit ze snímku a uložit. Zrušená faktura
// má navíc nápis ZRUŠENO, ten se k verzi neukládá (verze = jak odešla).
export async function versionPdfFile(versionId: number, fileName?: string): Promise<File> {
  const inv = await getVersionInvoice(versionId);
  if (!inv) throw new Error('Verze faktury nenalezena.');
  const name = fileName ?? invoiceFileName(inv);
  if (inv.status === 'cancelled') return renderInvoicePdf(inv, false, name);
  if (inv.withWorkLog && hasWorkLog(inv) && (await getSettings()).invoiceDayOrder === 'desc') return renderInvoicePdf(inv, false, name, 'desc');
  const stored = await getVersionPdf(versionId);
  if (stored && stored.length > 0) return cacheFile(stored, name);
  const file = await renderInvoicePdf(inv, false, name, 'asc');
  await setVersionPdf(versionId, await file.bytes());
  return file;
}

// Platné PDF faktury: koncept (dnešní data, nápis KONCEPT), jinak poslední verze.
export async function currentInvoicePdf(invoiceId: number, fileName?: string): Promise<File> {
  const inv = await getInvoice(invoiceId);
  if (!inv) throw new Error('Faktura nenalezena.');
  if (inv.status === 'draft') return renderInvoicePdf(await openDraft(inv), false, fileName);
  const last = (await listInvoiceVersions(invoiceId)).at(-1);
  return last ? versionPdfFile(last.id, fileName) : renderInvoicePdf(inv, false, fileName);
}

// Hromadné sdílení: PDF všech vybraných faktur (platné verze). Chyba u jedné
// ostatní nezastaví - vrátí se v `failed`.
export async function invoicePdfs(list: Invoice[], onProgress: (done: number) => void): Promise<{ files: File[]; failed: { invoice: Invoice; error: string }[] }> {
  const names = uniqueNames(list.map(invoiceFileName));
  const files: File[] = [];
  const failed: { invoice: Invoice; error: string }[] = [];
  for (let i = 0; i < list.length; i++) {
    onProgress(i + 1);
    try {
      files.push(await currentInvoicePdf(list[i].id as number, names[i]));
    } catch (err) {
      failed.push({ invoice: list[i], error: err instanceof Error ? err.message : String(err) });
    }
  }
  return { files, failed };
}

// PDF už je komprimované -> jen zabalit (level 0).
export async function zipFiles(files: File[], fileName: string): Promise<File> {
  const entries: Record<string, Uint8Array> = {};
  for (const f of files) entries[f.name] = await f.bytes();
  return cacheFile(zipSync(entries, { level: 0 }), fileName);
}

let storing: Promise<void> | null = null;

// Doplní PDF verzím, které ho nemají (právě vystavené a opravené faktury,
// faktury z doby před verzemi), ať je v záloze. Chyba nic neblokuje - zkusí
// se to znovu příště.
export function storeMissingPdfs(): Promise<void> {
  storing ??= (async () => {
    for (const id of await versionsWithoutPdf()) {
      const inv = await getVersionInvoice(id);
      if (!inv) continue;
      const file = await renderInvoicePdf({ ...inv, status: 'issued' }, false, `verze-${id}.pdf`, 'asc');
      await setVersionPdf(id, await file.bytes());
      file.delete();
    }
  })()
    .catch(() => {})
    .finally(() => {
      storing = null;
    });
  return storing;
}
