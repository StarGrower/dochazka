// PDF faktury jako soubor (expo-print) a jeho uložení k verzi faktury.
//
// Vystavená faktura má u každé verze uložené PDF (invoice_versions.pdf) -
// sdílí se vždy to samé. Jen když uživatel v náhledu změní volbu (příloha,
// poznámky), vytvoří se PDF pro tohle jedno sdílení a nikam se neukládá.

import { File, Paths } from 'expo-file-system';

import { invoiceFileName } from './invoiceFiles';
import { invoiceFontsCss } from './invoiceFonts';
import { invoiceHtml } from './invoiceReport';
import { getInvoice, getVersionInvoice, getVersionPdf, listInvoiceVersions, openDraft, setVersionPdf, versionsWithoutPdf } from './invoices';
import { A4_NO_MARGINS } from './pdfPage';
import { pdfFileFromHtml } from './shareFile';
import type { Invoice } from './types';

export async function renderInvoicePdf(inv: Invoice, withNotes = false, fileName = invoiceFileName(inv)): Promise<File> {
  return pdfFileFromHtml(invoiceHtml(inv, { mode: 'print', fontsCss: await invoiceFontsCss(), withNotes }), fileName, A4_NO_MARGINS);
}

function writeCacheFile(bytes: Uint8Array, fileName: string): File {
  const file = new File(Paths.cache, fileName);
  if (file.exists) file.delete();
  file.create();
  file.write(bytes);
  return file;
}

// PDF verze - uložené, jinak vytvořit ze snímku a uložit. Zrušená faktura
// má navíc nápis ZRUŠENO, ten se k verzi neukládá (verze = jak odešla).
export async function versionPdfFile(versionId: number, fileName?: string): Promise<File> {
  const inv = await getVersionInvoice(versionId);
  if (!inv) throw new Error('Verze faktury nenalezena.');
  const name = fileName ?? invoiceFileName(inv);
  if (inv.status === 'cancelled') return renderInvoicePdf(inv, false, name);
  const stored = await getVersionPdf(versionId);
  if (stored && stored.length > 0) return writeCacheFile(stored, name);
  const file = await renderInvoicePdf(inv, false, name);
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

let storing: Promise<void> | null = null;

// Doplní PDF verzím, které ho nemají (právě vystavené a opravené faktury,
// faktury z doby před verzemi), ať je v záloze. Chyba nic neblokuje - zkusí
// se to znovu příště.
export function storeMissingPdfs(): Promise<void> {
  storing ??= (async () => {
    for (const id of await versionsWithoutPdf()) {
      const inv = await getVersionInvoice(id);
      if (!inv) continue;
      const file = await renderInvoicePdf({ ...inv, status: 'issued' }, false, `verze-${id}.pdf`);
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
