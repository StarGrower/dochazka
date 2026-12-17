// Vymyšlené balíčky .dprenos na vyzkoušení počítačové appky bez telefonu:
//   npm run demo-dprenos        (výstup do private/demo, heslo "zkusebni heslo")
// 1-prvni, 2-zmeny (úprava, smazaný a nový den), 1b-bez-poloh a poškozený.

import * as fs from 'fs';

import * as db from '../lib/db';
import { getMonthTripKm } from '../lib/tripKind';
import * as invoices from '../lib/invoices';
import * as orders from '../lib/orders';
import { buildPackage } from '../lib/transferData';
import { packToZip } from '../lib/transferFormat';
import { encryptTransfer } from './dprenos-crypto';

const OUT = 'private/demo';
const PASSWORD = 'zkusebni heslo';

async function main() {
  const dir = process.env.TEST_DB_DIR as string;
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(OUT, { recursive: true });
  await db.initDb();
  const sql = await db.getDb();
  await sql.execAsync('PRAGMA synchronous = OFF; PRAGMA journal_mode = MEMORY;'); // jen ukázka, ať to netrvá minuty
  await db.updateSettings({ profileName: 'Jan Vzorný' });
  const [tatra, bagr, rucni] = await db.listCategories();
  const place = (name: string, lat: number, lon: number, isHome = false) =>
    db.createPlace({ name, latitude: lat, longitude: lon, radiusM: 150, orderLabel: '', isHome, isPrivate: isHome });
  const spots = { home: [49.4, 15.6], pond: [49.45, 15.7], site: [49.42, 15.75] } as const;
  const home = await place('Domov', ...spots.home, true);
  const pond = await place('Rybník Dolní', ...spots.pond);
  const site = await place('Stavba Nová Ves', ...spots.site);
  const client = await orders.saveClient({ name: 'Vzorová stavební s.r.o.', ico: '', dic: '', address: 'Dlouhá 1, Vzorov', note: '' });
  const order = (name: string, placeIds: number[]) =>
    orders.saveOrder(null, { name, clientId: client, status: 'running', priceMode: 'rates', fixedPriceKc: null, budgetKc: null, dateFrom: null, dateTo: null, note: '', placeIds });
  const pondOrder = await order('Odbahnění rybníka', [pond]);
  await order('Základy haly', [site]);

  const visit = (placeId: number, from: Date, to: Date) => sql.runAsync("INSERT INTO visits (place_id, start_at, end_at, source) VALUES (?, ?, ?, 'clvisit')", [placeId, from.toISOString(), to.toISOString()]);
  const trip = async (a: keyof typeof spots, b: keyof typeof spots, from: Date, to: Date, km: number) => {
    const ids = { home, pond, site };
    const r = await sql.runAsync(
      'INSERT INTO trips (start_at, end_at, from_place_id, to_place_id, distance_m, point_count, vehicle_category_id) VALUES (?, ?, ?, ?, ?, 40, ?)',
      [from.toISOString(), to.toISOString(), ids[a], ids[b], km * 1000, tatra.id]
    );
    for (let i = 1; i < 40; i++) {
      const k = i / 40;
      const bend = Math.sin(k * Math.PI) * 0.012 + Math.sin(k * 9) * 0.002;
      await sql.runAsync('INSERT INTO route_points (trip_id, timestamp, latitude, longitude, accuracy_m, speed_mps) VALUES (?, ?, ?, ?, 8, 14)', [
        r.lastInsertRowId, new Date(from.getTime() + k * (to.getTime() - from.getTime())).toISOString(),
        spots[a][0] + (spots[b][0] - spots[a][0]) * k + bend, spots[a][1] + (spots[b][1] - spots[a][1]) * k - bend / 2,
      ]);
    }
  };
  const work = (date: string, categoryId: number, quantity: number, placeId: number | null, timeFrom: string | null = null, timeTo: string | null = null) =>
    db.addDayRecord({ date, categoryId, quantity, unit: 'hour', rateKc: 850, surchargePct: 0, source: 'manual', placeId, timeFrom, timeTo });

  // září až prosinec 2026, pracovní dny
  for (const d = new Date(2026, 8, 1, 12); d < new Date(2026, 11, 16); d.setDate(d.getDate() + 1)) {
    const wd = d.getDay();
    if (wd === 0 || wd === 6 || d.getDate() % 11 === 0) continue;
    const [y, m, day] = [d.getFullYear(), d.getMonth(), d.getDate()];
    const at = (h: number, min: number) => new Date(y, m, day, h, min);
    const iso = `${y}-${String(m + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    await visit(home, at(0, 0), at(6, 43));
    await trip('home', 'pond', at(6, 43), at(7, 5), 18);
    await visit(pond, at(7, 5), at(11, 30));
    await trip('pond', 'site', at(11, 30), at(11, 44), 9);
    await visit(site, at(11, 44), at(16, 5));
    await trip('site', 'home', at(16, 5), at(16, 33), 25);
    await visit(home, at(16, 33), at(23, 59));
    await work(iso, bagr.id, 4.4, pond, '7:05', '11:30');
    await work(iso, tatra.id, 4.3, site);
    if (day % 7 === 0) await work(iso, rucni.id, 1.5, null);
  }
  await db.setDayNote('2026-10-06', 'Odpoledne déšť, na Nové Vsi jen přesun zeminy.');
  const invoice = await invoices.issueInvoice({ ...(await invoices.newInvoice(pondOrder)), issueDate: '2026-11-02' });

  const save = async (name: string, noLocations = false) => {
    const bytes = encryptTransfer(packToZip(await buildPackage({ scope: { kind: 'all' }, noLocations })), PASSWORD);
    fs.writeFileSync(`${OUT}/${name}.dprenos`, bytes);
    return bytes;
  };
  const first = await save('1-prvni');
  await save('1b-bez-poloh', true);
  const broken = Buffer.from(first);
  broken[500] ^= 1;
  fs.writeFileSync(`${OUT}/poskozeny.dprenos`, broken);
  fs.writeFileSync(`${OUT}/zaloha.dochazka`, `DOCHZK01${'x'.repeat(200)}`);

  await db.setDayNote('2026-10-06', 'Celý den déšť.');
  const [rec] = await db.getDayRecords('2026-12-15');
  await db.updateDayRecord(rec.id, { quantity: 5, unit: 'hour', rateKc: 850 });
  await db.deleteDayRecord((await db.getDayRecords('2026-12-14'))[0].id);
  await work('2026-12-13', bagr.id, 6, pond);
  await save('2-zmeny');

  // součty, se kterými se dá porovnat počítač
  for (const month of [9, 10, 11, 12]) {
    const hours = Object.values(await db.getMonthSummary(2026, month)).reduce((s, d) => s + d.hours, 0);
    const km = Object.values(await getMonthTripKm(2026, month)).reduce((s, v) => s + v, 0);
    console.log(`${month}/2026 po změnách: ${hours.toFixed(1)} h, ${km} km`);
  }
  console.log(`nevyfakturováno ${(await orders.listOrderSummaries()).reduce((s, o) => s + o.unbilledKc, 0)} Kč, faktura ${invoice.number} splatná ${invoice.dueDate}`);
  console.log(`Balíčky jsou v ${OUT}, heslo: ${PASSWORD}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
