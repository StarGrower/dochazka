// Příležitostné příjmy (Úpravy 1–5, bod 5). Úplně stranou od živnosti:
// vlastní tabulka, na kterou nic jiného neodkazuje. Výkazy, faktury,
// zakázky, přehledy ani záznam změn o ní nevědí a v přenosu je jen na
// výslovnou volbu (transferData.ts).
//
// Hranici pro osvobození určuje zákon a mění se, proto je nastavitelná.

import { getDb, getSettings } from './db';
import { formatKc, toIsoDate } from './format';
import { documentHtml, esc, LOGO_SVG } from './report';
import type { AppSettings } from './types';

export type SideIncomePayment = 'cash' | 'account';
export const PAYMENT_LABEL: Record<SideIncomePayment, string> = { cash: 'Hotově', account: 'Na účet' };

export interface SideIncome {
  id: number;
  date: string; // YYYY-MM-DD
  payer: string; // pro koho
  work: string; // popis práce
  amountKc: number;
  payment: SideIncomePayment;
  note: string;
}

export interface SideIncomeDraft extends Omit<SideIncome, 'id' | 'amountKc'> {
  amountKc: number | null;
}

export const newSideIncome = (today = toIsoDate(new Date())): SideIncomeDraft => ({ date: today, payer: '', work: '', amountKc: null, payment: 'cash', note: '' });

const SELECT = 'SELECT id, date, payer, work, amount_kc as amountKc, payment, note FROM side_incomes';

export async function listSideIncomes(year: number): Promise<SideIncome[]> {
  return (await getDb()).getAllAsync<SideIncome>(`${SELECT} WHERE date BETWEEN ? AND ? ORDER BY date DESC, id DESC`, [`${year}-01-01`, `${year}-12-31`]);
}

// Roky, ve kterých něco je, a vždy ten letošní.
export async function sideIncomeYears(thisYear = new Date().getFullYear()): Promise<number[]> {
  const rows = await (await getDb()).getAllAsync<{ y: string }>('SELECT DISTINCT substr(date, 1, 4) as y FROM side_incomes');
  return [...new Set([thisYear, ...rows.map((r) => Number(r.y))])].sort((a, b) => b - a);
}

const cents = (n: number) => Math.round(n * 100) / 100;

// Součet za rok, i pro roční přehled příjmů (etapa H, samostatný řádek).
export async function sideIncomeTotal(year: number): Promise<number> {
  return cents((await listSideIncomes(year)).reduce((s, i) => s + i.amountKc, 0));
}

export async function saveSideIncome(id: number | null, d: SideIncomeDraft): Promise<void> {
  const date = new Date(`${d.date}T12:00:00`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date) || Number.isNaN(date.getTime()) || toIsoDate(date) !== d.date) throw new Error('Zadej datum.');
  if (d.amountKc === null || !(d.amountKc > 0)) throw new Error('Zadej částku větší než nula.');
  const db = await getDb();
  const values = [d.date, d.payer.trim(), d.work.trim(), cents(d.amountKc), d.payment, d.note.trim()];
  if (id === null) await db.runAsync('INSERT INTO side_incomes (date, payer, work, amount_kc, payment, note) VALUES (?, ?, ?, ?, ?, ?)', values);
  else await db.runAsync('UPDATE side_incomes SET date = ?, payer = ?, work = ?, amount_kc = ?, payment = ?, note = ? WHERE id = ?', [...values, id]);
}

// Po smazaném zůstane jen stopa pro přenos (uuid bez údajů).
export async function deleteSideIncome(id: number): Promise<void> {
  await (await getDb()).runAsync('DELETE FROM side_incomes WHERE id = ?', [id]);
}

// "24 500 Kč", haléře jen když nějaké jsou.
export function incomeKc(n: number): string {
  const total = Math.round(n * 100);
  const rest = total % 100;
  return rest === 0 ? formatKc(total / 100) : formatKc(Math.trunc(total / 100)).replace(' Kč', `,${String(rest).padStart(2, '0')} Kč`);
}

// --- hranice ---

export const SIDE_INCOME_WARN_PCT = 80;
export const LIMIT_HINT = 'Ověř aktuální výši, zákon ji může změnit.';

export interface LimitState {
  level: 'ok' | 'near' | 'over';
  pct: number;
  text: string; // "Letos 24 500 Kč z 30 000 Kč"
  warning: string | null;
}

export function limitState(totalKc: number, limitKc: number, year: number, thisYear = new Date().getFullYear()): LimitState {
  const pct = limitKc > 0 ? (totalKc / limitKc) * 100 : 0;
  const level = limitKc <= 0 ? 'ok' : totalKc > limitKc ? 'over' : pct >= SIDE_INCOME_WARN_PCT ? 'near' : 'ok';
  const when = year === thisYear ? 'Letos' : `V roce ${year}`;
  return {
    level,
    pct,
    text: limitKc > 0 ? `${when} ${incomeKc(totalKc)} z ${incomeKc(limitKc)}` : `${when} ${incomeKc(totalKc)}`,
    warning:
      level === 'over'
        ? 'Příjmy nad hranici se uvádějí v daňovém přiznání.'
        : level === 'near'
          ? `Blíží se hranice, zbývá ${incomeKc(cents(limitKc - totalKc))}.`
          : null,
  };
}

export interface SideIncomeYear {
  year: number;
  years: number[];
  items: SideIncome[];
  totalKc: number;
  limit: LimitState;
}

export async function getSideIncomeYear(year: number): Promise<SideIncomeYear> {
  const [items, years, settings] = await Promise.all([listSideIncomes(year), sideIncomeYears(), getSettings()]);
  const totalKc = cents(items.reduce((s, i) => s + i.amountKc, 0));
  return { year, years, items, totalKc, limit: limitState(totalKc, settings.sideIncomeLimitKc, year) };
}

// --- příjmový doklad ---

const czDate = (iso: string) => `${Number(iso.slice(8, 10))}. ${Number(iso.slice(5, 7))}. ${iso.slice(0, 4)}`;

// Není to faktura ze živnosti: bez čísla, QR, IČO a DIČ.
export function receiptHtml(i: SideIncome, settings: Pick<AppSettings, 'profileName' | 'profileAddress'>): string {
  const row = (label: string, value: string) => (value ? `<tr><td class="mut" style="width:130px">${label}</td><td style="font-size:13px">${esc(value)}</td></tr>` : '');
  return documentHtml([
    `<div class="head">${LOGO_SVG}</div>`,
    '<h1>Příjmový doklad</h1>',
    `<div class="sum"><div>${czDate(i.date)}</div><div class="total">${incomeKc(i.amountKc)}</div></div>`,
    `<table>${[
      row('Přijal', [settings.profileName, settings.profileAddress].map((x) => x.trim()).filter(Boolean).join(', ')),
      row('Přijato od', i.payer),
      row('Za', i.work),
      row('Způsob platby', PAYMENT_LABEL[i.payment].toLowerCase()),
    ].join('')}</table>`,
    '<div style="display:flex;justify-content:space-between;margin-top:70px"><div style="border-top:1px solid #131311;width:220px;padding-top:4px">Přijal</div><div style="border-top:1px solid #131311;width:220px;padding-top:4px">Předal</div></div>',
  ]);
}

export const receiptFileName = (i: SideIncome) => `Prijmovy-doklad-${i.date}`;
