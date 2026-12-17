// Testy přenosu do počítače nad skutečnou SQLite: migrace v13, stálá UUID
// pobytů, balíček (rozsahy, bez poloh), šifrování, porovnání, mazání dat.
// Spuštění: npm run test:transfer
//
// Žádná skutečná data - vymyšlené údaje a souřadnice uprostřed Atlantiku.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as fs from 'fs';
import { strFromU8, unzipSync } from 'fflate';
import { DatabaseSync } from 'node:sqlite';

const dir = process.env.TEST_DB_DIR as string;
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });

/* eslint-disable @typescript-eslint/no-require-imports */
const db = require('../lib/db') as typeof import('../lib/db');
const orders = require('../lib/orders') as typeof import('../lib/orders');
const invoices = require('../lib/invoices') as typeof import('../lib/invoices');
const visits = require('../lib/visits') as typeof import('../lib/visits');
const { buildPackage, stripJpegMetadata } = require('../lib/transferData') as typeof import('../lib/transferData');
const merge = require('../lib/transferMerge') as typeof import('../lib/transferMerge');
const { SYNC_ENTITIES, NEW_SYNC_BRANCH_SQL } = require('../lib/syncSchema') as typeof import('../lib/syncSchema');
/* eslint-enable @typescript-eslint/no-require-imports */

import { sha256Hex } from '../lib/sha256';
import { matchVisits } from '../lib/visitMatch';
import { BACKUP_MAGIC, packToZip, readEnvelope, summaryText, TransferError, unpackZip, type TransferPackage } from '../lib/transferFormat';
import { decryptTransfer, encryptTransfer } from './dprenos-crypto';
import { describe, locationCount } from './dprenos-inspect';

const PASSWORD = 'Příliš žluťoučký kůň';
// Poznávací číslice souřadnic - nikde v přenosu "bez poloh" se nesmí objevit.
const LAT = 31.4159265;
const LON = -41.2718281;
const GPS = /31\.4[0-9]{3}|41\.2[0-9]{3}/;

const code = (fn: () => unknown): string => {
  try {
    fn();
  } catch (err) {
    if (err instanceof TransferError) return err.code;
    throw err;
  }
  return 'bez chyby';
};

// Nejmenší použitelný JPEG: SOI, APP0, APP1 s "GPS", SOS + data, EOI.
const JPEG = Uint8Array.from([
  0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xe1, 0, 13, ...Buffer.from('31.4159 GPS'), 0xff, 0xda, 0, 2, 9, 8, 7, 0xff, 0xd9,
]);

async function main() {
  await db.initDb();
  let sql = await db.getDb();
  const row = async <T>(query: string, params: (string | number | null)[] = []) => (await sql.getFirstAsync<T>(query, params)) as T;
  const count = async (table: string, where = '1=1') => (await row<{ c: number }>(`SELECT COUNT(*) as c FROM ${table} WHERE ${where}`)).c;

  // --- vymyšlená data ---
  await db.updateSettings({ profileName: 'Žaneta Řezníčková', bankAccount: '19-2000145399/0800', debugLogEnabled: true, minStayMinutes: 10 });
  const [cat, cat2] = await db.listCategories();
  await db.updateSettings({ defaultCategoryIds: [cat2.id, cat.id] });
  const place = (name: string, i: number, extra = {}) =>
    db.createPlace({ name, latitude: LAT + i * 0.01, longitude: LON, radiusM: 150, orderLabel: '', isHome: false, isPrivate: false, ...extra });
  const home = await place('Domov', 0, { isHome: true });
  const siteA = await place('Stavba A', 1);
  const siteB = await place('Stavba B', 2);
  const clientA = await orders.saveClient({ name: 'Alfa s.r.o.', ico: '12345678', dic: '', address: 'Ulice 1', note: '' });
  const clientB = await orders.saveClient({ name: 'Beta s.r.o.', ico: '', dic: '', address: '', note: '' });
  const newOrder = (name: string, clientId: number, placeIds: number[]) =>
    orders.saveOrder(null, { name, clientId, status: 'running', priceMode: 'rates', fixedPriceKc: null, budgetKc: null, dateFrom: null, dateTo: null, note: '', placeIds });
  const orderA = await newOrder('Zakázka A', clientA, [siteA]);
  const orderB = await newOrder('Zakázka B', clientB, [siteB]);
  const work = (date: string, placeId: number, quantity = 8) =>
    db.addDayRecord({ date, categoryId: cat.id, quantity, unit: 'hour', rateKc: 400, surchargePct: 0, source: 'manual', placeId });
  await work('2026-11-02', siteA);
  await work('2026-11-03', siteA);
  await work('2026-11-03', siteB, 2);
  await work('2026-12-01', siteB);
  const gone = await work('2026-12-02', siteB);
  await db.deleteDayRecord(gone);
  await db.setDayNote('2026-11-02', 'Pršelo');
  await orders.addExpense(orderA, { date: '2026-11-02', amountKc: 500, description: 'Písek', category: 'material' });
  await db.setPlaceSuggestionLock(siteA, cat.id, 'hour', true);
  await sql.runAsync('INSERT INTO photos (data, width, height) VALUES (?, 10, 10)', [Buffer.from(JPEG).toString('base64')]);
  await sql.runAsync("INSERT INTO fuel_entries (category_id, fueled_at, liters, receipt_photo_id, latitude, longitude) VALUES (?, '2026-11-02T10:00:00.000Z', 50, 1, ?, ?)", [cat.id, LAT, LON]);
  await sql.runAsync("INSERT INTO debug_log (timestamp, event_type, detail, latitude, longitude) VALUES ('2026-11-02T10:00:00.000Z', 'point', 'TAJNY-DENIK', ?, ?)", [LAT, LON]);
  const issued = await invoices.issueInvoice({ ...(await invoices.newInvoice(orderA)), issueDate: '2026-11-30' });
  const [version] = await invoices.listInvoiceVersions(issued.id!);
  await invoices.setVersionPdf(version.id, new Uint8Array([37, 80, 68, 70]));
  await invoices.addInvoiceReminder(issued.id!, 'Prosím o úhradu', true, false);

  // Pobyty z událostí polohy (stejnou cestou jako v telefonu).
  const at = (d: number, h: number, m = 0) => new Date(2026, 10, d, h, m).toISOString();
  const event = (kind: 'visit_arrival' | 'visit_departure', eventAt: string, i: number) => ({
    kind, eventAt, latitude: LAT + i * 0.01, longitude: LON, accuracyM: 10, placeId: null, receivedAt: eventAt, origin: 'live' as const,
  });
  const stay = (d: number, i: number, from: number, to: number) => [event('visit_arrival', at(d, from), i), event('visit_departure', at(d, to), i)];
  await db.insertLocationEvents([...stay(2, 0, 0, 6), ...stay(2, 1, 7, 15), ...stay(2, 0, 16, 23), ...stay(3, 5, 8, 10)]);
  await db.insertRoutePoint({ timestamp: at(2, 6, 20), latitude: LAT + 0.002, longitude: LON, accuracyM: 5, speedMps: 12 });
  await db.insertRoutePoint({ timestamp: at(2, 6, 40), latitude: LAT + 0.008, longitude: LON, accuracyM: 5, speedMps: 12 });
  await visits.runExclusive(() => visits.rebuildVisits(null));

  const pack = (o: Parameters<typeof buildPackage>[0]) => buildPackage(o);
  const all = () => pack({ scope: { kind: 'all' }, noLocations: false });
  // node:sqlite vrací řádky bez prototypu
  const plain = (p: TransferPackage): TransferPackage => ({ ...JSON.parse(JSON.stringify({ ...p, files: {} })), files: p.files });
  const text = (p: TransferPackage) =>
    Object.entries(unzipSync(packToZip(p))).map(([name, bytes]) => `${name}\n${strFromU8(bytes, !name.endsWith('.json'))}`).join('\n');
  const names = (p: TransferPackage, table: string) => p.records[table].map((r) => String(r.data.name)).sort();

  const tests: [string, () => Promise<void>][] = [
    ['SHA-256: shoda s node:crypto pro všechny délky bloku i češtinu', async () => {
      for (const s of ['', 'abc', 'Příliš žluťoučký kůň', ...Array.from({ length: 130 }, (_, i) => 'x'.repeat(i))]) {
        assert.equal(sha256Hex(s), createHash('sha256').update(s, 'utf8').digest('hex'));
      }
    }],
    ['pobyty: přepočet nechá UUID, změní jen časy; zmizelý pobyt nechá stopu', async () => {
      const list = () => sql.getAllAsync<{ id: number; uuid: string; start_at: string; end_at: string; updated_at: string }>('SELECT * FROM visits WHERE is_deleted = 0 ORDER BY start_at');
      const before = await list();
      assert.equal(before.length, 4);
      await visits.runExclusive(() => visits.rebuildVisits(null));
      assert.deepEqual(await list(), before); // beze změny ani updated_at
      assert.equal(await count('sync_deleted', "table_name = 'visits'"), 0);

      // pozdější odjezd stejného pobytu
      await sql.runAsync("DELETE FROM location_events WHERE kind = 'visit_departure' AND event_at = ?", [at(2, 15)]);
      await db.insertLocationEvents([event('visit_departure', at(2, 15, 30), 1)]);
      await visits.runExclusive(() => visits.rebuildVisits(null));
      const after = await list();
      assert.deepEqual(after.map((v) => v.uuid), before.map((v) => v.uuid));
      assert.equal(after[1].end_at, at(2, 15, 30));
      assert.equal(await count('sync_deleted', "table_name = 'visits'"), 0);

      // uložení místa na dosud neznámém pobytu: pořád tentýž pobyt
      await place('Stavba C', 5);
      await visits.runExclusive(() => visits.rebuildVisits(null));
      assert.equal((await list())[3].uuid, before[3].uuid);
      assert.equal(await count('visits', 'place_id IS NULL AND is_deleted = 0'), 0);

      // pobyt opravdu zmizel
      await sql.runAsync('DELETE FROM location_events WHERE event_at >= ? AND event_at <= ?', [at(3, 8), at(3, 10)]);
      await visits.runExclusive(() => visits.rebuildVisits(null));
      assert.equal((await list()).length, 3);
      assert.equal((await row<{ uuid: string }>("SELECT uuid FROM sync_deleted WHERE table_name = 'visits'")).uuid, before[3].uuid);
    }],
    ['párování pobytů: dva pobyty téhož dne na stejném místě se neprohodí', async () => {
      const v = (from: number, to: number | null, placeId: number | null = 1) => ({ placeId, unknownLatitude: null, unknownLongitude: null, startAt: at(5, from), endAt: to === null ? null : at(5, to), startUncertain: false });
      assert.deepEqual(matchVisits([v(6, 8), v(9, 12)], [v(6, 8), v(9, null)]), { keep: [{ existing: 1, next: 1 }, { existing: 0, next: 0 }], insert: [], remove: [] });
      assert.deepEqual(matchVisits([v(6, 8)], [v(12, 14)]), { keep: [], insert: [0], remove: [0] });
      assert.deepEqual(matchVisits([v(6, 8, 1)], [v(7, 14, 2)]).keep.length, 1);
      assert.deepEqual(matchVisits([v(6, 12, 1)], [v(11, 18, 2)]), { keep: [], insert: [0], remove: [0] });
    }],
    ['stopy po smazání a čas změny: zápis, přeskupení míst zakázky, zrušený návrh, obnovený návrh', async () => {
      assert.equal(await count('sync_deleted', "table_name = 'day_work_records'"), 1);
      const key = (await row<{ uuid: string }>('SELECT uuid FROM places WHERE id = ?', [siteA])).uuid;
      await db.setPlaceSuggestionLock(siteA, cat.id, 'hour', false);
      assert.equal(await count('sync_deleted', `table_name = 'place_suggestions' AND uuid = '${key}'`), 1);
      await db.setPlaceSuggestionLock(siteA, cat.id, 'hour', true);
      assert.equal(await count('sync_deleted', "table_name = 'place_suggestions'"), 0);
      for (const t of ['clients', 'orders', 'order_expenses', 'fuel_entries', 'photos', 'day_notes', 'invoices']) assert.equal(await count(t, 'updated_at IS NULL'), 0, t);
      await sql.runAsync("UPDATE fuel_entries SET updated_at = '2000-01-01T00:00:00.000Z'");
      await sql.runAsync("UPDATE fuel_entries SET note = 'x'");
      assert.equal(await count('fuel_entries', "updated_at > '2026'"), 1);
      assert.equal(await count('settings', "key LIKE 'internal.%' AND updated_at IS NOT NULL"), 0);
      assert.ok((await count('settings', 'updated_at IS NOT NULL')) > 0);
    }],
    ['export -> zašifrování -> dešifrování = stejná data; heslo s diakritikou i mezerou navíc', async () => {
      const p = plain(await all());
      const file = encryptTransfer(packToZip(p), PASSWORD);
      assert.equal(strFromU8(file.subarray(0, 8)), 'DPRENOS1');
      const back = unpackZip(decryptTransfer(file, `${PASSWORD.normalize('NFD')} `), db.SCHEMA_VERSION);
      assert.deepEqual(back, p);
      assert.deepEqual(Object.keys(p.records), SYNC_ENTITIES.map((e) => e.table).filter((t) => t !== 'side_incomes')); // ty jen na výslovnou volbu
      assert.equal(p.records.day_work_records.length, 4);
      const inv = p.records.invoices[0].data as Record<string, unknown> & { items: unknown[]; versions: { snapshot_json: string }[]; reminders: unknown[] };
      assert.deepEqual([inv.items.length, inv.versions.length, inv.reminders.length], [1, 1, 1]);
      assert.deepEqual([...p.files[`faktury/${(inv.versions[0] as unknown as { uuid: string }).uuid}.pdf`]], [37, 80, 68, 70]);
      assert.deepEqual([...Object.entries(p.files).find(([n]) => n.startsWith('fotky/'))![1]], [...JPEG]);
      assert.equal(p.routes.reduce((n, r) => n + r.points.length, 0), 2);
      assert.ok(locationCount(p) > 0);
      // ven nejde ladicí deník ani místní nastavení
      assert.doesNotMatch(text(p), /TAJNY-DENIK|location_tracking|internal\./);
    }],
    ['hlavička souboru: jen parametry šifry, žádné jméno ani rozsah; sůl a nonce pokaždé jiné', async () => {
      const zip = packToZip(await all());
      const a = encryptTransfer(zip, PASSWORD);
      const b = encryptTransfer(zip, PASSWORD);
      const { header, aad } = readEnvelope(a);
      assert.deepEqual(Object.keys(header).sort(), ['cipher', 'format', 'iterations', 'kdf', 'nonce', 'salt']);
      assert.ok(header.iterations >= 600000);
      assert.notEqual(header.salt, readEnvelope(b).header.salt);
      assert.notEqual(header.nonce, readEnvelope(b).header.nonce);
      assert.doesNotMatch(strFromU8(aad, true), /eta|Zak/);
      assert.equal(Buffer.from(a).includes('Alfa'), false);
    }],
    ['vazby jdou přes uuid (i uvnitř nastavení a snímku faktury)', async () => {
      const p = await all();
      const uuid = (table: string, name: string) => p.records[table].find((r) => r.data.name === name)!.uuid;
      const rec = p.records.day_work_records.find((r) => r.data.date === '2026-12-01')!;
      assert.equal(rec.data.place_id, uuid('places', 'Stavba B'));
      assert.equal(rec.data.category_id, uuid('work_categories', cat.name));
      assert.deepEqual(p.records.orders.find((r) => r.data.name === 'Zakázka A')!.data.places, [uuid('places', 'Stavba A')]);
      const defaults = p.records.settings.find((r) => r.uuid === 'default_category_ids')!;
      assert.deepEqual(JSON.parse(String(defaults.data.value)), [uuid('work_categories', cat2.name), uuid('work_categories', cat.name)]);
      const inv = p.records.invoices[0];
      const snapshot = JSON.parse((inv.data.versions as unknown as { snapshot_json: string }[])[0].snapshot_json);
      assert.deepEqual([snapshot.id, snapshot.orderId, snapshot.clientId], [inv.uuid, uuid('orders', 'Zakázka A'), uuid('clients', 'Alfa s.r.o.')]);
    }],
    ['špatné heslo, poškozený, useknutý, cizí soubor, záloha a novější verze = různé jasné chyby', async () => {
      const file = encryptTransfer(packToZip(await all()), PASSWORD);
      assert.equal(code(() => decryptTransfer(file, 'jiné dlouhé heslo')), 'password');
      for (const i of [20, 60, 400, file.length - 1]) {
        const broken = file.slice();
        broken[i] ^= 1;
        assert.equal(code(() => decryptTransfer(broken, PASSWORD)), 'corrupt', `bajt ${i}`);
      }
      assert.equal(code(() => decryptTransfer(file.slice(0, file.length - 500), PASSWORD)), 'corrupt');
      assert.equal(code(() => decryptTransfer(file.slice(0, 30), PASSWORD)), 'corrupt');
      assert.equal(code(() => readEnvelope(Buffer.from('%PDF-1.7 nějaký úplně jiný soubor'))), 'not_transfer');
      assert.equal(code(() => readEnvelope(new Uint8Array(0))), 'not_transfer');
      assert.equal(code(() => readEnvelope(Buffer.from(`${BACKUP_MAGIC}${'x'.repeat(99)}`))), 'is_backup');
      assert.equal(code(() => readEnvelope(Buffer.from(`DPRENOS2${'x'.repeat(99)}`))), 'newer');
      assert.equal(code(() => readEnvelope(encryptTransfer(new Uint8Array(3), PASSWORD, 1000))), 'corrupt'); // málo iterací
      const p = await all();
      assert.equal(code(() => unpackZip(packToZip(p), db.SCHEMA_VERSION - 1)), 'newer');
      p.records.clients[0].data.name = 'Podvržené';
      assert.equal(code(() => unpackZip(packToZip(p), db.SCHEMA_VERSION)), 'corrupt');
    }],
    ['bez poloh: v celém balíčku není žádná souřadnice, trasa ani GPS ve fotce; ostatní zůstane', async () => {
      const full = await all();
      const p = await pack({ scope: { kind: 'all' }, noLocations: true });
      assert.match(text(full), GPS); // kontrola, že by to test poznal
      assert.doesNotMatch(text(p), GPS);
      assert.doesNotMatch(text(p), /"(unknown_|from_|to_)?(latitude|longitude)":/);
      assert.equal(locationCount(p), 0);
      assert.deepEqual([p.routes, p.manifest.files.routes], [[], 0]);
      for (const r of Object.values(p.records).flat()) assert.deepEqual([r.geo, r.geoHash], [undefined, undefined]);
      assert.ok(p.manifest.omitted.places.includes('latitude'));
      // místa, časy, hodiny, stroje a km beze změny - i otisky
      for (const [table, rows] of Object.entries(p.records)) assert.deepEqual(rows.map((r) => [r.uuid, r.hash]), full.records[table].map((r) => [r.uuid, r.hash]), table);
      assert.ok(Number(p.records.trips[0].data.distance_m) > 0);
      assert.ok(names(p, 'places').includes('Stavba A'));
      assert.equal(stripJpegMetadata(JPEG).length, JPEG.length - 15);
      assert.deepEqual([...stripJpegMetadata(new Uint8Array([1, 2, 3]))], [1, 2, 3]);
    }],
    ['období: jen záznamy z období + to, na co odkazují', async () => {
      const p = await pack({ scope: { kind: 'period', from: '2026-12-01', to: '2026-12-05' }, noLocations: true });
      assert.deepEqual(p.records.day_work_records.map((r) => r.data.date), ['2026-12-01']);
      assert.deepEqual(names(p, 'orders'), []); // zakázka je jen dopočtená podle místa, v záznamu uložená není
      assert.deepEqual(names(p, 'places'), ['Stavba B']);
      assert.equal(p.records.visits.length, 0);
      assert.equal(p.records.day_notes.length, 0);
      const nov = await pack({ scope: { kind: 'period', from: '2026-11-01', to: '2026-11-02' }, noLocations: true });
      assert.deepEqual(names(nov, 'orders'), ['Zakázka A']); // přes podklad k faktuře
      assert.deepEqual(names(nov, 'clients'), ['Alfa s.r.o.']);
      assert.equal(nov.records.visits.length, 3);
      assert.equal(nov.records.photos.length, 1);
      assert.equal(nov.manifest.summary.days, 1);
    }],
    ['jedna zakázka: její práce (i automaticky přiřazená), faktury a výdaje, nic z jiné zakázky', async () => {
      const a = await pack({ scope: { kind: 'order', orderId: orderA }, noLocations: true });
      assert.deepEqual(a.records.day_work_records.map((r) => r.data.date).sort(), ['2026-11-02', '2026-11-03']);
      assert.deepEqual([names(a, 'orders'), names(a, 'clients'), a.records.invoices.length, a.records.order_expenses.length], [['Zakázka A'], ['Alfa s.r.o.'], 1, 1]);
      assert.doesNotMatch(JSON.stringify([a.records, a.manifest]), /Beta|Zakázka B|Stavba B/);
      assert.equal(a.manifest.scope.kind === 'order' && a.manifest.scope.orderName, 'Zakázka A');
      const b = await pack({ scope: { kind: 'order', orderId: orderB }, noLocations: true });
      assert.deepEqual(b.records.day_work_records.map((r) => r.data.date).sort(), ['2026-11-03', '2026-12-01']);
      assert.equal(b.records.invoices.length, 0);
    }],
    ['shrnutí po exportu a pořadí balíčků', async () => {
      const p = await pack({ scope: { kind: 'all' }, noLocations: true });
      assert.equal(summaryText(p.manifest), '3 dny, 2 zakázky, 1 faktura, 2 odběratelé, bez poloh');
      const s = { days: 46, orders: 3, invoices: 9, clients: 4 };
      assert.equal(summaryText({ summary: s, noLocations: true }), '46 dní, 3 zakázky, 9 faktur, 4 odběratelé, bez poloh');
      assert.equal(p.manifest.person.name, 'Žaneta Řezníčková');
      const next = await all();
      assert.equal(next.manifest.seq, p.manifest.seq + 1);
      assert.equal(next.manifest.deviceId, p.manifest.deviceId);
      assert.notEqual(next.manifest.packageId, p.manifest.packageId);
    }],
    ['rozhodování při slučování: celá tabulka pravidel', async () => {
      const v = (hash: string | null, geo: string | null = null) => (hash === null ? null : { hash, geo });
      const D = merge.DELETED;
      const cases: [string | null, string | null, string | null, string][] = [
        // moje, základ, balíček
        ['a', 'a', 'a', 'same'], ['b', 'a', 'b', 'same'], ['a', null, 'a', 'same'], [D, 'a', D, 'same'], [null, null, D, 'same'],
        [null, null, 'a', 'add'],
        ['a', 'a', 'b', 'take'], [D, D, 'a', 'take'],
        ['a', 'a', D, 'delete'],
        ['b', 'a', 'a', 'keep'], [D, 'a', 'a', 'keep'], ['b', 'a', null, 'keep'], ['a', 'a', null, 'keep'], ['b', D, D, 'keep'],
        ['b', 'a', 'c', 'conflict'], ['a', null, 'b', 'conflict'], [D, 'a', 'b', 'conflict'], ['b', 'a', D, 'conflict'], [D, null, 'a', 'conflict'],
        [null, 'a', 'b', 'conflict'], // zmizel beze stopy = smazaný
      ];
      for (const [local, base, incoming, want] of cases) assert.equal(merge.decide(v(local), v(base), v(incoming)), want, `${local}/${base}/${incoming}`);
      // přenos bez poloh není změna souřadnic; změna jen souřadnic je změna
      assert.equal(merge.decide(v('a', 'g'), v('a', 'g'), v('a')), 'same');
      assert.equal(merge.decide(v('a', 'g'), v('a', 'g'), v('a', 'h')), 'take');
    }],
    ['export a porovnání téhož balíčku = 0 změn; úprava, smazání a starší balíček', async () => {
      const p = await all();
      p.manifest.deviceId = 'b'.repeat(32); // jako by přišel z druhého zařízení
      const total = Object.values(p.records).flat().length + p.deleted.length;
      const zero = { same: total, add: 0, take: 0, delete: 0, keep: 0, conflict: 0 };
      assert.deepEqual(await merge.planImport(p), { older: false, counts: zero, changes: [] });
      const none = await pack({ scope: { kind: 'all' }, noLocations: true });
      none.manifest.deviceId = p.manifest.deviceId;
      assert.deepEqual((await merge.planImport(none)).counts, zero);

      // moje úprava po přenosu, který už druhá strana potvrdila (má základ)
      const note = p.records.day_notes[0];
      await sql.runAsync('INSERT INTO sync_base VALUES (?, ?, ?, ?, ?, NULL)', [p.manifest.deviceId, p.manifest.branchId, 'day_notes', note.uuid, note.hash]);
      await db.setDayNote(note.uuid, 'Upraveno v telefonu');
      let plan = await merge.planImport(p);
      assert.deepEqual([plan.counts.keep, plan.counts.conflict], [1, 0]);
      // bez základu je stejná situace konflikt, nic se nepřepíše potichu
      await sql.runAsync('DELETE FROM sync_base');
      plan = await merge.planImport(p);
      assert.deepEqual(plan.changes, [{ table: 'day_notes', uuid: note.uuid, action: 'conflict' }]);
      await db.setDayNote(note.uuid, 'Pršelo');

      await sql.runAsync('INSERT INTO sync_peers (device_id, branch_id, last_seq) VALUES (?, ?, ?)', [p.manifest.deviceId, p.manifest.branchId, p.manifest.seq + 1]);
      plan = await merge.planImport(p);
      assert.deepEqual([plan.older, plan.changes.length], [true, 0]);
      await sql.runAsync('DELETE FROM sync_peers');
    }],
    ['CLI dprenos-inspect: hlavička a počty, špatné heslo a záloha skončí chybou', async () => {
      const path = `${dir}/ukazka.dprenos`;
      fs.writeFileSync(path, encryptTransfer(packToZip(await pack({ scope: { kind: 'all' }, noLocations: true })), PASSWORD));
      const out = describe(new Uint8Array(fs.readFileSync(path)), PASSWORD);
      assert.match(out, /Osoba +Žaneta Řezníčková/);
      assert.match(out, /Rozsah +všechna data/);
      assert.match(out, /Polohy +ne \(ověřeno/);
      assert.match(out, /zápisy práce +4/);
      const run = (file: string, heslo: string) =>
        spawnSync(process.execPath, [require.resolve('./dprenos-inspect'), file], { env: { ...process.env, DPRENOS_HESLO: heslo }, encoding: 'utf8' });
      const ok = run(path, PASSWORD);
      assert.equal(ok.status, 0, ok.stderr);
      assert.equal(ok.stdout.trim(), out.trim());
      const bad = run(path, 'špatné heslo 123');
      assert.deepEqual([bad.status, bad.stderr.trim()], [1, 'Chyba: Špatné heslo pro přenos.']);
      fs.writeFileSync(`${dir}/zaloha.dochazka`, `${BACKUP_MAGIC}${'x'.repeat(99)}`);
      assert.match(run(`${dir}/zaloha.dochazka`, PASSWORD).stderr, /Tohle je záloha, ne přenos/);
    }],
    ['migrace v12 -> nejnovější: záloha předem, data beze změny, stávající pobyty si nechají UUID', async () => {
      const path = await db.getDatabasePath();
      const before = await all();
      await db.closeDatabaseForRestore();
      const old = new DatabaseSync(path);
      // stav před v13: bez triggerů, sync tabulek a nových sloupců
      for (const e of SYNC_ENTITIES) for (const k of ['ins', 'upd', 'del', 'uuid']) for (const p of ['sync', 'log']) old.exec(`DROP TRIGGER IF EXISTS ${p}_${k}_${e.table}`);
      for (const t of ['sync_state', 'sync_deleted', 'sync_base', 'sync_peers', 'sync_imports', 'change_log']) old.exec(`DROP TABLE ${t}`);
      for (const t of ['photos', 'fuel_entries', 'day_notes', 'settings', 'invoice_batches', 'order_expenses']) old.exec(`ALTER TABLE ${t} DROP COLUMN updated_at`);
      old.exec('ALTER TABLE places DROP COLUMN coords_hidden; PRAGMA user_version = 12');
      old.close();
      await db.initDb();
      sql = await db.getDb();
      const backup = new DatabaseSync(`${dir}/dochazka-zaloha-pred-prenosem.db`);
      assert.equal((backup.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, 12);
      backup.close();
      assert.equal((await row<{ user_version: number }>('PRAGMA user_version')).user_version, db.SCHEMA_VERSION);
      const after = await all();
      for (const [t, rows] of Object.entries(before.records)) assert.deepEqual(after.records[t].map((r) => [r.uuid, r.hash]), rows.map((r) => [r.uuid, r.hash]), t);
      assert.match(after.manifest.deviceId, /^[0-9a-f]{32}$/);
      assert.equal(after.manifest.seq, 1);
      await db.setDayNote('2026-11-02', 'Pršelo'); // triggery zase běží
      assert.equal(await count('day_notes', "date = '2026-11-02' AND updated_at IS NOT NULL"), 1);
    }],
    ['obnova zálohy: totéž zařízení, nová větev, pořadí od začátku', async () => {
      const a = await db.getSyncState();
      await sql.execAsync(NEW_SYNC_BRANCH_SQL);
      const b = await db.getSyncState();
      assert.equal(b.deviceId, a.deviceId);
      assert.notEqual(b.branchId, a.branchId);
      assert.equal(b.exportSeq, 0);
    }],
    ['smazat všechna data: prázdné všechny tabulky, žádné stopy pro počítač, nové zařízení', async () => {
      const before = await db.getSyncState();
      await db.wipeAllData();
      const tables = (await sql.getAllAsync<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")).map((t) => t.name);
      const kept: Record<string, number> = { people: 1, work_categories: 3, machine_templates: 4, sync_state: 3 };
      for (const t of tables) assert.equal(await count(t), kept[t] ?? 0, t);
      const after = await db.getSyncState();
      assert.notEqual(after.deviceId, before.deviceId);
      assert.equal(fs.existsSync(`${dir}/dochazka-zaloha-pred-prenosem.db`), false);
      assert.equal(fs.readFileSync(await db.getDatabasePath()).includes('Alfa s.r.o.'), false);
      // appka jede dál a změny se zase hlídají
      const [fresh] = await db.listCategories();
      const placeId = await place('Nová', 1);
      const id = await db.addDayRecord({ date: '2026-12-10', categoryId: fresh.id, quantity: 8, unit: 'hour', rateKc: 400, surchargePct: 0, source: 'manual', placeId });
      await db.deleteDayRecord(id);
      assert.equal(await count('sync_deleted'), 1);
      assert.equal((await db.listCategories()).length, 3);
    }],
  ];
  void home;

  let failed = 0;
  for (const [name, fn] of tests) {
    try {
      await fn();
      console.log(`OK    ${name}`);
    } catch (err) {
      failed++;
      console.log(`FAIL  ${name}\n      ${((err as Error).stack ?? '').split('\n').slice(0, 25).join('\n      ')}`);
    }
  }
  console.log(`\n${tests.length - failed}/${tests.length} OK`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
