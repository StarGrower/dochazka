// Náhled importu pro člověka: co je nové, změněné, smazané a kde se verze
// liší. Jen texty nad výsledkem transferMerge.ts, nic nerozhoduje.

import { formatDayLong, formatKc, formatNumberCs, formatQuantity, toIsoDate } from './format';
import { issuerAfterImport, type IssuerState } from './issuer';
import { isSideIncome, SYNC_ENTITIES } from './syncSchema';
import { itemKey, type Comparison, type ImportItem, type MergeAction } from './transferMerge';
import type { TransferPackage, TransferRecord, TransferValue } from './transferFormat';
import type { RateUnit } from './types';

export interface PreviewSide {
  headline: string;
  details: string[]; // údaje, ve kterých se verze liší
  updatedAt: string | null;
}

export interface PreviewItem {
  key: string;
  action: Exclude<MergeAction, 'same' | 'keep'>;
  day: string | null; // RRRR-MM-DD
  kind: string; // "Zápis práce"
  title: string;
  mine: PreviewSide | null; // null = u mě není / je smazaný
  theirs: PreviewSide | null;
}

export interface ImportPreview {
  older: boolean;
  duplicateNumbers: string[]; // dvě různé faktury se stejným číslem
  issuer: 'me' | 'other' | null; // kdo bude po načtení vystavovat faktury; null = beze změny
  newDays: number;
  added: number;
  changed: number;
  deleted: number;
  conflicts: PreviewItem[];
  unchanged: number;
  changes: PreviewItem[]; // bez konfliktů
}

export const KIND: Record<string, string> = {
  people: 'Pracovník', machine_templates: 'Šablona stroje', work_categories: 'Stroj / práce', places: 'Místo', clients: 'Odběratel', orders: 'Zakázka',
  invoice_batches: 'Podklad k faktuře', order_expenses: 'Výdaj', order_items: 'Položka zakázky', day_notes: 'Poznámka ke dni', day_work_records: 'Zápis práce', visits: 'Pobyt', trips: 'Přejezd',
  photos: 'Fotka', service_items: 'Servisní položka', service_records: 'Servisní záznam', defects: 'Závada', fuel_entries: 'Tankování', fuel_stock_moves: 'Zásoba nafty',
  counter_readings: 'Stav počitadla', logbook_gaps: 'Kniha jízd – mezera', logbook_months: 'Kniha jízd – uzavřený měsíc', place_suggestions: 'Návrh pro místo',
  invoices: 'Faktura', settings: 'Nastavení', side_incomes: 'Příležitostný příjem',
};

export const FIELD: Record<string, string> = {
  name: 'Název', date: 'Datum', quantity: 'Množství', unit: 'Jednotka', rate_kc: 'Sazba', surcharge_pct: 'Příplatek %', note: 'Poznámka', time_from: 'Od', time_to: 'Do',
  category_id: 'Práce', place_id: 'Místo', order_id: 'Zakázka', worker_id: 'Pracovník', start_at: 'Začátek', end_at: 'Konec', from_place_id: 'Odkud', to_place_id: 'Kam',
  km_override: 'Km ručně', distance_m: 'Vzdálenost (GPS)', road_distance_m: 'Vzdálenost (silnice)', is_private: 'Soukromé', is_business: 'Služební (ručně)', is_deleted: 'Smazáno', vehicle_category_id: 'Vozidlo', driver_id: 'Řidič',
  purpose: 'Účel', client_id: 'Odběratel', status: 'Stav', fixed_price_kc: 'Pevná cena', budget_kc: 'Rozpočet', date_from: 'Od', date_to: 'Do', amount_kc: 'Částka',
  description: 'Popis', number: 'Číslo', issue_date: 'Vystaveno', due_date: 'Splatnost', total_kc: 'Celkem', paid_at: 'Zaplaceno', items: 'Položky', versions: 'Verze',
  reminders: 'Upomínky', places: 'Místa', ico: 'IČO', dic: 'DIČ', address: 'Adresa', liters: 'Litry', value: 'Hodnota', radius_m: 'Okruh', rate_hour_kc: 'Sazba za hodinu',
  rate_day_kc: 'Sazba za den', rate_km_kc: 'Sazba za km', color: 'Barva', price_total_kc: 'Cena', invoice_batch_id: 'Vyfakturováno', price_mode: 'Cena zakázky', payment: 'Platba', category: 'Druh',
  billable: 'Fakturovat', default_unit: 'Výchozí jednotka', weekend_pct: 'Víkend %', holiday_pct: 'Svátek %', plate: 'SPZ', counter_unit: 'Počitadlo', is_home: 'Domov',
  fueled_at: 'Tankováno', counter_value: 'Stav počitadla', done_at: 'Provedeno', work_done: 'Práce', material: 'Materiál', done_by: 'Provedl', severity: 'Závažnost',
  shop: 'Obchod', doc_number: 'Číslo dokladu', paid_by: 'Kdo platil', rebill: 'Přeúčtovat', markup_pct: 'Přirážka %', unit_price_kc: 'Cena za jednotku', from_text: 'Odkud', to_text: 'Kam',
  resolved_at: 'Vyřešeno', resolution_note: 'Řešení', month: 'Měsíc', no_location: 'Bez polohy', payer: 'Pro koho', work: 'Popis práce',
};

export const STATUS: Record<string, string> = {
  draft: 'koncept', issued: 'vystavená', paid: 'zaplacená', cancelled: 'zrušená', preparing: 'připravuje se', running: 'běží', done: 'dokončená', invoiced: 'vyfakturovaná',
};

const DAY_COLUMN: Record<string, string> = { day_work_records: 'date', day_notes: 'date', order_expenses: 'date', order_items: 'date', visits: 'start_at', trips: 'start_at', fuel_entries: 'fueled_at', side_incomes: 'date' };
// Den je "nový", když v něm u mě nic z toho nebylo.
const DAY_TABLES = ['day_work_records', 'day_notes', 'visits', 'trips'];

const isoDay = (v: unknown): string | null => (typeof v !== 'string' ? null : /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : toIsoDate(new Date(v)));
const time = (v: unknown) => (typeof v === 'string' ? new Date(v).toLocaleTimeString('cs-CZ', { hour: 'numeric', minute: '2-digit' }) : '?');
const shorten = (s: string) => (s.length > 60 ? `${s.slice(0, 57)}…` : s);

export function buildPreview(c: Comparison, p: TransferPackage, mine: IssuerState): ImportPreview {
  const issuer = issuerAfterImport(mine, p.manifest.issuer ?? { who: 'sender', term: 0 }, p.manifest.scope.kind === 'all');
  const iIssue = issuer.role === 'me';
  const names = new Map<string, string>();
  const remember = (table: string, r: TransferRecord | null) => {
    if (r) names.set(itemKey(table, r.uuid), String(r.data.name ?? r.data.number ?? ''));
  };
  for (const i of c.items) {
    remember(i.table, i.local);
    remember(i.table, i.incoming);
  }
  for (const [table, rows] of Object.entries(p.records)) for (const r of rows) if (!names.has(itemKey(table, r.uuid))) remember(table, r);
  const name = (table: string, uuid: unknown) => (typeof uuid === 'string' ? names.get(itemKey(table, uuid)) || '' : '');
  const refs = new Map(SYNC_ENTITIES.map((e) => [e.table, e.refs ?? {}]));

  const value = (table: string, col: string, v: TransferValue | undefined): string => {
    if (v === null || v === undefined || v === '') return '–';
    if (v === 'bez-zakazky') return 'bez zakázky';
    const ref = refs.get(table)?.[col];
    if (col === 'invoice_batch_id') return 'ano';
    if (ref) return name(ref, v) || 'jiný záznam';
    if (Array.isArray(v)) return String(v.length);
    if (typeof v === 'object') return 'jiné';
    if (col === 'status') return STATUS[String(v)] ?? String(v);
    if (/^(is_|rebill$|no_location$)/.test(col)) return v ? 'ano' : 'ne';
    if (/_kc$/.test(col)) return formatKc(Number(v));
    if (/^(road_)?distance_m$/.test(col)) return `${formatNumberCs(Number(v) / 1000)} km`;
    if (/_at$/.test(col)) return `${new Date(String(v)).toLocaleDateString('cs-CZ')} ${time(v)}`;
    if (typeof v === 'number') return formatNumberCs(v);
    return shorten(v);
  };

  const headline = (table: string, r: TransferRecord): string => {
    const d = r.data;
    switch (table) {
      case 'day_work_records': {
        const times = d.time_from && d.time_to ? ` ${String(d.time_from)} – ${String(d.time_to)}` : '';
        return [`${name('work_categories', d.category_id) || 'Práce'} ${formatQuantity(Number(d.quantity), String(d.unit) as RateUnit)}${times}`, name('places', d.place_id)].filter(Boolean).join(' · ');
      }
      case 'visits':
        return `${name('places', d.place_id) || 'Neznámé místo'} ${time(d.start_at)} – ${d.end_at ? time(d.end_at) : 'probíhá'}`;
      case 'trips': {
        const km = d.km_override ?? Number(d.road_distance_m ?? d.distance_m) / 1000;
        return `${name('places', d.from_place_id) || d.from_text || '?'} → ${name('places', d.to_place_id) || d.to_text || '?'} · ${formatNumberCs(Math.round(Number(km) * 10) / 10)} km`;
      }
      case 'day_notes':
        return shorten(String(d.note)) || 'prázdná poznámka';
      case 'invoices':
        return `${d.status === 'draft' ? 'Koncept' : String(d.number)} · ${formatKc(Number(d.total_kc))} · ${STATUS[String(d.status)] ?? ''}`;
      case 'order_expenses':
        return `${String(d.description) || 'Výdaj'} · ${formatKc(Number(d.amount_kc))}`;
      case 'order_items':
        return `${String(d.description)} · ${formatNumberCs(Number(d.quantity))} ${String(d.unit)} × ${formatKc(Number(d.unit_price_kc))}`;
      case 'side_incomes':
        return [String(d.payer), String(d.work), formatKc(Number(d.amount_kc))].filter(Boolean).join(' · ');
      case 'fuel_entries':
        return `${formatNumberCs(Number(d.liters))} l`;
      case 'settings':
        return shorten(String(d.value));
      case 'logbook_months':
        return `${name('work_categories', d.category_id)} ${String(d.month)}`;
      case 'place_suggestions':
        return name('places', d.place_id);
      default:
        return shorten(String(d.name ?? d.description ?? d.work_done ?? KIND[table]));
    }
  };

  const toItem = (i: ImportItem): PreviewItem => {
    const r = (i.incoming ?? i.local)!;
    const column = DAY_COLUMN[i.table];
    const day = column ? isoDay(r.data[column]) : null;
    const differs =
      i.local && i.incoming
        ? [...new Set([...Object.keys(i.incoming.data), ...Object.keys(i.local.data)])].filter((k) => JSON.stringify(i.incoming!.data[k]) !== JSON.stringify(i.local!.data[k]))
        : [];
    const side = (x: TransferRecord | null): PreviewSide | null => {
      if (!x) return null;
      // Sekce může být na tomhle zařízení skrytá nebo zamčená: údaje jen tam, kde je třeba vybrat verzi.
      if (isSideIncome(i.table, i.uuid) && i.action !== 'conflict') return { headline: KIND.side_incomes, details: [], updatedAt: x.updatedAt };
      const details = differs.filter((k) => FIELD[k]).map((k) => `${FIELD[k]}: ${value(i.table, k, x.data[k])}`);
      if (differs.length > 0 && details.length === 0) details.push('liší se vnitřní údaje');
      if (i.local && i.incoming && differs.length === 0) details.push('liší se souřadnice');
      return { headline: headline(i.table, x), details, updatedAt: x.updatedAt };
    };
    const kind = KIND[i.table];
    const own = i.table === 'invoices' || r.data.name ? String(r.data.name ?? r.data.number) : '';
    return {
      key: itemKey(i.table, i.uuid),
      action: i.action as PreviewItem['action'],
      day,
      kind,
      title: day ? `${formatDayLong(day)} · ${kind}` : own ? `${kind} ${own}` : kind,
      mine: side(i.local),
      theirs: side(i.incoming),
    };
  };

  const mineDays = new Set<string>();
  const addedDays = new Set<string>();
  for (const i of c.items) {
    if (!DAY_TABLES.includes(i.table)) continue;
    const mine = i.local && isoDay(i.local.data[DAY_COLUMN[i.table]]);
    if (mine) mineDays.add(mine);
    const day = i.action === 'add' && i.incoming ? isoDay(i.incoming.data[DAY_COLUMN[i.table]]) : null;
    if (day) addedDays.add(day);
  }
  const count = (...a: MergeAction[]) => c.items.filter((i) => a.includes(i.action)).length;
  return {
    older: c.older,
    duplicateNumbers: c.duplicateNumbers,
    issuer: c.older || iIssue === (mine.role === 'me') ? null : iIssue ? 'me' : 'other',
    newDays: [...addedDays].filter((d) => !mineDays.has(d)).length,
    added: count('add'),
    changed: count('take'),
    deleted: count('delete'),
    unchanged: count('same', 'keep'),
    conflicts: c.items.filter((i) => i.action === 'conflict').map(toItem),
    changes: c.items
      .filter((i) => i.action === 'add' || i.action === 'take' || i.action === 'delete')
      .filter((i) => i.incoming ?? i.local)
      .map(toItem)
      .sort((a, b) => (a.day ?? '').localeCompare(b.day ?? '')),
  };
}
