// PDF faktur na počítači. Pravidla stejná jako v telefonu (lib/invoicePdf.ts):
// vystavená verze má PDF uložené v databázi a posílá se vždy to samé, jiné
// volby (příloha, poznámky, pořadí dnů) dají PDF jen pro tohle jedno použití.

import { zipSync } from 'fflate';

import { getSettings } from '../../packages/core/db';
import { invoiceFileName, uniqueNames } from '../../packages/core/invoiceFiles';
import { hasWorkLog, invoiceHtml } from '../../packages/core/invoiceReport';
import { getInvoice, getVersionInvoice, getVersionPdf, listInvoiceVersions, openDraft, setVersionPdf, versionsWithoutPdf } from '../../packages/core/invoices';
import { A4_NO_MARGINS } from '../../packages/core/pdfPage';
import type { DayOrder, Invoice } from '../../packages/core/types';
import { invoiceFontsCss, pdfBytes } from './printing';

export async function renderInvoice(inv: Invoice, withNotes: boolean, dayOrder: DayOrder): Promise<Uint8Array> {
  return pdfBytes(invoiceHtml(inv, { mode: 'print', fontsCss: await invoiceFontsCss(), withNotes, dayOrder }), A4_NO_MARGINS);
}

// Uložené PDF verze, jinak vytvořit ze snímku a uložit. Nápis ZRUŠENO ani
// obrácené pořadí dnů se k verzi neukládá (verze = jak odešla).
export async function versionPdf(versionId: number, dayOrder: DayOrder): Promise<Uint8Array> {
  const inv = await getVersionInvoice(versionId);
  if (!inv) throw new Error('Verze faktury nenalezena.');
  if (inv.status === 'cancelled') return renderInvoice(inv, false, dayOrder);
  if (inv.withWorkLog && hasWorkLog(inv) && dayOrder === 'desc') return renderInvoice(inv, false, 'desc');
  const stored = await getVersionPdf(versionId);
  if (stored && stored.length > 0) return stored;
  const pdf = await renderInvoice(inv, false, 'asc');
  await setVersionPdf(versionId, pdf);
  return pdf;
}

// Koncept s dnešními daty, jinak poslední verze.
export async function currentInvoicePdf(invoiceId: number): Promise<Uint8Array> {
  const inv = await getInvoice(invoiceId);
  if (!inv) throw new Error('Faktura nenalezena.');
  const { invoiceDayOrder } = await getSettings();
  if (inv.status === 'draft') return renderInvoice(await openDraft(inv), false, invoiceDayOrder);
  const last = (await listInvoiceVersions(invoiceId)).pop();
  return last ? versionPdf(last.id, invoiceDayOrder) : renderInvoice(inv, false, invoiceDayOrder);
}

export interface NamedFile {
  name: string;
  bytes: Uint8Array;
}

// Chyba u jedné faktury ostatní nezastaví.
export async function invoicePdfs(list: Invoice[], onProgress: (done: number) => void): Promise<{ files: NamedFile[]; failed: string[] }> {
  const names = uniqueNames(list.map(invoiceFileName));
  const files: NamedFile[] = [];
  const failed: string[] = [];
  for (let i = 0; i < list.length; i++) {
    onProgress(i + 1);
    try {
      files.push({ name: names[i], bytes: await currentInvoicePdf(list[i].id as number) });
    } catch (e) {
      failed.push(`${list[i].status === 'draft' ? 'Koncept' : `Faktura ${list[i].number}`}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { files, failed };
}

// PDF už je komprimované, jen zabalit.
export const zipOf = (files: NamedFile[]) => zipSync(Object.fromEntries(files.map((f) => [f.name, f.bytes])), { level: 0 });

// Doplní PDF vystaveným verzím, které ho nemají, ať jdou se zálohou i do
// telefonu. Když se nepovede, zkusí se to příště znovu.
let storing: Promise<void> | null = null;
export function storeMissingPdfs(): Promise<void> {
  storing ??= (async () => {
    for (const id of await versionsWithoutPdf()) {
      const inv = await getVersionInvoice(id);
      if (inv) await setVersionPdf(id, await renderInvoice({ ...inv, status: 'issued' }, false, 'asc'));
    }
  })()
    .catch(() => {})
    .finally(() => {
      storing = null;
    });
  return storing;
}
