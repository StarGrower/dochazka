// Čtení záznamu změn a jeho převod na text ("Množství: 8 → 7,5").
// Zápis dělají triggery (changeLogSchema.ts).

import { getDb } from './db';
import { formatKc, formatNumberCs, UNIT_SHORT } from './format';
import { FIELD, KIND, STATUS } from './transferPreview';
import type { RateUnit } from './types';

type Value = string | number | null;

export interface ChangeEntry {
  id: number;
  at: string; // ISO
  who: string; // "telefon" / "počítač"
  day: string | null;
  kind: string; // "Zápis práce"
  title: string;
  action: 'insert' | 'update' | 'delete';
  lines: { label: string; before: string | null; after: string | null }[];
}

const SETTING: Record<string, string> = {
  default_day_length_hours: 'Délka dne', rounding_minutes: 'Zaokrouhlení', rounding_mode: 'Směr zaokrouhlení', numpad_step_hours: 'Krok hodin',
  auto_subtract_break: 'Odečítat přestávku', break_minutes: 'Přestávka (min)', defaults_only_workdays: 'Výchozí položky jen v pracovní dny',
  weekend_surcharge_pct: 'Příplatek víkend %', holiday_surcharge_pct: 'Příplatek svátek %', day_note_required: 'Povinná poznámka', week_starts_monday: 'Týden od pondělí',
  logbook_allowance_kc_per_km: 'Náhrada za km', min_trip_meters: 'Nejkratší přejezd (m)', profile_name: 'Jméno', profile_ico: 'IČO', profile_dic: 'DIČ', profile_address: 'Adresa',
  profile_phone: 'Telefon', profile_email: 'E-mail', bank_account: 'Číslo účtu', default_due_days: 'Splatnost (dní)', vat_payer: 'Plátce DPH', registry_text: 'Zápis v rejstříku',
  purchase_markup_pct: 'Výchozí přirážka k nákupu %', invoice_purchases_split: 'Nákupy na faktuře rozepsat',
  report_day_order: 'Řazení výkazu', invoice_day_order: 'Řazení výpisu prací', invoice_reminder_template: 'Text upomínky',
};
const WORD: Record<string, string> = {
  transfer: 'převodem', cash: 'hotově', rates: 'podle sazeb', fixed: 'pevná', budget: 'rozpočet', material: 'materiál', transport: 'doprava', subcontract: 'subdodávka', other: 'jiné',
};

export function changeValue(col: string, v: Value): string | null {
  if (v === null || v === '') return null;
  if (col === 'unit' || col === 'default_unit') return UNIT_SHORT[v as RateUnit] ?? String(v);
  if (col === 'status') return STATUS[String(v)] ?? String(v);
  if (/^(payment|price_mode|category)$/.test(col)) return WORD[String(v)] ?? String(v);
  if (/^(is_|billable$|rebill$|invoice_batch_id$)/.test(col)) return v ? 'ano' : 'ne';
  if (/_kc$/.test(col)) return formatKc(Number(v));
  if (/_at$/.test(col)) return new Date(String(v)).toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', hour: 'numeric', minute: '2-digit' });
  if (/^(date|date_from|date_to|issue_date|due_date)$/.test(col)) return new Date(`${String(v)}T12:00:00`).toLocaleDateString('cs-CZ');
  if (typeof v === 'number') return formatNumberCs(v);
  return v;
}

const settingValue = (v: Value): string | null => {
  try {
    const x = JSON.parse(String(v)) as unknown;
    return x === null || x === '' ? null : typeof x === 'boolean' ? (x ? 'ano' : 'ne') : typeof x === 'number' ? formatNumberCs(x) : String(x);
  } catch {
    return v === null ? null : String(v);
  }
};

interface Row {
  id: number;
  at: string;
  device: string;
  table_name: string;
  day: string | null;
  title: string;
  action: ChangeEntry['action'];
  changes_json: string;
}

function toEntry(r: Row): ChangeEntry {
  const changes = Object.entries(JSON.parse(r.changes_json) as Record<string, [Value, Value]>);
  const setting = r.table_name === 'settings';
  // U nového a smazaného záznamu jen to, co opravdu něco říká.
  const telling = ([col, [o, n]]: [string, [Value, Value]]) =>
    col !== 'is_deleted' && (r.action === 'update' || (![null, '', 0].includes(o ?? n) && !(col === 'date' && r.day)));
  return {
    id: r.id,
    at: r.at,
    who: r.device === 'pocitac' ? 'počítač' : r.device,
    day: r.day,
    kind: KIND[r.table_name] ?? r.table_name,
    title: setting ? SETTING[r.title] ?? r.title : r.title,
    action: r.action,
    lines: changes.filter(telling).map(([col, [before, after]]) => ({
      label: setting ? '' : FIELD[col] ?? col,
      before: setting ? settingValue(before) : changeValue(col, before),
      after: setting ? settingValue(after) : changeValue(col, after),
    })),
  };
}

// Nejnovější první; `day` = jen změny jednoho dne.
export async function listChanges(options: { day?: string; limit: number; offset?: number }): Promise<ChangeEntry[]> {
  const rows = await (await getDb()).getAllAsync<Row>(
    `SELECT id, at, device, table_name, day, title, action, changes_json FROM change_log ${options.day ? 'WHERE day = ?' : ''} ORDER BY at DESC, id DESC LIMIT ? OFFSET ?`,
    [...(options.day ? [options.day] : []), options.limit, options.offset ?? 0]
  );
  return rows.map(toEntry);
}

// Úpravy udělané na tomhle zařízení od daného okamžiku (o ty se přijde při
// vrácení načtení).
// Příležitostné příjmy v záznamu nejsou, počítají se podle času úpravy.
export async function countOwnChanges(since: string): Promise<number> {
  const row = await (await getDb()).getFirstAsync<{ c: number }>(
    `SELECT (SELECT COUNT(*) FROM change_log WHERE at > ? AND device = COALESCE((SELECT value FROM sync_state WHERE key = 'device_kind'), 'telefon'))
       + (SELECT COUNT(*) FROM side_incomes WHERE updated_at > ?)
       + (SELECT COUNT(*) FROM sync_deleted WHERE table_name = 'side_incomes' AND deleted_at > ?) as c`,
    [since, since, since]
  );
  return row?.c ?? 0;
}

// Jak se zařízení v záznamu podepisuje (počítač při každém otevření).
export async function setDeviceKind(kind: 'telefon' | 'pocitac'): Promise<void> {
  await (await getDb()).runAsync("INSERT OR REPLACE INTO sync_state (key, value) VALUES ('device_kind', ?)", [kind]);
}
