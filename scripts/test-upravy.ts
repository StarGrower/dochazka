// Testy Úprav 1–5 (PLAN_DESKTOP.md) nad skutečnou SQLite.
// Spuštění: npm run test:upravy
//
// Žádná skutečná data - vymyšlené údaje a souřadnice uprostřed Atlantiku.

import assert from 'node:assert/strict';
import * as fs from 'fs';

import { strFromU8, unzipSync } from 'fflate';

import { setDatabaseDriver, type Database } from '../packages/core/database';
import * as db from '../packages/core/db';
import * as invoices from '../packages/core/invoices';
import { deleteOrderWork, listOrderWork, saveOrderWork, type OrderWorkDraft } from '../packages/core/orderWork';
import { formatKc } from '../packages/core/format';
import * as calc from '../packages/core/invoiceCalc';
import { invoiceHtml } from '../packages/core/invoiceReport';
import { listLogbookTrips } from '../packages/core/logbook';
import * as entries from '../packages/core/orderEntries';
import * as items from '../packages/core/orderItems';
import { orderReportHtml, orderReportXlsx } from '../packages/core/orderReport';
import * as machines from '../packages/core/machines';
import * as orders from '../packages/core/orders';
import { collectOrdersReport, filterOrders, orderFilterChoices, ordersFileNames, ordersReportHtml, ordersReportXlsx, sheetNames, splitOrders, toggleAll, withOptions } from '../packages/core/ordersReport';
import { collectReport } from '../packages/core/report';
import { buildPackage, collectRecords, type ExportOptions } from '../packages/core/transferData';
import * as income from '../packages/core/sideIncome';
import { packToZip, summaryText, unpackZip, type TransferPackage } from '../packages/core/transferFormat';
import { buildPreview } from '../packages/core/transferPreview';
import { getMonthTripKm, getTripsForDay, omittedText } from '../packages/core/tripKind';
import { adoptPerson, applyImport, isPristine } from '../packages/core/transferImport';
import { compareWithPackage, planImport } from '../packages/core/transferMerge';
import { getIssuer } from '../packages/core/issuer';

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
async function send(from: string, to: string, o: ExportOptions = ALL): Promise<TransferPackage> {
  await on(from);
  const p = unpackZip(packToZip(await buildPackage(o)), db.SCHEMA_VERSION);
  await on(to);
  return p;
}
async function load(p: TransferPackage) {
  if (await isPristine()) await adoptPerson(p.manifest.person.uuid);
  return applyImport(p, {}, null);
}

async function main() {
  await on('telefon');
  const raw = async () => db.getDb();
  const [tatra, bagr, rucni] = await db.listCategories();
  for (const [c, hour] of [[bagr, 400], [rucni, 300]] as const) await db.updateCategory(c.id, { ...c, rates: { ...c.rates, hour } });
  await db.updateCategory(tatra.id, { ...tatra, rates: { ...tatra.rates, km: 20 }, defaultUnit: 'km' });
  const place = (name: string, i: number) => db.createPlace({ name, latitude: LAT + i * 0.01, longitude: LON, radiusM: 150, orderLabel: '', isHome: i === 0, isPrivate: false });
  const home = await place('Domov', 0);
  const siteA = await place('Stavba A', 1);
  const base = { clientId: null, status: 'running' as const, priceMode: 'rates' as const, fixedPriceKc: null, budgetKc: null, dateFrom: null, dateTo: null, note: '' };
  const orderA = await orders.saveOrder(null, { ...base, name: 'Zakázka A', placeIds: [siteA] });
  const orderB = await orders.saveOrder(null, { ...base, name: 'Zakázka B', placeIds: [] });
  const petr = await orders.savePerson({ name: 'Petr', rateHourKc: 250, rateDayKc: null, billable: true });
  const at = (d: number, h: number, m = 0) => new Date(2026, 10, d, h, m).toISOString();
  await (await raw()).runAsync("INSERT INTO visits (place_id, start_at, end_at, source) VALUES (?, ?, ?, 'clvisit')", [siteA, at(3, 7), at(3, 15)]);
  const draft = (o: Partial<OrderWorkDraft>): OrderWorkDraft => ({ date: '2026-11-03', categoryId: bagr.id, workerId: 1, timeFrom: '', timeTo: '', hours: null, note: '', ...o });
  const report = (from: string, to: string, o: object = {}) => collectReport({ from, to, placeIds: null, withPrices: true, withMap: false, detailed: true, signatureSvgPath: null, ...o });

  const tests: [string, () => Promise<void>][] = [
    ['práce bez polohy: hodiny i časy, kontrola vstupu', async () => {
      await assert.rejects(saveOrderWork(orderB, null, draft({ categoryId: null, hours: 2 })), /druh práce/);
      await assert.rejects(saveOrderWork(orderB, null, draft({})), /počet hodin/);
      await assert.rejects(saveOrderWork(orderB, null, draft({ timeFrom: '7:00', hours: 2 })), /od i do/);
      await assert.rejects(saveOrderWork(orderB, null, draft({ timeFrom: '7:00', timeTo: '25:00', hours: 2 })), /jako 7:00/);
      await assert.rejects(saveOrderWork(orderB, null, draft({ hours: 25 })), /24 hodin/);
      assert.equal((await listOrderWork(orderB)).length, 0);
      await saveOrderWork(orderB, null, draft({ timeFrom: '7:00', timeTo: '10:30', note: ' Výkop ' }));
      await saveOrderWork(orderB, null, draft({ date: '2026-11-04', categoryId: rucni.id, workerId: petr, hours: 4 }));
      const list = await listOrderWork(orderB);
      assert.deepEqual(list.map((r) => [r.date, r.quantity, r.rateKc, r.workerId, r.timeFrom, r.timeTo, r.note, r.placeId, r.noLocation]), [
        ['2026-11-04', 4, 250, petr, null, null, '', null, true],
        ['2026-11-03', 3.5, 400, 1, '07:00', '10:30', 'Výkop', null, true],
      ]);
    }],
    ['počítá se v zakázce, kalendáři, výkazu i výpisu prací; pobyt dne neodškrtne ani nepřejde do jiné zakázky', async () => {
      const d = (await orders.getOrderDetail(orderB))!;
      assert.deepEqual([d.stats.unbilledKc, d.stats.hours, d.stats.days.length], [2400, 7.5, 2]);
      assert.equal((await db.getMonthSummary(2026, 11))['2026-11-03'].hours, 3.5);
      const r = await report('2026-11-01', '2026-11-30');
      assert.deepEqual([r.totals.hour, r.totals.amountKc], [7.5, 2400]);
      assert.equal((await db.recordedPlacesForDate('2026-11-03')).size, 0);
      assert.equal((await orders.getOrderDetail(orderA))!.stats.unbilledKc, 0);
      const inv = await invoices.newInvoice(orderB);
      assert.deepEqual(inv.workLog!.map((w) => [w.date, w.work, w.worker, w.quantity]).sort(), [['2026-11-03', 'Bagr', 'Já', 3.5], ['2026-11-04', 'Ruční práce', 'Petr', 4]]);
      // smazaná zakázka: práce zůstane nepřiřazená, k zakázce dne se nepřidá
      const tmp = await orders.saveOrder(null, { ...base, name: 'Dočasná', placeIds: [] });
      await saveOrderWork(tmp, null, draft({ hours: 1 }));
      const [rec] = await listOrderWork(tmp);
      await orders.deleteOrder(tmp);
      assert.equal((await orders.effectiveOrders()).records.get(rec.id), null);
      await deleteOrderWork(rec);
    }],
    ['úprava drží cenu, dokud se nezmění den, práce nebo pracovník; s místem je to běžný zápis', async () => {
      const rec = (await listOrderWork(orderB))[1];
      await db.updateCategory(bagr.id, { ...bagr, rates: { ...bagr.rates, hour: 500 } });
      await saveOrderWork(orderB, rec, draft({ hours: 5, timeFrom: '', timeTo: '', note: 'oprava' }));
      let now = (await listOrderWork(orderB))[1];
      assert.deepEqual([now.quantity, now.rateKc, now.timeFrom, now.note], [5, 400, null, 'oprava']);
      await saveOrderWork(orderB, now, draft({ date: '2026-11-05', hours: 5 }));
      now = (await listOrderWork(orderB))[0];
      assert.deepEqual([now.date, now.rateKc], ['2026-11-05', 500]);
      await db.updateDayRecord(now.id, { quantity: 5, unit: 'hour', rateKc: 500, placeId: siteA });
      assert.equal((await db.getDayRecords('2026-11-05'))[0].noLocation, false);
      await db.deleteDayRecord(now.id);
    }],
    ['vyfakturovanou práci nejde změnit ani smazat', async () => {
      const order = (await orders.getOrder(orderB))!;
      const batch = await orders.createInvoiceBatch(order, 1000, '');
      const [rec] = await listOrderWork(orderB);
      await assert.rejects(saveOrderWork(orderB, rec, draft({ hours: 1 })), /nejde změnit/);
      await assert.rejects(deleteOrderWork(rec), /nejde smazat/);
      await orders.deleteInvoiceBatch((await orders.listInvoiceBatches(orderB)).find((b) => b.id === batch)!);
    }],
    ['přenos: příznak přijde na počítač a smazání zpátky; běžné zápisy mají stejný otisk jako před verzí 15', async () => {
      await db.addDayRecord({ date: '2026-11-03', categoryId: bagr.id, quantity: 8, unit: 'hour', rateKc: 400, surchargePct: 0, source: 'manual', placeId: siteA });
      const { records } = await collectRecords({ kind: 'all' }, true);
      assert.deepEqual(records.day_work_records.map((r) => 'no_location' in r.data).sort(), [false, true]);
      await load(await send('telefon', 'pocitac'));
      const order = (await orders.listOrders()).find((o) => o.name === 'Zakázka B')!;
      const [rec] = await listOrderWork(order.id);
      assert.deepEqual([rec.quantity, rec.noLocation], [4, true]);
      await saveOrderWork(order.id, null, { ...draft({ hours: 2 }), categoryId: rec.categoryId });
      await deleteOrderWork(rec);
      const back = await send('pocitac', 'telefon');
      assert.deepEqual((await planImport(back)).counts, { same: back.manifest.counts ? (await planImport(back)).counts.same : 0, add: 1, take: 0, delete: 1, keep: 0, conflict: 0 });
      await load(back);
      assert.deepEqual((await listOrderWork(orderB)).map((r) => r.quantity), [2]);
      // zápis, který na druhé straně místo dostal, o příznak přijde i tady
      const [mine] = await listOrderWork(orderB);
      await db.updateDayRecord(mine.id, { quantity: 2, unit: 'hour', rateKc: 300, placeId: siteA });
      await load(await send('telefon', 'pocitac'));
      assert.equal((await listOrderWork(order.id)).length, 0);
    }],
    ['soukromé jízdy: automatika, ruční volba má přednost, kalendář, výkaz a zakázka', async () => {
      await on('telefon');
      const shop = await place('Obchod', 5);
      const siteC = await place('Stavba C', 6); // pracovní místo bez zakázky
      const trip = async (d: number, h: number, from: number, to: number, km: number) =>
        (await (await raw()).runAsync('INSERT INTO trips (start_at, end_at, from_place_id, to_place_id, distance_m) VALUES (?, ?, ?, ?, ?)', [at(d, h), at(d, h, 30), from, to, km * 1000])).lastInsertRowId;
      const toOrder = await trip(10, 6, home, siteA, 10);
      const toShop = await trip(10, 18, home, shop, 40);
      const toWork = await trip(10, 7, home, siteC, 5);
      const kinds = async () => Object.fromEntries((await getTripsForDay('2026-11-10')).map((t) => [t.id, t.isPrivate]));
      assert.deepEqual(await kinds(), { [toOrder]: false, [toShop]: true, [toWork]: true });
      await db.addDayRecord({ date: '2026-11-10', categoryId: bagr.id, quantity: 3, unit: 'hour', rateKc: 400, surchargePct: 0, source: 'manual', placeId: siteC });
      assert.deepEqual(await kinds(), { [toOrder]: false, [toShop]: true, [toWork]: false });
      assert.equal((await getMonthTripKm(2026, 11))['2026-11-10'], 15);

      let r = await report('2026-11-10', '2026-11-10');
      assert.deepEqual([r.totals.tripKm, r.omitted, r.days[0].trips.length], [15, { count: 1, km: 40 }, 2]);
      assert.equal(omittedText({ count: 3, km: 84.2 }), 'Vynecháno: 3 soukromé jízdy, 84 km');
      assert.equal(omittedText(r.omitted), 'Vynecháno: 1 soukromá jízda, 40 km');
      r = await report('2026-11-10', '2026-11-10', { hidePrivateTrips: false });
      assert.deepEqual([r.totals.tripKm, r.omitted.count, r.days[0].trips.find((t) => t.isPrivate)!.km], [55, 0, 40]);

      const set = (id: number, privacy: 'auto' | 'private' | 'business') => db.updateTripUserFields(id, { kmOverride: null, privacy, vehicleCategoryId: null });
      const unbilled = async () => (await orders.getOrderDetail(orderA))!.stats.km;
      const before = await unbilled();
      await set(toShop, 'business');
      await set(toOrder, 'private');
      assert.deepEqual(await kinds(), { [toOrder]: true, [toShop]: false, [toWork]: false });
      assert.equal(await unbilled(), before - 10); // soukromá se neúčtuje
      assert.equal((await orders.effectiveOrders()).privateOrder.get(toOrder), orderA);
      assert.equal((await getMonthTripKm(2026, 11))['2026-11-10'], 45);
      await set(toOrder, 'auto');
      await set(toShop, 'auto');
      assert.deepEqual(await kinds(), { [toOrder]: false, [toShop]: true, [toWork]: false });

      // přiřazení k zakázce udělá z jízdy služební
      assert.equal((await orders.listUnassignedTrips()).find((t) => t.id === toShop)!.isPrivate, true);
      await orders.assignToOrder(orderB, { recordIds: [], tripIds: [toShop], expenseIds: [] });
      assert.equal((await kinds())[toShop], false);
    }],
    ['ruční volba jízdy projde přenosem a je v záznamu změn', async () => {
      const [t] = await getTripsForDay('2026-11-10');
      await db.updateTripUserFields(t.id, { kmOverride: null, privacy: 'business', vehicleCategoryId: null });
      assert.ok((await (await raw()).getAllAsync<{ changes_json: string }>("SELECT changes_json FROM change_log WHERE table_name = 'trips' ORDER BY id DESC LIMIT 1"))[0].changes_json.includes('"is_business":[0,1]'));
      const p = await send('telefon', 'pocitac');
      assert.equal(p.records.trips.filter((r) => 'is_business' in r.data).length, 1);
      await load(p);
      assert.equal((await getTripsForDay('2026-11-10'))[0].privacy, 'business');
      await db.updateTripUserFields((await getTripsForDay('2026-11-10'))[0].id, { kmOverride: null, privacy: 'auto', vehicleCategoryId: null });
      await load(await send('pocitac', 'telefon'));
      assert.equal((await getTripsForDay('2026-11-10'))[0].privacy, 'auto');
    }],
  ];

  tests.push(
    ['výkaz zakázek: dny a částky jako v detailu, souhrn, soukromé jízdy, pevná cena', async () => {
      await on('telefon');
      const o = { withPrices: true, withMap: false, detailed: true, withNotes: true, signatureSvgPath: null };
      const orderF = await orders.saveOrder(null, { ...base, name: 'Pevná', priceMode: 'fixed', fixedPriceKc: 50000, placeIds: [] });
      await saveOrderWork(orderF, null, draft({ date: '2026-11-12', hours: 2, note: 'Základy' }));
      const ids = [orderA, orderB, orderF];
      const r = await collectOrdersReport(ids, o);
      assert.deepEqual(r.parts.map((p) => p.order.id), ids);
      for (const p of r.parts) {
        const d = (await orders.getOrderDetail(p.order.id))!;
        assert.equal(Math.round(p.amountKc), Math.round(d.stats.billableKc));
        assert.equal(Math.round(p.data.totals.amountKc), Math.round(d.stats.ratesTotalKc));
        assert.equal(p.data.totals.hour, d.stats.hours);
        assert.deepEqual([p.from, p.to], [d.firstDate, d.lastDate]);
        assert.deepEqual(p.data.days.map((x) => x.date), d.stats.days.map((x) => x.date).sort());
        for (const x of p.data.days) assert.equal(Math.round(x.amountKc), Math.round(d.stats.days.find((y) => y.date === x.date)!.amountKc));
      }
      assert.deepEqual([r.parts[2].fixed, r.parts[2].amountKc, r.parts[2].data.days[0].note], [true, 50000, 'Základy']);

      const settings = await db.getSettings();
      const html = await ordersReportHtml(r, settings);
      assert.equal((html.match(/page-break-before:always/g) ?? []).length, 2);
      assert.ok(html.indexOf('>Zakázka A<') < html.indexOf('>Zakázka B<') && html.includes('Souhrn zakázek'));
      assert.ok(!(await ordersReportHtml(withOptions(r, { withPrices: false }), settings)).includes('Kč'));
      const single = splitOrders(r);
      assert.equal(single.length, 3);
      assert.ok(!(await ordersReportHtml(single[1], settings)).includes('Souhrn zakázek'));

      // ručně soukromá jízda zakázky: vynechaná, nebo vidět bez ceny
      const t = (await getTripsForDay('2026-11-10')).find((x) => x.toPlaceId === siteA)!;
      const km = (await collectOrdersReport([orderA], o)).parts[0].data.totals;
      await db.updateTripUserFields(t.id, { kmOverride: null, privacy: 'private', vehicleCategoryId: null });
      const hidden = await collectOrdersReport([orderA], o);
      assert.deepEqual([hidden.omitted, hidden.parts[0].data.totals.tripKm], [{ count: 1, km: 10 }, km.tripKm - 10]);
      const shown = await collectOrdersReport([orderA], { ...o, hidePrivateTrips: false });
      assert.deepEqual([shown.omitted.count, shown.parts[0].data.totals.tripKm], [0, km.tripKm]);
      assert.equal(Math.round(shown.parts[0].data.totals.amountKc), Math.round(km.amountKc - 200));
      await db.updateTripUserFields(t.id, { kmOverride: null, privacy: 'auto', vehicleCategoryId: null });
    }],
    ['výkaz zakázek: Excel má list pro každou a Souhrn, názvy souborů a výběr', async () => {
      const r = await collectOrdersReport([orderA, orderB], { withPrices: true, withMap: false, detailed: false, signatureSvgPath: null });
      const x = unzipSync(ordersReportXlsx(r));
      const names = [...strFromU8(x['xl/workbook.xml']).matchAll(/sheet name="([^"]*)"/g)].map((m) => m[1]);
      assert.deepEqual(names, ['Zakázka A', 'Zakázka B', 'Souhrn']);
      // součet řádků listu = částka v řádku Celkem
      const rows = [...strFromU8(x['xl/worksheets/sheet1.xml']).matchAll(/<row[^>]*>(.*?)<\/row>/g)].map((m) => Number(/<c r="L\d+"[^>]*><v>([^<]*)/.exec(m[1])?.[1] ?? 0));
      assert.ok(Math.abs(rows.slice(0, -1).reduce((a, b) => a + b, 0) - rows[rows.length - 1]) < 0.05 && rows[rows.length - 1] > 0);
      const long = 'Rekonstrukce: dům / garáž a příjezdová cesta';
      const safe = sheetNames([long, long, 'Souhrn', "'"]);
      assert.ok(safe.every((n) => n.length <= 31 && !/[:\\/?*[\]]/.test(n)) && new Set(safe).size === 4 && !safe.includes('Souhrn'));
      const same = { ...r, parts: [r.parts[0], r.parts[0]] };
      assert.deepEqual(ordersFileNames(splitOrders(same)), ['Zakazka-Zakazka-A', 'Zakazka-Zakazka-A-2']);
      const list = await orders.listOrders();
      assert.deepEqual(filterOrders(list, { clientId: null, status: 'paid' }), []);
      assert.deepEqual(orderFilterChoices(list), { clients: [], statuses: ['running'] });
      assert.deepEqual(toggleAll([99, orderA], list.slice(0, 1), true), [99, orderA, list[0].id]);
      assert.deepEqual(toggleAll([99, orderA], list, false), [99]);
    }]
  );

  tests.push(
    ['rozklik zakázky: součet záznamů sedí s každým řádkem, i s filtrem osoby', async () => {
      await on('telefon');
      const addTrip = async (d: number, h: number, from: number, to: number, km: number, driver = 1) =>
        (await (await raw()).runAsync('INSERT INTO trips (start_at, end_at, from_place_id, to_place_id, distance_m, vehicle_category_id, driver_id) VALUES (?, ?, ?, ?, ?, ?, ?)', [at(d, h), at(d, h, 20), from, to, km * 1000, tatra.id, driver])).lastInsertRowId;
      const site = await place('Rybník', 20);
      const id = await orders.saveOrder(null, { ...base, name: 'Rozklik', placeIds: [site] });
      const rec = (date: string, categoryId: number, quantity: number, unit: 'hour' | 'day' | 'km', rateKc: number, o: object = {}) => db.addDayRecord({ date, categoryId, quantity, unit, rateKc, surchargePct: 0, source: 'manual', placeId: site, ...o });
      await rec('2026-11-24', tatra.id, 7.35, 'hour', 900, { timeFrom: '07:00', timeTo: '14:21' });
      await rec('2026-11-25', tatra.id, 8, 'hour', 900, { surchargePct: 25 });
      const kmRec = await rec('2026-11-25', tatra.id, 16, 'km', 36);
      await rec('2026-11-25', rucni.id, 3.33, 'hour', 250, { workerId: petr });
      await saveOrderWork(id, null, draft({ date: '2026-11-26', categoryId: rucni.id, hours: 2 }));
      await (await raw()).runAsync("INSERT INTO visits (place_id, start_at, end_at, source) VALUES (?, ?, ?, 'clvisit')", [site, at(25, 7), at(25, 15)]);
      const inWork = await addTrip(25, 6, home, site, 15.9);
      await db.setTripsWorkRecord([inWork], kmRec);
      const own = await addTrip(26, 6, home, site, 12.345);
      await addTrip(26, 16, site, home, 12.345, petr);
      await orders.addExpense(id, { date: '2026-11-25', amountKc: 1234.5, description: 'štěrk', category: 'material' });
      await machines.saveFuelEntry({ categoryId: tatra.id, fueledAt: at(24, 5), liters: 100, priceTotalKc: 3500, pricePerL: 35, fuelType: 'diesel', fullTank: true, counterValue: null, counterPhotoId: null, receiptPhotoId: null, latitude: null, longitude: null, payment: 'own_card', source: 'pump', note: '' });

      const near = (a: number, b: number, what: string) => assert.ok(Math.abs(a - b) < 1e-6, `${what}: ${a} a ${b}`);
      for (const worker of [null, 1, petr]) {
        const d = (await orders.getOrderDetail(id, worker))!;
        const get = async (item: string) => (await items.getOrderItem(id, item, worker))!;
        for (const l of d.stats.lines) {
          const i = await get(items.itemOfCategory(l.categoryId));
          near(items.itemTotals(i).amountKc, l.amountKc, l.name);
          assert.deepEqual([i.totalKc, i.quantityLabel, i.name], [l.amountKc, l.quantityLabel, l.name]);
        }
        const km = await get(items.ITEM_KM);
        near(items.itemTotals(km).amountKc, d.stats.kmAmountKc, 'km');
        near(km.rows.reduce((s, r) => s + r.quantity!, 0), d.stats.km, 'počet km');
        for (const p of d.stats.people) near((await get(items.itemOfPerson(p.id))).rows.reduce((s, r) => s + (r.unit === 'hour' ? r.quantity! : 0), 0), p.hours, p.name);
        near((await get(items.ITEM_EXPENSES)).rows.reduce((s, r) => s + r.amountKc!, 0), -d.stats.expensesKc, 'výdaje');
        near(d.fuelParts.reduce((s, p) => s + p.kc, 0), d.stats.fuelCostKc, 'palivo');
      }
      const t = (await items.getOrderItem(id, items.itemOfCategory(tatra.id)))!;
      const plain = (x: string) => x.replace(/\u00A0/g, ' ');
      assert.equal(plain(items.itemSummary(t)), `Tatra · 15,4 h + 16 km = ${plain(formatKc(7.35 * 900 + 8 * 900 * 1.25 + 16 * 36))}`);
      assert.deepEqual(t.calc.map(plain), ['7,35 h × 900 Kč/h = 6 615 Kč', '8 h × 900 Kč/h + 25 % = 9 000 Kč', '16 km × 36 Kč/km = 576 Kč']);
      const kmRow = t.rows.find((r) => r.unit === 'km')!;
      assert.deepEqual(kmRow.trips.map((x) => [x.id, x.date, x.from, x.to, x.publicFrom]), [[inWork, '2026-11-25', 'Domov', 'Rybník', 'soukromé místo']]);
      assert.ok(items.kmMismatch(kmRow)?.includes('15,9 km'));
      assert.deepEqual(t.rows.filter((r) => r.unit === 'hour').map((r) => [r.time, r.place]), [['7:00–14:21', 'Rybník'], ['7:00–15:00', 'Rybník']]); // druhý čas z pobytu
      const trips = (await items.getOrderItem(id, items.ITEM_KM))!;
      assert.deepEqual(trips.rows.map((r) => [r.who, r.what, r.why]), [['Já', 'Tatra', 'cesta na místo zakázky'], ['Petr', 'Tatra', 'cesta z místa zakázky']]);
      assert.equal(trips.rows[0].id, own);
      const hand = (await items.getOrderItem(id, items.itemOfCategory(rucni.id)))!;
      assert.deepEqual(hand.rows.map((r) => [r.who, r.noLocation]), [['Petr', false], ['Já', true]]);

      // soubor: soukromé místo se neprozradí, součet sedí, bez cen nejsou Kč
      const settings = await db.getSettings();
      const o = { withPrices: true, withNotes: false, dayOrder: 'asc' as const };
      for (const i of [t, trips]) {
        const html = items.orderItemHtml(i, settings, o);
        const files = unzipSync(items.orderItemXlsx(i, o));
        assert.ok(!html.includes('Domov') && html.includes('soukromé místo') && html.includes(formatKc(i.totalKc)));
        assert.ok(!Object.values(files).some((f) => strFromU8(f).includes('Domov')));
        assert.ok(!items.orderItemHtml(i, settings, { ...o, withPrices: false }).includes('Kč'));
      }
      assert.equal(items.orderItemFileName(t), 'Zakazka-Rozklik-Tatra');
      assert.equal((await items.getOrderItem(id, items.itemOfCategory(bagr.id)))!.rows.length, 0);
      assert.equal(await items.getOrderItem(99999, items.ITEM_KM), null);
    }]
  );

  // --- ruční jízdy, nákupy a vlastní položky ---
  const text = (x: string) => x.replace(/ /g, ' ');
  const trip = (o: Partial<entries.ManualTripDraft> = {}): entries.ManualTripDraft => ({ date: '2026-12-03', from: 'Sklad', to: 'Pískovna', km: 30, vehicleId: tatra.id, driverId: 1, isPrivate: false, note: 'pro písek', ...o });
  const purchase = (o: Partial<entries.PurchaseDraft> = {}): entries.PurchaseDraft => ({ ...entries.newPurchaseDraft('2026-12-04', 10), description: 'Roura', shop: 'Stavebniny U Mostu', docNumber: 'D-77', amountKc: 1000, ...o });
  const item = (o: Partial<entries.ItemDraft> = {}): entries.ItemDraft => ({ ...entries.newItemDraft(), description: 'Písek', quantity: 3, unit: 't', unitPriceKc: 450.5, ...o });
  let extra = 0; // zakázka podle ceníku
  let kmRate = 0;
  let hourRate = 0; // bagr, dřívější testy ceník mění
  const stats = async (id: number, worker: number | null = null) => (await orders.getOrderDetail(id, worker))!.stats;
  tests.push(
    ['ruční jízda, nákup a položka: součty zakázky, náklady, filtr osoby a kontrola vstupu', async () => {
      await on('telefon');
      extra = await orders.saveOrder(null, { ...base, name: 'Přípojka', placeIds: [] });
      kmRate = (await db.listCategories()).find((c) => c.id === tatra.id)!.rates.km;
      hourRate = (await db.listCategories()).find((c) => c.id === bagr.id)!.rates.hour;
      await assert.rejects(entries.saveManualTrip(extra, null, trip({ km: 0 })), /km/);
      await assert.rejects(entries.saveManualTrip(extra, null, trip({ to: ' ' })), /odkud a kam/);
      await assert.rejects(entries.savePurchase(extra, null, purchase({ amountKc: null })), /částku/);
      await assert.rejects(entries.savePurchase(extra, null, purchase({ description: '' })), /co se koupilo/);
      await assert.rejects(entries.saveCustomItem(extra, null, item({ quantity: null })), /množství/);
      await saveOrderWork(extra, null, draft({ date: '2026-12-03', hours: 2 }));
      await entries.saveManualTrip(extra, null, trip());
      await entries.saveManualTrip(extra, null, trip({ date: '2026-12-05', to: 'Chata', km: 99, isPrivate: true }));
      await entries.savePurchase(extra, null, purchase());
      await entries.savePurchase(extra, null, purchase({ description: 'Svačina', amountKc: 200, rebill: false }));
      await entries.saveCustomItem(extra, null, item());
      const s = await stats(extra);
      const total = 2 * hourRate + 30 * kmRate + 1100 + 1351.5;
      assert.deepEqual([s.km, s.kmAmountKc, s.purchasesKc, s.expensesKc, s.items.length], [30, 30 * kmRate, 1100, 1200, 1]);
      assert.ok(Math.abs(s.billableKc - total) < 1e-6 && Math.abs(s.unbilledKc - total) < 1e-6 && Math.abs(s.resultKc - (total - 1200)) < 1e-6);
      const mine = await stats(extra, 1);
      assert.deepEqual([mine.km, mine.purchasesKc, mine.expensesKc, mine.items.length], [30, 0, 0, 0]);
      assert.equal((await stats(extra, petr)).km, 0);
      const e = await entries.listOrderEntries(extra);
      assert.deepEqual([e.work.length, e.trips.length, e.expenses.length, e.items.length, e.trash.length], [1, 2, 2, 1, 0]);
      const summary = (await orders.listOrderSummaries()).find((o) => o.order.id === extra)!;
      assert.ok(Math.abs(summary.unbilledKc - total) < 1e-6);
    }],
    ['rozklik nákupů, položky a ruční jízdy; soubory bez přirážky a obchodu', async () => {
      const get = async (i: string) => (await items.getOrderItem(extra, i))!;
      const s = await stats(extra);
      const bought = await get(items.ITEM_PURCHASES);
      assert.deepEqual([bought.rows.length, items.itemTotals(bought).amountKc, bought.totalKc], [1, 1100, s.purchasesKc]);
      assert.equal(text(items.rowRate(bought.rows[0])), '1 000 Kč + 10 %');
      const own = await get(items.itemOfCustom(s.items[0].id));
      assert.deepEqual([items.itemTotals(own).amountKc, text(items.itemSummary(own))], [1351.5, `Písek · 3 t = ${text(formatKc(1351.5))}`]);
      const km = await get(items.ITEM_KM);
      assert.deepEqual(km.rows.map((r) => [r.trip!.from, r.trip!.to, r.trip!.manual, r.time, r.why, r.note]), [['Sklad', 'Pískovna', true, '', 'ruční jízda', 'pro písek']]);
      const cost = await get(items.ITEM_EXPENSES);
      assert.equal(items.itemTotals(cost).amountKc, -1200);
      const settings = await db.getSettings();
      const o = { withPrices: true, withNotes: false, dayOrder: 'asc' as const };
      const html = items.orderItemHtml(bought, settings, o) + Object.values(unzipSync(items.orderItemXlsx(bought, o))).map((f) => strFromU8(f)).join('');
      assert.ok(html.includes('Roura') && !/10 %|U Mostu|přirážka/.test(html));
      const d = (await orders.getOrderDetail(extra))!;
      const client = orderReportHtml(d, 'client', settings, null);
      assert.ok(client.includes('Materiál a nákupy') && client.includes('Písek') && !/U Mostu|Svačina/.test(client));
      assert.ok(/U Mostu/.test(orderReportHtml(d, 'internal', settings, null)));
      assert.ok(strFromU8(unzipSync(orderReportXlsx(d, 'client'))['xl/worksheets/sheet1.xml']).includes('Nákup: Roura'));
      const r = await collectOrdersReport([extra], { withPrices: true, withMap: false, detailed: true, signatureSvgPath: null });
      const whole = await ordersReportHtml(r, settings);
      assert.ok(whole.includes('Sklad → Pískovna ruční jízda') && /Nákupy.*Roura.*Položky.*Písek/s.test(whole) && !/U Mostu|Svačina|Chata/.test(whole) && whole.includes(formatKc(d.stats.billableKc)));
      const rows = [...strFromU8(unzipSync(ordersReportXlsx(r))['xl/worksheets/sheet1.xml']).matchAll(/<row[^>]*>(.*?)<\/row>/g)].map((m) => Number(/<c r="L\d+"[^>]*><v>([^<]*)/.exec(m[1])?.[1] ?? 0));
      assert.ok(Math.abs(rows[rows.length - 1] - d.stats.billableKc) < 0.01);
      const period = await report('2026-12-03', '2026-12-03');
      assert.deepEqual(period.days[0].trips.map((t) => [t.fromName, t.from, t.manual]), [['Sklad', '', true]]);
      const book = (await listLogbookTrips()).filter((t) => t.isManual);
      assert.deepEqual(book.map((t) => [t.fromLabel, t.toLabel, t.km]).sort(), [['Sklad', 'Chata', 99], ['Sklad', 'Pískovna', 30]]);
    }],
    ['ruční jízdu nezmění přepočet pobytů ani dopočet po silnici', async () => {
      const ids = (await entries.listManualTrips(extra)).map((t) => t.id);
      const none = (list: { id: number }[]) => assert.ok(!list.some((t) => ids.includes(t.id)));
      none(await db.listTripsForReconcile(null));
      none(await db.listUnloggedTrips('2027-01-01T00:00:00.000Z'));
      none(await db.listTripsNeedingRoad(1000));
      await db.updateTripUserFields(ids[0], { kmOverride: null, privacy: 'private', vehicleCategoryId: tatra.id });
      assert.equal((await entries.listManualTrips(extra)).find((t) => t.id === ids[0])!.km, 99);
    }],
    ['úprava, koš a obnovení všech typů', async () => {
      const before = await entries.listOrderEntries(extra);
      const s = await stats(extra);
      await deleteOrderWork(before.work[0]);
      await entries.deleteEntry('trip', before.trips.find((t) => !t.isPrivate)!.id);
      for (const e of before.expenses) await entries.deleteEntry('purchase', e.id);
      await entries.deleteEntry('item', before.items[0].id);
      const gone = await entries.listOrderEntries(extra);
      assert.deepEqual([gone.work.length, gone.trips.length, gone.expenses.length, gone.items.length, gone.trash.length], [0, 1, 0, 0, 5]);
      assert.equal((await stats(extra)).billableKc, 0);
      for (const t of gone.trash) await entries.restoreEntry(extra, t);
      assert.equal((await entries.listOrderEntries(extra)).trash.length, 0);
      assert.deepEqual(await stats(extra), s);
      const now = await entries.listOrderEntries(extra);
      const t = now.trips.find((x) => !x.isPrivate)!;
      await entries.saveManualTrip(extra, t, { ...entries.tripDraftOf(t), km: 40 });
      assert.equal((await stats(extra)).km, 40);
      await entries.saveManualTrip(extra, { ...t, km: 40 }, entries.tripDraftOf(t));
      const log = await (await raw()).getAllAsync<{ table_name: string; title: string; action: string }>("SELECT table_name, title, action FROM change_log WHERE table_name IN ('trips', 'order_items', 'order_expenses')");
      assert.ok(log.some((l) => l.table_name === 'trips' && l.title === 'Sklad → Pískovna') && log.some((l) => l.table_name === 'order_items' && l.title === 'Písek'));
    }],
    ['přenos: nové záznamy dojdou celé, export zakázky je má také', async () => {
      const p = await send('telefon', 'pocitac');
      await load(p);
      const id = (await orders.listOrders()).find((o) => o.name === 'Přípojka')!.id;
      const e = await entries.listOrderEntries(id);
      assert.deepEqual([e.work.length, e.trips.length, e.expenses.length, e.items.length], [1, 2, 2, 1]);
      const roura = e.expenses.find((x) => x.description === 'Roura')!;
      assert.deepEqual([roura.shop, roura.docNumber, roura.paidBy, roura.rebill, roura.markupPct], ['Stavebniny U Mostu', 'D-77', 1, true, 10]);
      assert.ok(Math.abs((await stats(id)).billableKc - (2 * hourRate + 30 * kmRate + 1100 + 1351.5)) < 1e-6);
      await on('telefon');
      const part = await buildPackage({ scope: { kind: 'order', orderId: extra }, noLocations: true });
      assert.deepEqual([part.records.order_items.length, part.records.order_expenses.length, part.records.trips.filter((t) => t.data.is_manual === 1).length], [1, 2, 1]);
    }],
    ['faktura: předvyplní práci, km, nákupy a položky; výpis má části; vystavení a zrušení', async () => {
      await on('telefon');
      const inv = await invoices.newInvoice(extra);
      const s = await stats(extra);
      assert.deepEqual(inv.items.map((i) => i.name).sort(), ['Bagr', 'Doprava', 'Materiál a nákupy', 'Písek']);
      assert.ok(Math.abs(inv.totalKc - s.unbilledKc) < 0.01);
      assert.equal(inv.items.find((i) => i.name === 'Materiál a nákupy')!.description, 'Roura');
      const bought = inv.workExtras!.purchases;
      assert.equal(calc.purchasesSplit(inv.items, bought), false);
      const split = calc.switchPurchases(inv.items, bought, true)!;
      assert.deepEqual([split.some((i) => i.name === 'Roura'), calc.purchasesSplit(split, bought), calc.invoiceTotal(split)], [true, true, inv.totalKc]);
      assert.equal(calc.switchPurchases(inv.items.map((i) => ({ ...i, unitPriceKc: 1 })), bought, true), null);
      assert.deepEqual(calc.missingExtras(inv.items, inv.workExtras), []);
      assert.deepEqual(calc.missingExtras(split, inv.workExtras), []);
      assert.deepEqual(calc.missingExtras([], inv.workExtras).map((i) => i.name), ['Roura', 'Písek']);
      const html = text(invoiceHtml({ ...inv, withWorkLog: true }, { mode: 'print' }));
      assert.ok(/class="sec".*Práce.*Jízdy.*Doprava · Sklad → Pískovna.*Nákupy.*Roura.*Položky.*Písek/s.test(html) && !/U Mostu|Svačina|D-77/.test(html));

      // hodinová položka patří k odpracovaným hodinám
      const hours = { purchases: [], items: [{ date: null, name: 'Dozor', quantity: 2, unit: 'h', unitPriceKc: 500, amountKc: 1000 }] };
      const bill = [...inv.items, ...calc.customInvoiceItems(hours.items)];
      assert.equal(calc.hoursMismatch(bill, inv.workLog, [], hours), null);
      assert.equal(calc.remainderFor(bill.slice(0, -1), inv.workLog, [], hours)!.hours, 2);

      const issued = await invoices.issueInvoice({ ...inv, client: { name: 'Odběratel', address: '', ico: '', dic: '' } });
      assert.deepEqual([(await stats(extra)).unbilledKc, issued.workExtras!.purchases.length], [0, 1]);
      const e = await entries.listOrderEntries(extra);
      const roura = e.expenses.find((x) => x.rebill)!;
      const lunch = e.expenses.find((x) => !x.rebill)!;
      await assert.rejects(entries.savePurchase(extra, roura, entries.purchaseDraftOf(roura)), /Vyfakturovan/);
      await assert.rejects(entries.deleteEntry('purchase', roura.id), /Vyfakturovan/);
      await assert.rejects(entries.deleteEntry('item', e.items[0].id), /Vyfakturovan/);
      await assert.rejects(entries.deleteEntry('trip', e.trips.find((t) => t.invoiced)!.id), /Vyfakturovan/);
      // výdaj přepnutý na přeúčtování je k fakturaci
      await entries.savePurchase(extra, lunch, { ...entries.purchaseDraftOf(lunch), rebill: true });
      assert.equal((await stats(extra)).unbilledKc, 200);
      await entries.savePurchase(extra, (await entries.listOrderEntries(extra)).expenses.find((x) => x.id === lunch.id)!, { ...entries.purchaseDraftOf(lunch), rebill: false });
      await orders.deleteInvoiceBatch((await orders.getOrderDetail(extra))!.batches[0]);
      assert.ok(Math.abs((await stats(extra)).unbilledKc - s.unbilledKc) < 1e-6);
    }],
    ['pevná cena: nákupy a položky se přičítají; volba rozepsání; smazaná zakázka', async () => {
      const id = await orders.saveOrder(null, { ...base, name: 'Pevná', priceMode: 'fixed', fixedPriceKc: 50000, placeIds: [] });
      await saveOrderWork(id, null, draft({ date: '2026-12-08', hours: 5 }));
      await entries.savePurchase(id, null, purchase({ markupPct: 0 }));
      await entries.savePurchase(id, null, purchase({ markupPct: 0, description: 'Koleno', amountKc: 500 }));
      await entries.saveCustomItem(id, null, item({ description: 'Odvoz suti', quantity: 1, unit: 'paušál', unitPriceKc: 2000 }));
      const s = await stats(id);
      assert.deepEqual([s.billableKc, s.unbilledKc, s.ratesTotalKc], [53500, 53500, 5 * hourRate + 3500]);
      await db.updateSettings({ invoicePurchasesSplit: true });
      const inv = await invoices.newInvoice(id);
      await db.updateSettings({ invoicePurchasesSplit: false });
      assert.deepEqual(inv.items.map((i) => [i.name, i.unitPriceKc]), [['Pevná', 50000], ['Roura', 1000], ['Koleno', 500], ['Odvoz suti', 2000]]);
      await orders.deleteOrder(id);
      assert.deepEqual([(await orders.listOrphanExpenses()).length, (await orders.listOrphanItems()).length], [2, 1]);
      const ids = { recordIds: [], tripIds: [], expenseIds: (await orders.listOrphanExpenses()).map((x) => x.id), itemIds: (await orders.listOrphanItems()).map((x) => x.id) };
      await orders.assignToOrder(orderB, ids);
      assert.deepEqual([(await stats(orderB)).purchasesKc, (await stats(orderB)).items.length], [1500, 1]);
      for (const x of ids.expenseIds) await entries.deleteEntry('purchase', x);
      for (const x of ids.itemIds) await entries.deleteEntry('item', x);
    }],
    ['migrace v17 -> v18: záloha předem, staré výdaje zůstanou jen nákladem', async () => {
      await on('stare');
      const id = await orders.saveOrder(null, { ...base, name: 'Stará', placeIds: [] });
      await orders.addExpense(id, { date: '2026-12-01', amountKc: 700, description: 'Nafta', category: 'other' });
      const hash = async () => (await collectRecords({ kind: 'all' }, false)).records.order_expenses.map((r) => r.hash);
      const before = await hash();
      const sql = await raw();
      for (const t of ['trips', 'order_expenses', 'order_items', 'invoices']) for (const p of ['sync', 'log']) for (const k of ['ins', 'upd', 'del', 'uuid']) await sql.execAsync(`DROP TRIGGER IF EXISTS ${p}_${k}_${t}`);
      for (const [t, cols] of [['trips', 'is_manual from_text to_text'], ['order_expenses', 'shop doc_number paid_by note rebill markup_pct'], ['invoices', 'work_extras_json']]) for (const c of cols.split(' ')) await sql.execAsync(`ALTER TABLE ${t} DROP COLUMN ${c}`);
      await sql.execAsync('DROP TABLE order_items; DROP TABLE order_trash; PRAGMA user_version = 17');
      await db.closeDatabaseForRestore();
      await db.initDb();
      assert.ok(fs.existsSync(`${root}/stare/dochazka-zaloha-pred-polozkami-zakazek.db`));
      assert.deepEqual(await hash(), before);
      const s = await stats(id);
      assert.deepEqual([s.expensesKc, s.purchasesKc, s.billableKc], [700, 0, 0]);
      await entries.saveCustomItem(id, null, item());
      const i = (await entries.listOrderEntries(id)).items[0];
      await entries.deleteEntry('item', i.id);
      assert.ok((await (await raw()).getAllAsync("SELECT 1 FROM change_log WHERE table_name = 'order_items'")).length >= 2);
    }]
  );

  const WITH: ExportOptions = { ...ALL, sideIncomes: true };
  const year = 2026;
  const add = (o: Partial<income.SideIncomeDraft>) => income.saveSideIncome(null, { ...income.newSideIncome('2026-11-20'), amountKc: 1000, payer: 'Soused Novák', work: 'Sekání zahrady', ...o });
  const seenIncomes = async () => (await income.listSideIncomes(year)).map((i) => i.amountKc).sort((a, b) => a - b);
  tests.push(
    ['příležitostné příjmy: záznam, roční součet a hranice', async () => {
      await on('telefon');
      await assert.rejects(add({ amountKc: 0 }), /částku/);
      await assert.rejects(add({ date: '2026-02-30' }), /datum/);
      await add({ amountKc: 20000.5 });
      await add({ amountKc: 4499.5, payment: 'account' });
      await add({ date: '2025-12-31', amountKc: 900 });
      const y = await income.getSideIncomeYear(year);
      assert.deepEqual([y.totalKc, y.items.length, y.years.includes(2025)], [24500, 2, true]);
      const text = (t: string) => t.replace(/\u00A0/g, ' ');
      assert.equal(text(income.limitState(24500, 30000, 2026, 2026).text), 'Letos 24 500 Kč z 30 000 Kč');
      assert.deepEqual([23999, 24000, 30000, 30001].map((t) => income.limitState(t, 30000, 2026, 2026).level), ['ok', 'near', 'near', 'over']);
      assert.equal(income.limitState(30001, 30000, 2026, 2026).warning, 'Příjmy nad hranici se uvádějí v daňovém přiznání.');
      assert.equal(text(income.incomeKc(20000.5)), '20 000,50 Kč');
      assert.equal(await income.sideIncomeTotal(2025), 900);
      const html = income.receiptHtml({ ...y.items[0], payer: '<b>Novák</b>' }, { profileName: 'Jan Vzorný', profileAddress: '' });
      assert.ok(html.includes('&lt;b&gt;Novák') && !/IČO|DIČ|QR|[Ff]aktur/.test(html));
    }],
    ['příležitostné příjmy nejsou ve výkazech, zakázkách, kalendáři ani v záznamu změn', async () => {
      const r = await report('2026-11-20', '2026-11-20');
      assert.equal(r.days.length, 0);
      assert.equal((await db.getMonthSummary(2026, 11))['2026-11-20'], undefined);
      assert.equal((await (await raw()).getAllAsync("SELECT 1 FROM change_log WHERE table_name = 'side_incomes' OR changes_json LIKE '%Novák%'")).length, 0);
      assert.ok(!(await orders.listOrderSummaries()).some((o) => o.unbilledKc === 24500));
    }],
    ['balíček bez volby o příjmech mlčí úplně, ani část dat je nikdy nemá', async () => {
      await db.updateSettings({ sideIncomeEnabled: true, sideIncomeLimitKc: 31000 });
      await income.deleteSideIncome((await income.listSideIncomes(2025))[0].id);
      await load(await send('telefon', 'pocitac', WITH));
      assert.deepEqual(await seenIncomes(), [4499.5, 20000.5]);
      assert.deepEqual([(await db.getSettings()).sideIncomeLimitKc, (await db.getSettings()).sideIncomeEnabled], [31000, false]);
      for (const from of ['telefon', 'pocitac']) {
        await on(from);
        for (const o of [ALL, { ...WITH, scope: { kind: 'period', from: '2026-01-01', to: '2026-12-31' } }, { ...WITH, scope: { kind: 'order', orderId: (await orders.listOrders())[0].id } }] as ExportOptions[]) {
          const p = await buildPackage(o);
          assert.ok(!/side_income|Novák|Sekání|sideIncomes/.test(JSON.stringify({ ...p, files: Object.keys(p.files) })), `${from} ${o.scope.kind}`);
          assert.ok(!Object.keys(unzipSync(packToZip(p))).some((n) => n.includes('side')));
        }
      }
      assert.ok(/včetně příležitostných příjmů/.test(summaryText((await buildPackage(WITH)).manifest)));
    }],
    ['příležitostné příjmy mezi mými zařízeními: úpravy oběma směry i s balíčky bez nich mezi tím', async () => {
      await on('pocitac');
      const edit = async (from: number, to: number) => {
        const i = (await income.listSideIncomes(year)).find((x) => x.amountKc === from)!;
        await income.saveSideIncome(i.id, { ...i, amountKc: to });
      };
      await edit(4499.5, 5000);
      const p = await send('pocitac', 'telefon', WITH);
      const view = buildPreview(await compareWithPackage(p), p, await getIssuer());
      assert.deepEqual(view.changes.filter((c) => c.kind === 'Příležitostný příjem').map((c) => [c.action, c.theirs!.headline, c.theirs!.details.length]), [['take', 'Příležitostný příjem', 0]]);
      await load(p);
      assert.deepEqual(await seenIncomes(), [5000, 20000.5]);
      await load(await send('telefon', 'pocitac')); // bez příjmů: nic se neztratí
      assert.deepEqual(await seenIncomes(), [5000, 20000.5]);
      await on('telefon');
      await edit(5000, 6000);
      await income.deleteSideIncome((await income.listSideIncomes(year)).find((x) => x.amountKc === 20000.5)!.id);
      const back = await send('telefon', 'pocitac', WITH);
      assert.equal((await planImport(back)).counts.conflict, 0);
      await load(back);
      assert.deepEqual(await seenIncomes(), [6000]);
      // obě strany jinak = rozhodne člověk
      await edit(6000, 6100);
      await on('telefon');
      await edit(6000, 6200);
      const clash = await send('telefon', 'pocitac', WITH);
      assert.equal((await planImport(clash)).counts.conflict, 1);
    }],
    ['příjmy do databáze jiné osoby načíst nejdou; smazání všech dat je smaže; starší databáze se převede', async () => {
      const p = await send('telefon', 'cizi', WITH);
      await add({ amountKc: 77, payer: 'Cizí' });
      assert.equal(await isPristine(), false);
      await assert.rejects(applyImport(p, {}, null), /jiné osobě/);
      assert.deepEqual(await seenIncomes(), [77]);
      await db.wipeAllData();
      assert.deepEqual(await seenIncomes(), []);
      // databáze verze 16 (bez tabulky i triggerů)
      const sql = await raw();
      await sql.execAsync('DROP TABLE side_incomes; PRAGMA user_version = 16');
      await db.closeDatabaseForRestore();
      await db.initDb();
      await add({ amountKc: 5 });
      const [i] = await income.listSideIncomes(year);
      await income.deleteSideIncome(i.id);
      assert.equal((await (await raw()).getAllAsync("SELECT 1 FROM sync_deleted WHERE table_name = 'side_incomes'")).length, 1);
      assert.ok(fs.existsSync(`${root}/cizi/dochazka-zaloha-pred-prilezitostnymi-prijmy.db`));
    }]
  );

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
