// Kontrola balíčku .dprenos bez počítačové appky: dešifruje ho heslem a
// vypíše hlavičku a počty záznamů. Nic nikam neukládá ani neposílá.
//
//   npm run dprenos -- "/mnt/c/Users/…/Downloads/Dochazka_Jmeno_2026-12-16.dprenos"
//
// Heslo se zadává po spuštění (nezobrazuje se), nebo přes DPRENOS_HESLO.

import * as fs from 'node:fs';

import { SYNC_ENTITIES } from '../lib/syncSchema';
import { readEnvelope, scopeText, summaryText, TransferError, unpackZip, type TransferPackage } from '../lib/transferFormat';
import { decryptTransfer } from './dprenos-crypto';

// Novější schéma tu nevadí (jen se vypisuje), proto bez omezení.
const ANY_SCHEMA = Number.MAX_SAFE_INTEGER;

const LABELS: Record<string, string> = {
  people: 'lidé', machine_templates: 'šablony strojů', work_categories: 'stroje a práce', places: 'místa', clients: 'odběratelé', orders: 'zakázky',
  invoice_batches: 'podklady k fakturaci', order_expenses: 'výdaje', order_items: 'položky zakázek', day_notes: 'poznámky ke dnům', day_work_records: 'zápisy práce', visits: 'pobyty',
  trips: 'přejezdy', photos: 'fotky', service_items: 'servisní plán', service_records: 'servisní záznamy', defects: 'závady', fuel_entries: 'tankování',
  fuel_stock_moves: 'zásoba paliva', counter_readings: 'odečty počitadel', logbook_gaps: 'mezery knihy jízd', logbook_months: 'uzavřené měsíce',
  place_suggestions: 'návrhy strojů pro místa', invoices: 'faktury', settings: 'společná nastavení',
};

// Skutečně projde obsah, nevěří jen příznaku v hlavičce.
export function locationCount(p: TransferPackage): number {
  let n = p.routes.reduce((sum, r) => sum + r.points.length, 0);
  for (const e of SYNC_ENTITIES) {
    for (const r of p.records[e.table] ?? []) {
      if (Object.values(r.geo ?? {}).some((v) => v !== null)) n++;
      if (Object.keys(r.data).some((k) => /latitude|longitude/.test(k))) n++;
    }
  }
  return n;
}

export function describe(file: Uint8Array, password: string): string {
  const { header } = readEnvelope(file);
  const p = unpackZip(decryptTransfer(file, password), ANY_SCHEMA);
  const m = p.manifest;
  const at = new Date(m.createdAt);
  const lines: [string, string][] = [
    ['Formát', `${header.format} (databáze v${m.schema})`],
    ['Šifrování', `${header.cipher}, ${header.kdf}, ${header.iterations.toLocaleString('cs-CZ')} iterací`],
    ['Osoba', m.person.name],
    ['Zařízení', `${m.deviceId.slice(0, 8)}… (větev ${m.branchId.slice(0, 8)}…)`],
    ['Vytvořeno', at.toLocaleString('cs-CZ')],
    ['Pořadí balíčku', String(m.seq)],
    ['Rozsah', scopeText(m.scope)],
    ['Obsah', summaryText(m)],
  ];
  const locations = locationCount(p);
  lines.push(['Polohy', m.noLocations ? (locations === 0 ? 'ne (ověřeno, žádné souřadnice)' : `POZOR: má být bez poloh, ale našlo se ${locations} míst se souřadnicemi`) : `ano (${locations})`]);
  const pad = Math.max(...lines.map(([k]) => k.length)) + 2;
  const out = lines.map(([k, v]) => `${k.padEnd(pad)}${v}`);
  out.push('', 'Záznamy (celkem / z toho smazané):');
  for (const [table, rows] of Object.entries(p.records)) {
    if (rows.length === 0) continue;
    const gone = rows.filter((r) => r.data.is_deleted === 1).length;
    out.push(`  ${(LABELS[table] ?? table).padEnd(26)}${String(rows.length).padStart(6)}${gone ? ` / ${gone}` : ''}`);
  }
  out.push(`  ${'stopy po smazaných'.padEnd(26)}${String(p.deleted.length).padStart(6)}`);
  out.push('', `Soubory: ${m.files.photos} fotek, ${m.files.invoicePdfs} PDF faktur, ${m.files.routes} tras`);
  return out.join('\n');
}

function askPassword(): Promise<string> {
  return new Promise((resolve, reject) => {
    const input = process.stdin;
    process.stderr.write('Heslo pro přenos: ');
    input.setEncoding('utf8');
    input.setRawMode?.(true);
    let text = '';
    const finish = (done: () => void) => {
      input.setRawMode?.(false);
      input.pause();
      input.removeAllListeners('data');
      process.stderr.write('\n');
      done();
    };
    input.on('end', () => resolve(text));
    input.on('data', (chunk: string) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') return finish(() => resolve(text));
        if (ch === '\u0003') return finish(() => reject(new Error('Zrušeno.')));
        text = ch === '\u007f' || ch === '\b' ? text.slice(0, -1) : text + ch;
      }
    });
  });
}

async function main(): Promise<void> {
  let path = process.argv[2];
  if (!path) throw new Error('Použití: npm run dprenos -- "cesta/k/souboru.dprenos"');
  // Cesta zkopírovaná z Windows (C:\…) při spuštění v Ubuntu.
  const windows = /^([A-Za-z]):[\\/](.*)$/.exec(path);
  if (windows && process.platform === 'linux') path = `/mnt/${windows[1].toLowerCase()}/${windows[2].replace(/\\/g, '/')}`;
  if (!fs.existsSync(path)) throw new Error(`Soubor neexistuje: ${path}`);
  const file = new Uint8Array(fs.readFileSync(path));
  readEnvelope(file); // záloha, cizí nebo poškozený soubor se pozná bez hesla
  console.log(describe(file, process.env.DPRENOS_HESLO ?? (await askPassword())));
}

if (require.main === module) {
  main().catch((err: Error) => {
    console.error(err instanceof TransferError || err.message ? `Chyba: ${err.message}` : err);
    process.exit(1);
  });
}
