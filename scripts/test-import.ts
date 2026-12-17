// Testy importu .dprenos: "telefon" a "počítač" jako dvě oddělené SQLite
// databáze, mezi nimi skutečné zašifrované balíčky.
// Spuštění: npm run test:import
//
// Žádná skutečná data - vymyšlené údaje a souřadnice uprostřed Atlantiku.

import assert from 'node:assert/strict';
import * as fs from 'fs';

import { setDatabaseDriver, type Database } from '../packages/core/database';
import { listChanges, setDeviceKind } from '../packages/core/changeLog';
import { dayDraft, hoursBetween, isDayChanged, saveDay } from '../packages/core/dayEdit';
import * as db from '../packages/core/db';
import * as tripKind from '../packages/core/tripKind';
import * as invoices from '../packages/core/invoices';
import { getIssuer, issuerAfterRollback, takeOverIssuing } from '../packages/core/issuer';
import * as orders from '../packages/core/orders';
import { buildPackage, collectRecords, confirmHandOver, type ExportOptions } from '../packages/core/transferData';
import { packToZip, unpackZip, type TransferPackage } from '../packages/core/transferFormat';
import { adoptPerson, applyImport, isPristine, lastImport, personUuid, type ConflictChoice } from '../packages/core/transferImport';
import { compareWithPackage, planImport } from '../packages/core/transferMerge';
import { buildPreview } from '../packages/core/transferPreview';
import { decryptTransfer, encryptTransfer } from './dprenos-crypto';

/* eslint-disable-next-line @typescript-eslint/no-require-imports */
const sqlite = require('expo-sqlite') as { openDatabaseAsync(name: string): Promise<Database>; deleteDatabaseAsync(name: string): Promise<void> };

const root = process.env.TEST_DB_DIR as string;
fs.rmSync(root, { recursive: true, force: true });

const LAT = 31.4159265;
const LON = -41.2718281;
let device = 'telefon';
setDatabaseDriver({ open: (name) => sqlite.openDatabaseAsync(`${device}/${name}`), remove: (name) => sqlite.deleteDatabaseAsync(`${device}/${name}`) });

async function on(name: string): Promise<void> {
  if (fs.existsSync(`${root}/${device}/dochazka.db`)) await db.closeDatabaseForRestore();
  device = name;
  fs.mkdirSync(`${root}/${name}`, { recursive: true });
  await db.initDb();
}

const ALL: ExportOptions = { scope: { kind: 'all' }, noLocations: false };
// Balíček projde celou cestou: ZIP, šifra, soubor, zpátky. (Méně iterací
// nejde, formát je odmítne - proto se šifruje jen jednou za test.)
const plain = (p: TransferPackage) => unpackZip(packToZip(p), db.SCHEMA_VERSION);
async function fromPhone(o: ExportOptions = ALL): Promise<TransferPackage> {
  await on('telefon');
  const p = plain(await buildPackage(o));
  await on('pocitac');
  return p;
}
async function load(p: TransferPackage, choice: ConflictChoice | null = null) {
  if (await isPristine()) await adoptPerson(p.manifest.person.uuid);
  const choices: Record<string, ConflictChoice> = {};
  if (choice) for (const c of (await planImport(p)).changes) if (c.action === 'conflict') choices[`${c.table}/${c.uuid}`] = choice;
  return applyImport(p, choices, null);
}
const sql = async () => db.getDb();
const all = async <T>(query: string, params: (string | number | null)[] = []) => (await sql()).getAllAsync<T>(query, params);
const count = async (table: string, where = '1=1') => (await all<{ c: number }>(`SELECT COUNT(*) as c FROM ${table} WHERE ${where}`))[0].c;
// Stav databáze bez místních čísel: otisky všech záznamů i s polohami + trasy.
async function state(withGeo = true) {
  const { records } = await collectRecords({ kind: 'all' }, withGeo);
  const out: Record<string, string> = {};
  for (const [t, rows] of Object.entries(records)) for (const r of rows) out[`${t}/${r.uuid}`] = `${r.hash} ${r.geoHash ?? ''} ${r.updatedAt}`;
  if (withGeo) for (const r of await all<{ uuid: string; c: number }>('SELECT t.uuid, COUNT(*) as c FROM route_points p JOIN trips t ON t.id = p.trip_id GROUP BY t.uuid')) out[`trasa/${r.uuid}`] = String(r.c);
  return out;
}
const onPhone = async <T>(fn: () => Promise<T>): Promise<T> => {
  await on('telefon');
  const r = await fn();
  return r;
};

async function main() {
  // --- telefon s vymyšlenými daty ---
  await on('telefon');
  await db.updateSettings({ profileName: 'Žaneta Řezníčková' });
  const [tatra, bagr] = await db.listCategories();
  await db.updateSettings({ defaultCategoryIds: [bagr.id, tatra.id] });
  const place = (name: string, i: number) => db.createPlace({ name, latitude: LAT + i * 0.01, longitude: LON, radiusM: 150, orderLabel: '', isHome: i === 0, isPrivate: false });
  const home = await place('Domov', 0);
  const site = await place('Stavba A', 1);
  const client = await orders.saveClient({ name: 'Alfa s.r.o.', ico: '12345678', dic: '', address: 'Ulice 1', note: '' });
  const order = await orders.saveOrder(null, { name: 'Zakázka A', clientId: client, status: 'running', priceMode: 'rates', fixedPriceKc: null, budgetKc: null, dateFrom: null, dateTo: null, note: '', placeIds: [site] });
  const work = (date: string, quantity = 8, placeId: number | null = site) =>
    db.addDayRecord({ date, categoryId: bagr.id, quantity, unit: 'hour', rateKc: 400, surchargePct: 0, source: 'manual', placeId });
  const first = await work('2026-11-02', 8.5);
  await work('2026-11-03', 7);
  const later = await work('2026-12-01', 6);
  await orders.setRecordOrder(later, -1); // ručně bez zakázky
  await db.setDayNote('2026-11-02', 'Pršelo');
  await db.setPlaceSuggestionLock(site, bagr.id, 'hour', true);
  await orders.addExpense(order, { date: '2026-11-02', amountKc: 500, description: 'Písek', category: 'material' });
  const raw = await sql();
  const at = (d: number, h: number, m = 0) => new Date(2026, 10, d, h, m).toISOString();
  await raw.runAsync("INSERT INTO visits (place_id, start_at, end_at, source) VALUES (?, ?, ?, 'clvisit')", [site, at(2, 7), at(2, 15)]);
  const trip = (await raw.runAsync('INSERT INTO trips (start_at, end_at, from_place_id, to_place_id, from_latitude, from_longitude, to_latitude, to_longitude, distance_m, vehicle_category_id, work_record_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 18000, ?, ?)', [at(2, 6), at(2, 6, 30), home, site, LAT, LON, LAT + 0.01, LON, tatra.id, first])).lastInsertRowId;
  await raw.runAsync('UPDATE day_work_records SET trip_id = ? WHERE id = ?', [trip, first]); // kruhový odkaz
  for (let i = 0; i < 250; i++) await raw.runAsync('INSERT INTO route_points (trip_id, timestamp, latitude, longitude, accuracy_m) VALUES (?, ?, ?, ?, 5)', [trip, new Date(Date.parse(at(2, 6)) + i * 5000).toISOString(), LAT + i * 0.00004, LON]);
  const photo = Buffer.from(Uint8Array.from([0xff, 0xd8, 0xff, 0xda, 0, 2, 9, 8, 7, 0xff, 0xd9])).toString('base64');
  await raw.runAsync('INSERT INTO photos (data, width, height) VALUES (?, 10, 10)', [photo]);
  await raw.runAsync("INSERT INTO fuel_entries (category_id, fueled_at, liters, receipt_photo_id) VALUES (?, ?, 50, 1)", [tatra.id, at(2, 12)]);
  const issued = await invoices.issueInvoice({ ...(await invoices.newInvoice(order)), issueDate: '2026-11-30' });
  const [version] = await invoices.listInvoiceVersions(issued.id!);
  await invoices.setVersionPdf(version.id, new Uint8Array([37, 80, 68, 70]));
  await invoices.addInvoiceReminder(issued.id!, 'Prosím o úhradu', true, false);

  const tests: [string, () => Promise<void>][] = [
    ['první načtení (přes zašifrovaný soubor): počítač má totéž co telefon, nic navíc', async () => {
      await on('telefon');
      const file = encryptTransfer(packToZip(await buildPackage(ALL)), 'Příliš žluťoučký kůň');
      const phone = await state();
      const month = await db.getMonthSummary(2026, 11);
      const km = await tripKind.getMonthTripKm(2026, 11);
      const unbilled = (await orders.listOrderSummaries()).map((o) => [o.order.name, o.unbilledKc]);
      await on('pocitac');
      // ať se místní čísla v počítači liší od telefonu
      for (const t of ['places', 'trips', 'orders', 'clients', 'day_work_records', 'invoices']) await (await sql()).runAsync('INSERT INTO sqlite_sequence (name, seq) VALUES (?, 1000)', [t]);
      const p = unpackZip(decryptTransfer(file, 'Příliš žluťoučký kůň'), db.SCHEMA_VERSION);
      await adoptPerson(p.manifest.person.uuid);
      const preview = buildPreview(await compareWithPackage(p), p, await getIssuer());
      assert.deepEqual([preview.newDays, preview.changed, preview.deleted, preview.conflicts.length], [3, 0, 0, 0]);
      await applyImport(p, {}, 'zaloha.db');
      assert.deepEqual(await state(), phone);
      assert.equal(await personUuid(), p.manifest.person.uuid);
      assert.equal(await count('work_categories'), 3); // ne 6
      assert.deepEqual(await db.getMonthSummary(2026, 11), month);
      assert.equal(month['2026-11-02'].hours + month['2026-11-03'].hours, 15.5);
      assert.deepEqual(await tripKind.getMonthTripKm(2026, 11), km);
      assert.deepEqual((await orders.listOrderSummaries()).map((o) => [o.order.name, o.unbilledKc]), unbilled);
      assert.equal((await lastImport())?.backupPath, 'zaloha.db');
    }],
    ['odkazy vedou na správné řádky, i když jsou místní čísla jiná', async () => {
      const rec = (await db.getDayRecords('2026-11-02'))[0];
      const [visit] = await db.getVisitsForDay('2026-11-02');
      const [t] = await tripKind.getTripsForDay('2026-11-02');
      assert.ok(rec.placeId! > 1000 && t.id > 1000);
      assert.deepEqual([rec.categoryName, visit.placeName, t.workRecordId], ['Bagr', 'Stavba A', rec.id]);
      assert.equal((await db.getDayRecords('2026-12-01'))[0].orderId, -1);
      assert.deepEqual((await db.getSettings()).defaultCategoryIds, (await all<{ id: number }>("SELECT id FROM work_categories WHERE name IN ('Bagr', 'Tatra') ORDER BY name")).map((c) => c.id));
      const [inv] = await invoices.listInvoices();
      assert.equal(inv.orderId, (await orders.listOrders())[0].id);
      const [v] = await invoices.listInvoiceVersions(inv.id!);
      assert.equal((await invoices.getVersionInvoice(v.id))!.orderId, inv.orderId);
      assert.deepEqual([...(await invoices.getVersionPdf(v.id))!], [37, 80, 68, 70]);
      assert.equal((await invoices.listInvoiceReminders(inv.id!)).length, 1);
      assert.equal((await all<{ data: string }>('SELECT data FROM photos'))[0].data, photo);
      assert.equal((await db.listRoutePointsForTrips([t.id])).get(t.id)!.length, 250);
    }],
    ['tentýž i nový balíček beze změn = 0 změn, nic se nezdvojí', async () => {
      const p = await fromPhone();
      const before = await state();
      for (let i = 0; i < 3; i++) assert.deepEqual((await load(p)).changes, []);
      assert.deepEqual((await load(await fromPhone())).changes, []);
      assert.deepEqual(await state(), before);
    }],
    ['změna, smazání a nový den z telefonu se převezmou', async () => {
      await on('telefon');
      await db.setDayNote('2026-11-02', 'Pršelo celý den');
      await db.deleteDayRecord((await db.getDayRecords('2026-11-03'))[0].id);
      await work('2026-11-04', 5);
      const p = await fromPhone();
      const preview = buildPreview(await compareWithPackage(p), p, await getIssuer());
      assert.deepEqual([preview.newDays, preview.changed, preview.deleted, preview.conflicts.length], [1, 1, 1, 0]);
      const note = preview.changes.find((c) => c.kind === 'Poznámka ke dni')!;
      assert.deepEqual([note.mine!.headline, note.theirs!.headline], ['Pršelo', 'Pršelo celý den']);
      await load(p);
      assert.deepEqual(await state(), await onPhone(state));
      await on('pocitac');
      assert.equal((await db.getDayRecords('2026-11-03')).length, 0);
      assert.equal(await count('sync_deleted', "table_name = 'day_work_records'"), 1);
      assert.equal(await count('sync_state', "key = 'triggers_off'"), 0);
    }],
    ['starší balíček po novějším nic nepřepíše', async () => {
      const old = await fromPhone();
      await on('telefon');
      await db.setDayNote('2026-11-02', 'Novější poznámka');
      await load(await fromPhone());
      const before = await state();
      const plan = await load(old);
      assert.deepEqual([plan.older, plan.changes.length], [true, 0]);
      assert.deepEqual(await state(), before);
    }],
    ['úprava na obou stranách = rozdíl; bez volby se nezapíše nic', async () => {
      await on('pocitac');
      await db.setDayNote('2026-11-02', 'Z počítače');
      await on('telefon');
      await db.setDayNote('2026-11-02', 'Z telefonu');
      await work('2026-11-05', 4);
      const p = await fromPhone();
      const before = await state();
      const preview = buildPreview(await compareWithPackage(p), p, await getIssuer());
      assert.deepEqual([preview.conflicts.length, preview.conflicts[0].mine!.headline, preview.conflicts[0].theirs!.headline], [1, 'Z počítače', 'Z telefonu']);
      await assert.rejects(applyImport(p, {}, null), /není vybraná verze/);
      assert.deepEqual(await state(), before);

      // moje verze: zůstane, zbytek se načte, příště už to rozdíl není
      await load(p, 'mine');
      assert.equal(await db.getDayNote('2026-11-02'), 'Z počítače');
      assert.equal((await db.getDayRecords('2026-11-05')).length, 1);
      const again = await planImport(p);
      assert.deepEqual([again.counts.keep, again.changes.length], [1, 0]);

      // telefon ji znovu změní: zase rozdíl, teď platí telefon
      await on('telefon');
      await db.setDayNote('2026-11-02', 'Z telefonu podruhé');
      const p2 = await fromPhone();
      assert.equal((await planImport(p2)).counts.conflict, 1);
      await load(p2, 'theirs');
      assert.equal(await db.getDayNote('2026-11-02'), 'Z telefonu podruhé');
      assert.deepEqual((await planImport(p2)).changes, []);
    }],
    ['smazáno tady, upraveno v telefonu = rozdíl, obnoví se jen po volbě', async () => {
      await on('pocitac');
      await db.deleteDayRecord((await db.getDayRecords('2026-11-05'))[0].id);
      await on('telefon');
      const rec = (await db.getDayRecords('2026-11-05'))[0];
      await db.updateDayRecord(rec.id, { quantity: 4.5, unit: 'hour', rateKc: 400 });
      const p = await fromPhone();
      const preview = buildPreview(await compareWithPackage(p), p, await getIssuer());
      assert.deepEqual([preview.conflicts.length, preview.conflicts[0].mine], [1, null]);
      await load(p, 'theirs');
      assert.equal((await db.getDayRecords('2026-11-05'))[0].quantity, 4.5);
      assert.deepEqual(await state(), await onPhone(state));
    }],
    ['chyba uprostřed zápisu: nezmění se nic', async () => {
      await on('telefon');
      await work('2026-11-06', 3);
      const p = await fromPhone();
      const before = await state();
      const bad = plain(p);
      bad.records.day_work_records.slice(-1)[0].data.category_id = 'neznámý stroj';
      await assert.rejects(load(bad));
      assert.deepEqual(await state(), before);
      assert.equal(await count('sync_state', "key = 'triggers_off'"), 0);
      await load(p);
    }],
    ['balíček jiné osoby se do profilu nenačte', async () => {
      const p = await fromPhone();
      p.manifest.person.uuid = 'f'.repeat(32);
      await assert.rejects(applyImport(p, {}, null), /jiné osobě/);
      await assert.rejects(adoptPerson('f'.repeat(32)), /obsahuje data/);
    }],
    ['bez poloh, potom s polohami: souřadnice se doplní; zpátky bez poloh je nesmaže', async () => {
      const pc2 = async (o: ExportOptions) => {
        const p = await fromPhone(o);
        await on('pocitac2');
        return p;
      };
      const none = await pc2({ ...ALL, noLocations: true });
      await load(none);
      assert.equal(await count('places', 'coords_hidden = 1 AND latitude = 0'), 2);
      assert.equal(await count('route_points'), 0);
      assert.deepEqual((await load(none)).changes, []);
      // 0, 0 není poloha - ven nejde
      assert.ok((await collectRecords({ kind: 'all' }, true)).records.places.every((r) => r.geo === undefined));
      const full = await pc2(ALL);
      assert.equal((await planImport(full)).counts.conflict, 0);
      await load(full);
      assert.equal(await count('places', 'coords_hidden = 1'), 0);
      const phone = await onPhone(state);
      await on('pocitac2');
      assert.deepEqual(await state(), phone);
      assert.deepEqual((await load(await pc2({ ...ALL, noLocations: true }))).changes, []);
      assert.deepEqual(await state(), phone);
    }],
    ['nejdřív jen období, potom všechno: odkazy mimo období se doplní bez falešných rozdílů', async () => {
      const pc3 = async (o: ExportOptions) => {
        const p = await fromPhone(o);
        await on('pocitac3');
        return p;
      };
      const part = await pc3({ scope: { kind: 'period', from: '2026-12-01', to: '2026-12-31' }, noLocations: false });
      await load(part);
      assert.equal(await count('day_work_records'), 1);
      assert.deepEqual((await load(part)).changes, []);
      const orderOnly = await pc3({ scope: { kind: 'order', orderId: order }, noLocations: false });
      await load(orderOnly);
      assert.deepEqual((await load(orderOnly)).changes, []);
      const full = await pc3(ALL);
      assert.equal((await planImport(full)).counts.conflict, 0);
      await load(full);
      const phone = await onPhone(state);
      await on('pocitac3');
      assert.deepEqual(await state(), phone);
    }],
    ['náhodné úpravy v telefonu, 25 kol: po každém načtení je počítač stejný', async () => {
      let seed = 20261216;
      const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
      for (let round = 0; round < 25; round++) {
        await on('telefon');
        for (let i = 0; i < 4; i++) {
          const day = `2026-10-${String(1 + rnd(28)).padStart(2, '0')}`;
          const recs = await db.getDayRecords(day);
          const kind = rnd(5);
          if (kind === 0 && recs[0]) await db.deleteDayRecord(recs[0].id);
          else if (kind === 1 && recs[0]) await db.updateDayRecord(recs[0].id, { quantity: 1 + rnd(9), unit: 'hour', rateKc: 400 });
          else if (kind === 2) await db.setDayNote(day, `poznámka ${round}`);
          else if (kind === 3) await orders.saveOrder(order, { ...(await orders.getOrder(order))!, note: `n${round}`, placeIds: rnd(2) ? [site] : [site, home] });
          else await work(day, 1 + rnd(9));
        }
        const p = await fromPhone(round % 5 === 4 ? { scope: { kind: 'period', from: '2026-10-01', to: '2026-10-15' }, noLocations: false } : ALL);
        const plan = await planImport(p);
        assert.equal(plan.counts.conflict, 0, `kolo ${round}`);
        await load(p);
        assert.deepEqual((await planImport(p)).changes, [], `kolo ${round}`);
        if (round % 5 === 4) continue;
        const phone = await onPhone(state);
        await on('pocitac');
        assert.deepEqual(await state(), phone, `kolo ${round}`);
      }
    }],
    ['záznam změn: kdo, co a předchozí hodnota; v přenosu se jen doplňuje', async () => {
      const text = (e: Awaited<ReturnType<typeof listChanges>>[number]) => `${e.who} ${e.action} ${e.kind} ${e.title}: ${e.lines.map((l) => `${l.label} ${l.before ?? '–'}>${l.after ?? '–'}`).join(', ')}`;
      const day = '2026-09-07';
      const dayLog = async () => (await listChanges({ day, limit: 50 })).map(text);
      await on('telefon');
      const id = await work(day, 8);
      await db.updateDayRecord(id, { categoryId: tatra.id, quantity: 7.5, unit: 'hour', rateKc: 400 });
      await orders.setRecordOrder(id, -1);
      await db.setDayNote(day, 'Pršelo');
      await db.setDayNote(day, 'Pršelo'); // beze změny = nic
      const raw2 = await sql();
      const visit = (await raw2.runAsync("INSERT INTO visits (place_id, start_at, end_at, source) VALUES (?, ?, ?, 'clvisit')", [site, '2026-09-07T05:00:00.000Z', '2026-09-07T13:00:00.000Z'])).lastInsertRowId;
      await raw2.runAsync('UPDATE visits SET end_at = ? WHERE id = ?', ['2026-09-07T13:05:00.000Z', visit]); // přepočet = nic
      await db.updateVisitTimes(visit, '2026-09-07T05:30:00.000Z', '2026-09-07T13:05:00.000Z');
      const log = await dayLog();
      assert.equal(log.length, 5);
      assert.match(log[4], /^telefon insert Zápis práce Bagr: .*Množství –>8, .*Místo –>Stavba A/);
      assert.equal(log[3], 'telefon update Zápis práce Tatra: Práce Bagr>Tatra, Množství 8>7,5');
      assert.equal(log[2], 'telefon update Zápis práce Tatra: Zakázka –>bez zakázky');
      assert.equal(log[1], 'telefon insert Poznámka ke dni : Poznámka –>Pršelo');
      assert.match(log[0], /^telefon update Pobyt Stavba A: Začátek .*>.*$/);

      const p = await fromPhone();
      await load(p);
      assert.deepEqual(await dayLog(), log); // přesně to, co v telefonu, import se sám nezapisuje
      const total = await count('change_log');
      await load(p);
      assert.equal(await count('change_log'), total);
      await setDeviceKind('pocitac');
      await db.deleteDayRecord((await db.getDayRecords(day))[0].id);
      const last = (await dayLog())[0];
      assert.match(last, /^počítač delete Zápis práce Tatra: .*Množství 7,5>–/);
      const uuids = await all<{ uuid: string }>('SELECT uuid FROM change_log');
      assert.equal(new Set(uuids.map((x) => x.uuid)).size, uuids.length);
      assert.ok(!JSON.stringify(p.changes).includes('31.4')); // žádné souřadnice
    }],
    ['úprava dne na počítači: všechno najednou, chyba nezapíše nic, vyfakturované nejde změnit', async () => {
      const day = '2026-09-08';
      await on('telefon');
      const id = await work(day, 8);
      const gone = await work(day, 2);
      const visit = (await (await sql()).runAsync("INSERT INTO visits (place_id, start_at, end_at, source) VALUES (?, ?, ?, 'clvisit')", [site, new Date(2026, 8, 8, 7).toISOString(), new Date(2026, 8, 8, 15).toISOString()])).lastInsertRowId;
      const context = { settings: await db.getSettings(), categories: await db.listCategories(true), people: await orders.listPeople(true) };
      const open = async (d = day) => dayDraft(await db.getDayRecords(d), await db.getVisitsForDay(d), await tripKind.getTripsForDay(d), await db.getDayNote(d));
      const before = await state();
      const d = await open();
      assert.equal(isDayChanged(d, ''), false);
      await saveDay(day, d, '', context);
      assert.deepEqual(await state(), before); // beze změn se nezapisuje nic

      const [a, b] = d.records;
      assert.deepEqual([a.original!.id, d.visits[0].from, d.visits[0].to], [id, '07:00', '15:00']);
      const bad = { ...d, records: [{ ...a, quantity: 5 }, b], visits: [{ ...d.visits[0], to: '06:00' }] };
      await assert.rejects(saveDay(day, bad, '', context), /po čase od/);
      await assert.rejects(saveDay(day, { ...d, records: [{ ...a, quantity: null }] }, '', context), /doplň množství/);
      assert.deepEqual(await state(), before);

      const added = { ...a, key: 'n1', original: null, categoryId: tatra.id, quantity: 1.5, order: -1, timeFrom: '18:00', timeTo: '19:30', note: ' Úklid ' };
      await saveDay(day, { records: [{ ...a, quantity: 7, order }, { ...b, deleted: true }, added], visits: [{ ...d.visits[0], to: '14:30' }], trips: [], note: 'Mlha' }, '', context);
      const recs = await db.getDayRecords(day);
      assert.deepEqual(recs.map((r) => [r.categoryName, r.quantity, r.rateKc, r.orderId, r.note]), [['Bagr', 7, 400, order, ''], ['Tatra', 1.5, 0, -1, 'Úklid']]);
      assert.ok(!recs.some((r) => r.id === gone));
      const [v] = await db.getVisitsForDay(day);
      assert.deepEqual([v.id, new Date(v.endAt!).getHours(), v.source], [visit, 14, 'manual']);
      assert.equal(await db.getDayNote(day), 'Mlha');
      assert.equal(hoursBetween('22:00', '02:30', context.settings), 4.5);

      const billed = await open('2026-11-02');
      assert.ok(billed.records[0].original!.invoiceBatchId);
      await assert.rejects(saveDay('2026-11-02', { ...billed, records: [{ ...billed.records[0], quantity: 1 }] }, billed.note, context), /Vyfakturovaný/);
    }],
    ['tam a zpátky: úprava na počítači přijde do telefonu a zpět už je to 0 změn', async () => {
      const PC = 'pocitacB';
      const send = async (from: string, to: string, o: ExportOptions = ALL) => {
        await on(from);
        const p = plain(await buildPackage(o));
        await on(to);
        return p;
      };
      const same = async (a: string, b: string) => {
        await on(a);
        const x = await state();
        await on(b);
        assert.deepEqual(await state(), x);
      };
      // první přenos bez poloh: zpátky je nesmí smazat
      await load(await send('telefon', PC, { ...ALL, noLocations: true }));
      await setDeviceKind('pocitac');
      await db.setDayNote('2026-11-02', 'Doplněno na počítači');
      const visitId = (await db.getVisitsForDay('2026-11-02'))[0].id;
      const [v] = await db.getVisitsForDay('2026-11-02');
      await db.updateVisitTimes(visitId, v.startAt, new Date(Date.parse(v.endAt!) + 600_000).toISOString());
      await on('telefon');
      const places = await all('SELECT uuid, latitude, longitude, coords_hidden FROM places ORDER BY uuid');
      const trips = await all('SELECT uuid, from_latitude, to_longitude FROM trips ORDER BY uuid');
      const points = await count('route_points');
      const back = await send(PC, 'telefon');
      const plan = await planImport(back);
      assert.deepEqual(plan.changes.map((c) => `${c.table} ${c.action}`).sort(), ['day_notes take', 'visits take']);
      await load(back);
      assert.equal(await db.getDayNote('2026-11-02'), 'Doplněno na počítači');
      assert.ok((await listChanges({ day: '2026-11-02', limit: 5 })).some((c) => c.who === 'počítač'));
      assert.deepEqual(await all('SELECT uuid, latitude, longitude, coords_hidden FROM places ORDER BY uuid'), places);
      assert.deepEqual(await all('SELECT uuid, from_latitude, to_longitude FROM trips ORDER BY uuid'), trips);
      assert.equal(await count('route_points'), points);
      const again = await send('telefon', PC, { ...ALL, noLocations: true });
      assert.deepEqual((await planImport(again)).changes, []);
      await load(again);
      await load(await send('telefon', PC));
      await same('telefon', PC);

      // počítač pošle dvakrát po sobě, telefon mezitím nic
      await db.setDayNote('2026-11-02', 'druhá');
      await load(await send(PC, 'telefon'));
      await on(PC);
      await db.setDayNote('2026-11-02', 'třetí');
      let p = await send(PC, 'telefon');
      assert.deepEqual((await planImport(p)).counts.conflict, 0);
      await load(p);
      assert.equal(await db.getDayNote('2026-11-02'), 'třetí');
      // telefon vrátí starší znění: je to jeho úprava, ne starý stav
      await db.setDayNote('2026-11-02', 'druhá');
      await load(await send('telefon', PC));
      assert.equal(await db.getDayNote('2026-11-02'), 'druhá');

      // telefon vrátí text, který už kdysi poslal, a počítač ho mezitím
      // změní jinak: rozdíl, ne tichý přepis
      await db.setDayNote('2026-11-02', 'čtvrtá');
      await load(await send(PC, 'telefon'));
      await db.setDayNote('2026-11-02', 'druhá');
      await on(PC);
      await db.setDayNote('2026-11-02', 'pátá');
      p = await send(PC, 'telefon');
      assert.equal((await planImport(p)).counts.conflict, 1);
      await load(p, 'theirs');
      assert.deepEqual((await planImport(await send('telefon', PC))).changes, []);

      // vlastní balíček
      await on('telefon');
      const own = plain(await buildPackage(ALL));
      await assert.rejects(planImport(own), /vznikl na tomhle zařízení/);
    }],
    ['náhodné úpravy na obou stranách, 40 kol: nic se neztratí ani nepřepíše potichu', async () => {
      let seed = 4242;
      const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
      const names = ['telefon', 'pocitacB'];
      const transfer = async (from: string, to: string) => {
        await on(from);
        const p = plain(await buildPackage(ALL));
        await on(to);
        const { counts } = await planImport(p);
        assert.equal(counts.conflict, 0);
        await load(p);
        assert.deepEqual((await planImport(p)).changes, []);
      };
      for (let round = 0; round < 40; round++) {
        for (const [i, name] of names.entries()) {
          await on(name);
          // každá strana upravuje své dny, takže žádný rozdíl vzniknout nesmí
          const day = `2026-0${7 + i}-${String(1 + rnd(9)).padStart(2, '0')}`;
          const [first] = await db.getDayRecords(day);
          const kind = rnd(4);
          const [{ id: cat }] = await db.listCategories();
          if (kind === 0 && first) await db.deleteDayRecord(first.id);
          else if (kind === 1 && first) await db.updateDayRecord(first.id, { quantity: 1 + rnd(3), unit: 'hour', rateKc: 400 });
          else if (kind === 2) await db.setDayNote(day, `poznámka ${rnd(3)}`);
          else await db.addDayRecord({ date: day, categoryId: cat, quantity: 1 + rnd(9), unit: 'hour', rateKc: 400, surchargePct: 0, source: 'manual', placeId: null });
        }
        // směr a pořadí přenosů náhodně, někdy žádný
        const way = rnd(4);
        if (way === 1 || way === 3) await transfer(names[0], names[1]);
        if (way === 2 || way === 3) await transfer(names[1], names[0]);
      }
      await transfer(names[0], names[1]);
      await transfer(names[1], names[0]);
      const x = await state();
      await on(names[1]);
      assert.deepEqual(await state(), x);
    }],
    ['vystavování faktur: jen jedno zařízení, čísla pokračují, předání tam i zpátky', async () => {
      const PC = 'pocitacB';
      const client2 = { name: 'Beta s.r.o.', address: '', ico: '', dic: '' };
      const issue = async () => invoices.issueInvoice({ ...(await invoices.newInvoice(null)), issueDate: '2026-12-10', client: client2, items: [{ name: 'Práce', description: '', quantity: 1, unit: 'ks', unitPriceKc: 100 }] as never });
      const send = async (from: string, to: string, handOver: boolean) => {
        await on(from);
        const p = plain(await buildPackage({ ...ALL, handOver }));
        if (handOver) await confirmHandOver(p);
        await on(to);
        return p;
      };
      await on(PC);
      await assert.rejects(issue(), /druhé zařízení/);
      await on('telefon');
      const a = await issue();
      let p = await send('telefon', PC, true);
      await on('telefon');
      assert.equal((await getIssuer()).role, 'offered');
      await assert.rejects(issue(), /druhé zařízení/);
      await assert.rejects(invoices.startCorrection(a), /druhé zařízení/);
      await on(PC);
      assert.equal(buildPreview(await compareWithPackage(p), p, await getIssuer()).issuer, 'me');
      await load(p);
      const b = await issue();
      assert.equal(Number(b.number), Number(a.number) + 1);
      p = await send(PC, 'telefon', false);
      await load(p);
      assert.equal((await getIssuer()).role, 'other');
      assert.ok((await invoices.listInvoices()).some((i) => i.number === b.number));
      // zpátky na telefon
      p = await send(PC, 'telefon', true);
      await load(p);
      const c = await issue();
      assert.equal(Number(c.number), Number(a.number) + 2);
      await load(await send('telefon', PC, false));
      assert.equal((await getIssuer()).role, 'other');
      // ruční převzetí na počítači; starší zpráva z telefonu ho nezruší,
      // telefon po načtení vystavovat přestane
      const before = await send('telefon', PC, false);
      await takeOverIssuing();
      await load(before);
      assert.equal((await getIssuer()).role, 'me');
      const d = await issue();
      await on('telefon');
      const clash = await issue(); // telefon o převzetí ještě neví
      assert.equal(clash.number, d.number);
      p = await send(PC, 'telefon', false);
      const preview = buildPreview(await compareWithPackage(p), p, await getIssuer());
      assert.deepEqual([preview.duplicateNumbers, preview.issuer], [[d.number], 'other']);
      await load(p);
      await assert.rejects(issue(), /druhé zařízení/);
      assert.deepEqual(issuerAfterRollback({ role: 'other', term: 3 }, { role: 'me', term: 1 }), { role: 'other', term: 3 });
      assert.deepEqual(issuerAfterRollback({ role: 'me', term: 3 }, { role: 'other', term: 0 }), { role: 'other', term: 0 });
    }],
  ];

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