// Papírové výstupy: PDF do souboru, tisk a Excel. HTML je stejné jako v
// telefonu, jen okraje papíru určuje CSS (na iOS je dělá tisk sám).

import type { PdfPage } from '../../packages/core/pdfPage';
import { makePdf, pickFolder, pickSave, writeFile } from './platform';

// Okraje platí na každé straně, i na druhé a další.
export function paperHtml(html: string, page: PdfPage): string {
  const m = page.margins;
  const paper = `@page{size:${page.width}pt ${page.height}pt;margin:${m.top}pt ${m.right}pt ${m.bottom}pt ${m.left}pt}`;
  const flow = m.top === 0 ? '' : '@media print{html,body{margin:0!important}tr,img{break-inside:avoid}tr.det{break-before:avoid}}'; // faktura má okraje v sobě
  return html.replace(/@page\{[^}]*\}/g, '').replace('</head>', `<style>${paper}${flow}</style></head>`);
}

export const pdfBytes = (html: string, page: PdfPage) => makePdf(paperHtml(html, page), page.width, page.height);

// Vrátí cestu, null = zrušeno. Obsah vzniká až po výběru, ať se nedělá zbytečně.
export async function saveAs(name: string, content: () => Uint8Array | Promise<Uint8Array>): Promise<string | null> {
  const path = await pickSave(name);
  if (path) await writeFile(path, await content());
  return path;
}

// Víc souborů do vybrané složky; nic nepřepíše. Vrátí cestu prvního, null = zrušeno.
export async function saveAllTo(files: () => Promise<{ name: string; bytes: Uint8Array }[]>): Promise<string | null> {
  const folder = await pickFolder();
  if (!folder) return null;
  const sep = folder.includes('\\') ? '\\' : '/';
  const paths: string[] = [];
  for (const f of await files()) paths.push(await writeFile(`${folder}${folder.endsWith(sep) ? '' : sep}${f.name}`, f.bytes));
  return paths[0] ?? null;
}

const RANGE = {
  latin: 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,U+2122,U+2212,U+2215,U+FEFF,U+FFFD',
  latinExt: 'U+0100-0130,U+0132-0151,U+0154-02BA,U+02BD-02C5,U+02C7-02CC,U+1E00-1EFF,U+2113',
};

// Písma faktury přímo v HTML (PDF se dělá bez přístupu k souborům appky).
let fonts: Promise<string> | null = null;
export function invoiceFontsCss(): Promise<string> {
  fonts ??= import('./fonts').then(({ FONTS }) =>
    FONTS.map(([family, weight, set, url]) => `@font-face{font-family:'${family}';font-weight:${weight};font-style:normal;src:url(${url}) format('woff2');unicode-range:${RANGE[set]}}`).join('\n')
  );
  return fonts;
}
