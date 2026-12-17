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
import * as items from '../packages/core/orderItems';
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
