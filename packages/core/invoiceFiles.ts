// Názvy souborů a popisky verzí faktur - čisté funkce (scripts/test-invoice.ts).

import { czDate } from './invoiceCalc';
import { toIsoDate } from './format';
import type { Invoice, InvoiceVersion } from './types';

const plain = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 50)
    .replace(/_+$/, '');

// "Faktura_2026009_Ales_Kalensky.pdf"; koncept číslo nemá -> "Faktura_KONCEPT_…".
export function invoiceFileName(inv: Pick<Invoice, 'number' | 'status' | 'client'>): string {
  return `${['Faktura', inv.status === 'draft' ? 'KONCEPT' : inv.number, plain(inv.client?.name ?? '')].filter(Boolean).join('_')}.pdf`;
}

// Stejné názvy (dva koncepty pro téhož odběratele) dostanou _2, _3, …
export function uniqueNames(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((name) => {
    const dot = name.lastIndexOf('.');
    let out = name;
    for (let n = 2; used.has(out.toLowerCase()); n++) out = `${name.slice(0, dot)}_${n}${name.slice(dot)}`;
    used.add(out.toLowerCase());
    return out;
  });
}

// "Verze 1 – vystaveno 22. 11. 2026", "Verze 2 – opraveno 16. 12. 2026"
export function versionLabel(v: Pick<InvoiceVersion, 'version' | 'kind' | 'issueDate' | 'createdAt'>): string {
  return v.kind === 'issued'
    ? `Verze ${v.version} – vystaveno ${czDate(v.issueDate)}`
    : `Verze ${v.version} – opraveno ${czDate(toIsoDate(new Date(v.createdAt)))}`;
}
