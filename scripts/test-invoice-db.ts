// Testy faktur nad skutečnou SQLite (node:sqlite přes scripts/test-shims):
// koncept vs. vystavení, číslo z řady, zbytek hodin (nechat / odepsat),
// zrušená faktura (zůstává, číslo se znovu nepoužije, PDF s ZRUŠENO).
// Spuštění: npm run test:invoice-db
//
// Žádná skutečná data - čistá prázdná databáze v node_modules/.cache.

import assert from 'node:assert/strict';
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
const { invoiceHtml } = require('../lib/invoiceReport') as typeof import('../lib/invoiceReport');
const { todayIso } = require('../lib/format') as typeof import('../lib/format');
const { versionLabel } = require('../lib/invoiceFiles') as typeof import('../lib/invoiceFiles');
const { addDaysIso } = require('../lib/invoiceCalc') as typeof import('../lib/invoiceCalc');
const { planInvoiceReminders, syncInvoiceReminders } = require('../lib/invoiceReminders') as typeof import('../lib/invoiceReminders');
const { notifications } = require('../modules/dochazka-native/src/DochazkaNative') as unknown as { notifications: Map<string, { body: string; fireAtMs: number; data: string }> };
const { orderReportHtml, orderReportXlsx } = require('../lib/orderReport') as typeof import('../lib/orderReport');
const { collectReport, reportHtml, reportXlsx } = require('../lib/report') as typeof import('../lib/report');
/* eslint-enable @typescript-eslint/no-require-imports */

import type { Invoice } from '../lib/types';

const Y = new Date().getFullYear();
const html = (inv: Invoice) => invoiceHtml(inv, { mode: 'print' });

async function main() {
  await db.initDb();
  await db.updateSettings({ profileName: 'Dodavatel', bankAccount: '19-2000145399/0800' });
  let sql = await db.getDb();
  const categoryId = (await db.listCategories())[0].id;
  const clientId = await orders.saveClient({ name: 'Odběratel s.r.o.', ico: '12345678', dic: '', address: 'Ulice 1, 123 45 Obec', note: '' });
  const orderId = await orders.saveOrder(null, {
    name: 'Veselá', clientId, status: 'running', priceMode: 'rates', fixedPriceKc: null, budgetKc: null, dateFrom: null, dateTo: null, note: '', placeIds: [],
  });
  const addWork = async (date: string, hours: number) => {
    const r = await sql.runAsync(
      "INSERT INTO day_work_records (date, category_id, quantity, unit, rate_kc, surcharge_pct, source, worker_id) VALUES (?, ?, ?, 'hour', 350, 0, 'manual', 1)",
      [date, categoryId, hours]
    );
    await orders.setRecordOrder(r.lastInsertRowId, orderId);
  };
  const unbilled = async () => Math.round((await orders.getOrderDetail(orderId))!.stats.unbilledKc * 100) / 100;
  const withHours = (inv: Invoice, hours: number): Invoice => ({ ...inv, items: inv.items.map((i, idx) => (idx === 0 ? { ...i, quantity: hours } : i)) });

  for (const [d, h] of [['2026-10-21', 5], ['2026-10-22', 1], ['2026-10-23', 8], ['2026-10-26', 6.5]] as const) await addWork(d, h);

  const tests: Array<[string, () => Promise<void>]> = [
    ['poznámky ke dnům: zakázka i snímek faktury, na PDF jen s přepínačem', async () => {
      await db.setDayNote('2026-10-22', 'Pršelo, jen hodina');
      const rec = await sql.getFirstAsync<{ id: number }>("SELECT id FROM day_work_records WHERE date = '2026-10-23'");
      await sql.runAsync('UPDATE day_work_records SET note = ? WHERE id = ?', ['Jen pro Veselou: výkop u plotu', rec!.id]);
      const days = (await orders.getOrderDetail(orderId))!.stats.days;
      assert.equal(days.find((d) => d.date === '2026-10-22')!.note, 'Pršelo, jen hodina');
      assert.equal(days.find((d) => d.date === '2026-10-23')!.note, 'Jen pro Veselou: výkop u plotu');
      assert.equal(days.find((d) => d.date === '2026-10-21')!.note, '');
      const draft = await invoices.newInvoice(orderId);
      assert.deepEqual(draft.workNotes, [
        { date: '2026-10-22', note: 'Pršelo, jen hodina' },
        { date: '2026-10-23', note: 'Jen pro Veselou: výkop u plotu' },
      ]);
      assert.doesNotMatch(html(draft), /Pršelo|výkop/);
      const withNotes = invoiceHtml(draft, { mode: 'print', withNotes: true });
      assert.match(withNotes, /class="dnote"><td colspan="6">Pršelo, jen hodina/);
      assert.match(withNotes, /výkop u plotu/);
    }],
    ['koncept: uložení ani sdílení nic nemění, číslo nerezervuje, PDF s nápisem KONCEPT', async () => {
      const draft = await invoices.newInvoice(orderId);
      assert.equal(draft.numberManual, false);
      assert.equal(draft.number, `${Y}001`);
      assert.equal(draft.totalKc, 7175);
      const id = await invoices.saveInvoice(draft);
      const saved = (await invoices.getInvoice(id))!;
      assert.equal(saved.status, 'draft');
      assert.equal(await unbilled(), 7175);
      assert.equal((await orders.listInvoiceBatches(orderId)).length, 0);
      assert.equal(await invoices.invoiceNumberTaken(draft.number), false);
      assert.match(html(saved), /<div class="wm"[^>]*><span>KONCEPT<\/span>/);
      assert.equal(await invoices.suggestInvoiceNumber(draft.issueDate), `${Y}001`);
    }],
    ['otevření konceptu předvyplní dnešek, počet dní splatnosti zůstane', async () => {
      const id = (await invoices.findDraftForOrder(orderId))!;
      const saved = (await invoices.getInvoice(id))!;
      assert.equal(saved.dueDays, 7);
      await invoices.saveInvoice({ ...saved, issueDate: '2026-01-05', dueDays: 10 });
      const opened = await invoices.openDraft((await invoices.getInvoice(id))!);
      assert.equal(opened.issueDate, todayIso());
      assert.equal(opened.dueDays, 10);
      assert.equal(opened.dueDate, addDaysIso(todayIso(), 10));
      await invoices.saveInvoice({ ...opened, dueDays: 7 });
    }],
    ['vystavení s nižšími hodinami bez volby zbytku neprojde', async () => {
      const draft = (await invoices.getInvoice((await invoices.findDraftForOrder(orderId))!))!;
      const { remainder } = await invoices.prepareIssue(withHours(draft, 18));
      assert.deepEqual(remainder, { hours: 2.5, rateKc: 350, work: draft.items[0].name });
      await assert.rejects(invoices.issueInvoice(withHours(draft, 18)), /zbytkem hodin/);
      assert.equal((await invoices.getInvoice(draft.id!))!.status, 'draft');
    }],
    ['vystavení 18 z 20,5 h, zbytek nechat: číslo z řady, zbytek 2,5 h zůstane v Nevyfakturováno', async () => {
      const draft = (await invoices.getInvoice((await invoices.findDraftForOrder(orderId))!))!;
      const issued = await invoices.issueInvoice(withHours(draft, 18), 'carry');
      assert.equal(issued.status, 'issued');
      assert.equal(issued.number, `${Y}001`);
      assert.equal(issued.totalKc, 6300);
      assert.deepEqual(issued.remainder, { mode: 'carry', hours: 2.5, rateKc: 350, work: draft.items[0].name });
      assert.equal(await unbilled(), 875);
      assert.doesNotMatch(html(issued), /class="wm"/);
      await assert.rejects(invoices.saveInvoice(issued), /nemění/);
    }],
    ['oprava: číslo zůstane, nová verze, starší se snímkem zůstane, Nevyfakturováno i podklad se přepočítá', async () => {
      const inv = (await invoices.listInvoices()).find((i) => i.number === `${Y}001`)!;
      const before = (await invoices.getInvoice(inv.id!))!;
      const [v1] = await invoices.listInvoiceVersions(before.id!);
      assert.equal(v1.version, 1);
      const pdf = new Uint8Array([37, 80, 68, 70, 0, 255]);
      await invoices.setVersionPdf(v1.id, pdf);
      await db.updateSettings({ profileAddress: 'Nová 5, 111 11 Obec' });
      const edited = await invoices.startCorrection(before);
      assert.equal(edited.supplier.address, 'Nová 5, 111 11 Obec');
      await assert.rejects(invoices.correctInvoice(withHours(edited, 19)), /zbytkem hodin/);
      assert.equal((await invoices.listInvoiceVersions(before.id!)).length, 1);
      const changed: Invoice = { ...withHours(edited, 19), number: '999', issueDate: '2026-12-16', dueDays: 10, client: { name: 'Jiný', address: '', ico: '', dic: '' }, clientId: null, payment: 'cash', withWorkLog: false };
      const fixed = await invoices.correctInvoice(changed, 'carry');
      assert.equal(fixed.number, `${Y}001`);
      assert.equal(fixed.dueDate, '2026-12-26');
      assert.equal(fixed.totalKc, 6650);
      assert.equal(fixed.client!.name, 'Jiný');
      assert.equal(fixed.withWorkLog, false);
      assert.equal(fixed.payment, 'cash');
      assert.equal(fixed.remainder!.hours, 1.5);
      assert.equal(await unbilled(), 525);
      assert.equal((await orders.listInvoiceBatches(orderId)).find((b) => b.id === fixed.invoiceBatchId)!.totalKc, 6650);
      const versions = await invoices.listInvoiceVersions(before.id!);
      assert.deepEqual(versions.map((v) => [v.version, v.kind, v.totalKc, v.hasPdf]), [[1, 'issued', 6300, true], [2, 'corrected', 6650, false]]);
      assert.equal(versionLabel(versions[0]), `Verze 1 – vystaveno ${Number(todayIso().slice(8))}. ${Number(todayIso().slice(5, 7))}. ${Y}`);
      assert.match(versionLabel(versions[1]), /^Verze 2 – opraveno /);
      // starší verze beze změny - snímek i PDF
      const old = (await invoices.getVersionInvoice(v1.id))!;
      assert.equal(old.totalKc, 6300);
      assert.equal(old.client!.name, 'Odběratel s.r.o.');
      assert.equal(html(old), html(before));
      await invoices.setVersionPdf(v1.id, new Uint8Array([1]));
      assert.deepEqual([...(await invoices.getVersionPdf(v1.id))!], [...pdf]);
      assert.deepEqual(await invoices.versionsWithoutPdf(), [versions[1].id]);
      // zpátky na 18 h -> zbytek 2,5 h
      await invoices.correctInvoice(withHours(fixed, 18), 'carry');
      assert.equal(await unbilled(), 875);
    }],
    ['oprava zaplacené: zůstane zaplacená; koncept a zrušenou opravit nejde', async () => {
      const inv = (await invoices.getInvoice((await invoices.listInvoices()).find((i) => i.number === `${Y}001`)!.id!))!;
      await invoices.setInvoicePaid(inv, true);
      const paid = await invoices.correctInvoice({ ...inv, dueDays: 14 });
      assert.equal(paid.status, 'paid');
      assert.ok(paid.paidAt);
      assert.equal(paid.remainder!.hours, 2.5);
      await invoices.setInvoicePaid(paid, false);
      const draftId = await invoices.saveInvoice(await invoices.newInvoice(null));
      await assert.rejects(invoices.correctInvoice((await invoices.getInvoice(draftId))!), /Koncept/);
      await invoices.deleteDraft((await invoices.getInvoice(draftId))!);
    }],
    ['příští faktura ze zakázky předvyplní zbytek a převezme ho', async () => {
      await addWork('2026-10-27', 4);
      const next = await invoices.newInvoice(orderId);
      assert.equal(next.number, `${Y}002`);
      assert.equal(next.carries.length, 1);
      assert.ok(next.items.some((i) => i.unit === 'h' && i.quantity === 2.5 && /z faktury č\. \d+001/.test(i.description)));
      assert.equal(next.totalKc, 1400 + 875);
      const { remainder } = await invoices.prepareIssue(next);
      assert.equal(remainder, null);
      const issued = await invoices.issueInvoice(next);
      assert.equal(issued.number, `${Y}002`);
      assert.match(html(issued), /Navíc fakturováno 2,5 h dříve nevyfakturované práce/);
      assert.equal(await unbilled(), 0);
      assert.equal((await invoices.newInvoice(orderId)).carries.length, 0);
      // zbytek už je na další faktuře -> hodiny první faktury změnit nejde, zbytek ano
      const first = (await invoices.getInvoice((await invoices.listInvoices()).find((i) => i.number === `${Y}001`)!.id!))!;
      await assert.rejects(invoices.correctInvoice(withHours(first, 20), 'carry'), /už je na faktuře č\. \d+002/);
      assert.equal((await invoices.correctInvoice({ ...first, dueDays: 21 })).dueDays, 21);
    }],
    ['zbytek odepsat (sleva): Nevyfakturováno 0, volba uložená u faktury', async () => {
      await addWork('2026-10-28', 4);
      const draft = await invoices.newInvoice(orderId);
      const issued = await invoices.issueInvoice(withHours(draft, 3), 'writeoff');
      assert.equal(issued.number, `${Y}003`);
      assert.equal(issued.remainder?.mode, 'writeoff');
      assert.equal(issued.remainder?.hours, 1);
      assert.equal(await unbilled(), 0);
    }],
    ['zrušená faktura: zůstává v seznamu, PDF se ZRUŠENO, práce i převzatý zbytek zase k fakturaci', async () => {
      const second = (await invoices.listInvoices()).find((i) => i.number === `${Y}002`)!;
      await invoices.cancelInvoice((await invoices.getInvoice(second.id!))!);
      const cancelled = (await invoices.getInvoice(second.id!))!;
      assert.equal(cancelled.status, 'cancelled');
      assert.ok(cancelled.cancelledAt);
      assert.ok((await invoices.listInvoices()).some((i) => i.id === second.id && i.status === 'cancelled'));
      assert.match(html(cancelled), /<span>ZRUŠENO<\/span>/);
      const [version] = await invoices.listInvoiceVersions(second.id!);
      assert.match(html((await invoices.getVersionInvoice(version.id))!), /<span>ZRUŠENO<\/span>/);
      await assert.rejects(invoices.correctInvoice(cancelled), /Zrušená/);
      assert.equal(await unbilled(), 1400 + 875);
      assert.equal((await invoices.newInvoice(orderId)).carries.length, 1);
      await invoices.setInvoicePaid(cancelled, true);
      assert.equal((await invoices.getInvoice(second.id!))!.status, 'cancelled');
    }],
    ['číslo zrušené faktury se nikdy znovu nepoužije', async () => {
      assert.equal(await invoices.suggestInvoiceNumber(`${Y}-12-01`), `${Y}004`);
      assert.equal(await invoices.invoiceNumberTaken(`${Y}002`), true);
      // ani ručně zadané
      const free = await invoices.newInvoice(null);
      const manual: Invoice = { ...free, number: `${Y}002`, numberManual: true, client: { name: 'X', address: '', ico: '', dic: '' }, items: [{ name: 'Práce', description: '', quantity: 1, unit: 'paušál', unitPriceKc: 100 }] };
      await assert.rejects(invoices.issueInvoice(manual), /už byla vystavená/);
      // zrušení poslední vystavené faktury číslo neuvolní
      const third = (await invoices.listInvoices()).find((i) => i.number === `${Y}003`)!;
      await invoices.cancelInvoice((await invoices.getInvoice(third.id!))!);
      assert.equal(await invoices.suggestInvoiceNumber(`${Y}-12-01`), `${Y}004`);
      const issued = await invoices.issueInvoice({ ...manual, number: free.number, numberManual: false });
      assert.equal(issued.number, `${Y}004`);
    }],
    ['zrušení podkladu v detailu zakázky zruší i fakturu', async () => {
      const first = (await invoices.listInvoices()).find((i) => i.number === `${Y}001`)!;
      const batch = (await orders.listInvoiceBatches(orderId)).find((b) => b.id === first.invoiceBatchId)!;
      await orders.deleteInvoiceBatch(batch);
      assert.equal((await invoices.getInvoice(first.id!))!.status, 'cancelled');
      assert.equal(await invoices.suggestInvoiceNumber(`${Y}-12-01`), `${Y}005`);
    }],
    ['poznámky: snímek se uloží s konceptem', async () => {
      const draft = await invoices.newInvoice(orderId);
      const id = await invoices.saveInvoice(draft);
      assert.deepEqual((await invoices.getInvoice(id))!.workNotes, draft.workNotes);
      assert.ok((draft.workNotes ?? []).length > 0);
    }],
    ['upomínky: historie u faktury, nejnovější první', async () => {
      const inv = (await invoices.listInvoices()).find((i) => i.status === 'issued' || i.status === 'paid')!;
      await invoices.addInvoiceReminder(inv.id!, 'První', false, true);
      await invoices.addInvoiceReminder(inv.id!, 'Druhá', true, false);
      const list = await invoices.listInvoiceReminders(inv.id!);
      assert.deepEqual(list.map((r) => [r.text, r.withPdf, r.withQr]), [['Druhá', true, false], ['První', false, true]]);
    }],
    ['splatnost: upozornění v 8:00 den po splatnosti a za 7 dní; zaplacení, oprava, vypnutí, obnova', async () => {
      const at = (iso: string, h = 8) => new Date(`${iso}T${String(h).padStart(2, '0')}:00:00`).getTime();
      const base = { id: 9, number: '2026009', status: 'issued' as const, dueDate: '2026-12-23', totalKc: 20562, client: { name: 'Aleš Kalenský', address: '', ico: '', dic: '' } };
      const plan = planInvoiceReminders([base], at('2026-12-20'), true);
      assert.deepEqual(plan.map((p) => p.fireAtMs), [at('2026-12-24'), at('2026-12-31')]);
      assert.equal(plan[0].body.replace(/\u00a0/g, ' '), 'Faktura 2026009 (Aleš Kalenský, 20 562 Kč) je 1 den po splatnosti.');
      assert.match(plan[1].body, /je 8 dní po splatnosti/);
      assert.equal(planInvoiceReminders([base], at('2026-12-24', 9), true).length, 1);
      assert.equal(planInvoiceReminders([{ ...base, status: 'paid' as never }], at('2026-12-20'), true).length, 0);
      assert.equal(planInvoiceReminders([base], at('2026-12-20'), false).length, 0);

      // proti databázi
      const free = await invoices.newInvoice(null);
      const inv = await invoices.issueInvoice({
        ...free, issueDate: '2026-12-16', dueDays: 7, client: { name: 'X', address: '', ico: '', dic: '' }, items: [{ name: 'Práce', description: '', quantity: 1, unit: 'paušál', unitPriceKc: 100 }],
      });
      for (const i of await invoices.listInvoices()) if (i.status === 'issued' && i.id !== inv.id) await invoices.setInvoicePaid(i, true);
      const now = at('2026-12-16', 12);
      const times = () => [...notifications.values()].map((n) => n.fireAtMs).sort();
      await syncInvoiceReminders(now);
      assert.deepEqual(times(), [at('2026-12-24'), at('2026-12-31')]);
      assert.equal(JSON.parse([...notifications.values()][0].data).invoiceId, inv.id);
      // oprava přeplánuje
      const fixed = await invoices.correctInvoice({ ...inv, dueDays: 14 });
      await syncInvoiceReminders(now);
      assert.deepEqual(times(), [at('2026-12-31'), at('2027-01-07')]);
      // obnova zálohy do jiného telefonu: v systému nic není, stav v DB ano
      notifications.clear();
      await syncInvoiceReminders(now);
      assert.equal(notifications.size, 2);
      // vypnutí v Nastavení / zapnutí
      await db.updateSettings({ invoiceOverdueReminders: false });
      await syncInvoiceReminders(now);
      assert.equal(notifications.size, 0);
      await db.updateSettings({ invoiceOverdueReminders: true });
      await syncInvoiceReminders(now);
      assert.equal(notifications.size, 2);
      // zaplacení zruší
      await invoices.setInvoicePaid(fixed, true);
      await syncInvoiceReminders(now);
      assert.equal(notifications.size, 0);
      assert.equal((await db.listReminderStates('inv|')).length, 0);
    }],
    ['záloha: snímek databáze obsahuje faktury, položky, verze i s PDF, odběratele, upomínky a nastavení', async () => {
      const path = `${dir}/snimek.db`;
      await db.snapshotDatabaseTo(path); // totéž, co lib/backup.ts šifruje do iCloudu
      const copy = new DatabaseSync(path);
      const live = await db.getDb();
      for (const table of ['invoices', 'invoice_items', 'invoice_versions', 'invoice_reminders', 'invoice_batches', 'clients', 'settings']) {
        const n = (await live.getFirstAsync<{ c: number }>(`SELECT COUNT(*) as c FROM ${table}`))!.c;
        assert.ok(n > 0, `${table} je prázdná`);
        assert.equal((copy.prepare(`SELECT COUNT(*) as c FROM ${table}`).get() as { c: number }).c, n, table);
      }
      const pdf = copy.prepare('SELECT pdf FROM invoice_versions WHERE pdf IS NOT NULL').get() as { pdf: Uint8Array };
      assert.deepEqual([...pdf.pdf], [37, 80, 68, 70, 0, 255]);
      assert.ok(copy.prepare("SELECT 1 FROM settings WHERE key = 'invoice_overdue_reminders'").get());
      copy.close();
    }],
    ['migrace v11 -> v12: záloha předem, data zůstanou, vystavené faktury dostanou verzi 1, splatnost 14 -> 7', async () => {
      const path = await db.getDatabasePath();
      const before = await invoices.listInvoices();
      const details = await Promise.all(before.map((i) => invoices.getInvoice(i.id!)));
      await db.closeDatabaseForRestore();
      const old = new DatabaseSync(path);
      old.exec("DROP TABLE invoice_versions; DROP TABLE invoice_reminders; INSERT OR REPLACE INTO settings (key, value) VALUES ('default_due_days', '14'); PRAGMA user_version = 11;");
      old.close();
      await db.initDb();
      const backup = new DatabaseSync(`${dir}/dochazka-zaloha-pred-opravami-faktur.db`);
      assert.equal((backup.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, 11);
      assert.equal((backup.prepare('SELECT COUNT(*) as c FROM invoices').get() as { c: number }).c >= before.length, true);
      backup.close();
      assert.deepEqual(await Promise.all(before.map((i) => invoices.getInvoice(i.id!))), details);
      assert.equal((await db.getSettings()).defaultDueDays, 7);
      const issued = before.filter((i) => i.status !== 'draft');
      assert.equal((await invoices.versionsWithoutPdf()).length, issued.length);
      for (const i of issued) assert.deepEqual((await invoices.listInvoiceVersions(i.id!)).map((v) => [v.version, v.kind, v.totalKc]), [[1, 'issued', i.totalKc]]);
    }],
    ['řazení dnů ve výkazech: PDF i Excel, uvnitř dne podle začátku, součty stejné, volba se pamatuje zvlášť', async () => {
      sql = await db.getDb(); // po testu migrace je spojení nové
      const second = (await db.listCategories())[1];
      await addWork('2026-10-21', 2);
      const row = (await sql.getFirstAsync<{ id: number }>('SELECT MAX(id) as id FROM day_work_records'))!;
      await sql.runAsync("UPDATE day_work_records SET category_id = ?, time_from = '6:30' WHERE id = ?", [second.id, row.id]);
      const detail = (await orders.getOrderDetail(orderId))!;
      const s = await db.getSettings();
      assert.deepEqual([s.reportDayOrder, s.invoiceDayOrder], ['asc', 'asc']);
      const dates = (text: string) => [...text.matchAll(/(2[1-8])\. 10\. 2026|2026-10-(2[1-8])/g)].map((m) => Number(m[1] ?? m[2]));
      const ASC = [21, 22, 23, 26, 27, 28]; // 27. a 28. přidaly testy výš
      const DESC = [...ASC].reverse();
      const days = (html: string) => dates(html.slice(html.indexOf('<h2>Po dnech')));
      assert.deepEqual(days(orderReportHtml(detail, 'internal', s, null)), ASC);
      assert.deepEqual(days(orderReportHtml(detail, 'internal', s, null, null, true, 'desc')), DESC);
      const total = (html: string) => html.slice(html.lastIndexOf('<tr class="tot">'));
      assert.equal(total(orderReportHtml(detail, 'internal', s, null)), total(orderReportHtml(detail, 'internal', s, null, null, true, 'desc')));
      // detail zakázky v appce beze změny (od nejnovějšího), rozpis dne podle začátku
      assert.deepEqual(detail.stats.days.map((d) => Number(d.date.slice(8))), DESC);
      assert.equal(detail.stats.days[detail.stats.days.length - 1].items[0].name, second.name);
      const sheet = (xlsx: Uint8Array, n: number) => strFromU8(unzipSync(xlsx)[`xl/worksheets/sheet${n}.xml`]);
      assert.deepEqual(dates(sheet(orderReportXlsx(detail, 'internal'), 3)), ASC);
      assert.deepEqual(dates(sheet(orderReportXlsx(detail, 'internal', true, 'desc'), 3)), DESC);

      const options = { from: '2026-10-21', to: '2026-10-28', placeIds: null, withPrices: true, withMap: false, detailed: false, signatureSvgPath: null };
      const data = await collectReport(options);
      const turned = { ...data, options: { ...options, dayOrder: 'desc' as const } };
      assert.equal(data.days[0].records[0].categoryName, second.name); // 6:30 před prací bez času
      const body = (html: string) => html.slice(html.indexOf('<table class="days">'), html.indexOf('<div class="foot">'));
      const list = (d: typeof data) => reportHtml(d, s).then((html) => [...body(html).matchAll(/(2[1-8])\. říj/g)].map((m) => Number(m[1])));
      assert.deepEqual(await list(data), ASC);
      assert.deepEqual(await list(turned), DESC);
      const uniq = (a: number[]) => [...new Set(a)];
      assert.deepEqual(uniq(dates(sheet(reportXlsx(data), 1))), ASC);
      assert.deepEqual(uniq(dates(sheet(reportXlsx(turned), 1))), DESC);

      await db.updateSettings({ reportDayOrder: 'desc' });
      const after = await db.getSettings();
      assert.deepEqual([after.reportDayOrder, after.invoiceDayOrder], ['desc', 'asc']);
    }],
  ];

  let failed = 0;
  for (const [name, fn] of tests) {
    try {
      await fn();
      console.log(`OK    ${name}`);
    } catch (err) {
      failed++;
      console.log(`FAIL  ${name}\n      ${(err as Error).message.split('\n').join('\n      ')}`);
    }
  }
  console.log(`\n${tests.length - failed}/${tests.length} OK`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
