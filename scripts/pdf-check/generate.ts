// Vzorová HTML pro kontrolu rozměrů PDF (scripts/pdf-check/run.sh, jen
// smyšlené údaje). Každé HTML má vedle sebe .json s rozměry stránky.
import * as fs from 'fs';
import * as path from 'path';

const out = process.env.PDF_CHECK_DIR as string;
const dbDir = process.env.TEST_DB_DIR as string;
fs.mkdirSync(out, { recursive: true });
fs.rmSync(dbDir, { recursive: true, force: true });
fs.mkdirSync(dbDir, { recursive: true });

/* eslint-disable @typescript-eslint/no-require-imports */
const db = require('../../lib/db') as typeof import('../../lib/db');
const orders = require('../../lib/orders') as typeof import('../../lib/orders');
const invoices = require('../../lib/invoices') as typeof import('../../lib/invoices');
const { invoiceHtml } = require('../../lib/invoiceReport') as typeof import('../../lib/invoiceReport');
const { orderReportHtml } = require('../../lib/orderReport') as typeof import('../../lib/orderReport');
const { fuelReportHtml } = require('../../lib/fuelReport') as typeof import('../../lib/fuelReport');
const { A4_LANDSCAPE, A4_NO_MARGINS, A4_REPORT, printableHtml } = require('../../lib/pdfPage') as typeof import('../../lib/pdfPage');
/* eslint-enable @typescript-eslint/no-require-imports */

import type { PdfPage } from '../../lib/pdfPage';

const FONTS = path.join(__dirname, '..', '..', '..', '..', '@expo-google-fonts');
const face = (family: string, weight: number, file: string) =>
  `@font-face{font-family:'${family}';font-weight:${weight};src:url(data:font/ttf;base64,${fs.readFileSync(path.join(FONTS, file)).toString('base64')}) format('truetype')}`;

const write = (name: string, html: string, page: PdfPage) => {
  fs.writeFileSync(path.join(out, `${name}.html`), printableHtml(html, page));
  fs.writeFileSync(path.join(out, `${name}.json`), JSON.stringify(page));
};

async function main() {
  await db.initDb();
  await db.updateSettings({ profileName: 'Jan Vzorový', profileAddress: 'Ukázková 1, 123 45 Vzorov', profileIco: '12345678', bankAccount: '19-2000145399/0800' });
  const sql = await db.getDb();
  const categoryId = (await db.listCategories())[0].id;
  const clientId = await orders.saveClient({ name: 'Odběratel s.r.o.', ico: '87654321', dic: '', address: 'Dlouhá 2, 543 21 Město', note: '' });
  const orderId = await orders.saveOrder(null, {
    name: 'Ukázka', clientId, status: 'running', priceMode: 'rates', fixedPriceKc: null, budgetKc: null, dateFrom: null, dateTo: null, note: '', placeIds: [],
  });
  for (let d = 1; d <= 28; d++) {
    const r = await sql.runAsync(
      "INSERT INTO day_work_records (date, category_id, quantity, unit, rate_kc, surcharge_pct, source, worker_id) VALUES (?, ?, 8, 'hour', 350, 0, 'manual', 1)",
      [`2026-09-${String(d).padStart(2, '0')}`, categoryId]
    );
    await orders.setRecordOrder(r.lastInsertRowId, orderId);
  }
  const fontsCss = [
    face('Barlow', 400, 'barlow/400Regular/Barlow_400Regular.ttf'),
    face('Barlow', 600, 'barlow/600SemiBold/Barlow_600SemiBold.ttf'),
    face('Barlow', 700, 'barlow/700Bold/Barlow_700Bold.ttf'),
    face('Barlow Condensed', 700, 'barlow-condensed/700Bold/BarlowCondensed_700Bold.ttf'),
    face('Barlow Condensed', 800, 'barlow-condensed/800ExtraBold/BarlowCondensed_800ExtraBold.ttf'),
  ].join('\n');
  const inv = { ...(await invoices.newInvoice(orderId)), status: 'issued' as const };
  const html = invoiceHtml(inv, { mode: 'print', fontsCss });
  write('faktura', html, A4_NO_MARGINS);
  write('faktura-bez-prilohy', invoiceHtml({ ...inv, withWorkLog: false }, { mode: 'print', fontsCss }), A4_NO_MARGINS);
  // Jak to bylo před opravou (zmenšení v HTML) - musí vyjít 80 %.
  write('stary-zpusob', html.replace('</head>', '<style>html,body{width:auto!important}.page{zoom:0.7493}</style></head>').replace('width=794', 'width=device-width, initial-scale=1'), A4_NO_MARGINS);

  const detail = (await orders.getOrderDetail(orderId))!;
  const client = (await orders.listClients())[0];
  write('vykaz-zakazka', orderReportHtml(detail, 'internal', await db.getSettings(), client, null, false), A4_REPORT);
  write('vykaz-tankovani', fuelReportHtml(2026, [], []), A4_LANDSCAPE);
  console.log(fs.readdirSync(out).join('\n'));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
