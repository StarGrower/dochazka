// Záznam změn (migrace v14): kdo, kdy, co a jaká byla předchozí hodnota.
// Jen SQL bez databáze (migrace v db.ts, testy); čtení je v changeLog.ts.
//
// NETRIVIÁLNÍ ROZHODNUTÍ
// - Zapisují ho triggery, takže na žádnou úpravu nejde zapomenout. Import
//   má triggery vypnuté (triggers_off) - jeho změny přijdou v balíčku už
//   zapsané zařízením, kde vznikly.
// - Odkazy se ukládají rovnou jako názvy (stroj, místo, zakázka), ať je
//   záznam čitelný i po smazání toho, na co odkazoval.
// - Jen to, co udělal člověk: přepočty pobytů a přejezdů se nezapisují.
//   Souřadnice se nezapisují nikdy.

import { ENABLED, naturalKeySql, NOW_SQL, SHARED_SETTINGS, SYNC_ENTITIES, UUID_SQL } from './syncSchema';

interface Logged {
  cols: string[];
  title?: string; // SQL nad řádkem, $ = OLD / NEW
  day?: string;
  when?: string; // jen některé řádky
}

const nameOf = (table: string, ref: string) => `(SELECT name FROM ${table} WHERE id = ${ref})`;
const localDay = (col: string) => `date($.${col}, 'localtime')`;
const ORDER_NAME = (ref: string) => `CASE WHEN ${ref} = -1 THEN 'bez zakázky' ELSE ${nameOf('orders', ref)} END`;

// Nastavení, které je uvnitř seznam místních čísel nebo barev, není čitelné.
const LOGGED_SETTINGS = SHARED_SETTINGS.filter((k) => k !== 'default_category_ids' && k !== 'recent_custom_colors');

export const LOGGED: Record<string, Logged> = {
  day_work_records: {
    cols: ['date', 'category_id', 'quantity', 'unit', 'rate_kc', 'surcharge_pct', 'time_from', 'time_to', 'place_id', 'order_id', 'worker_id', 'note', 'invoice_batch_id'],
    title: nameOf('work_categories', '$.category_id'),
    day: '$.date',
  },
  day_notes: { cols: ['note'], day: '$.date' },
  visits: { cols: ['start_at', 'end_at', 'place_id', 'is_deleted'], title: nameOf('places', '$.place_id'), day: localDay('start_at'), when: "($.source = 'manual' OR $.deleted_by IS 'user')" },
  trips: {
    cols: ['km_override', 'is_private', 'is_business', 'vehicle_category_id', 'order_id', 'purpose', 'driver_id', 'from_text', 'to_text', 'is_deleted'],
    title: `COALESCE(${nameOf('places', '$.from_place_id')}, NULLIF($.from_text, ''), '?') || ' → ' || COALESCE(${nameOf('places', '$.to_place_id')}, NULLIF($.to_text, ''), '?')`,
    day: localDay('start_at'),
    when: "($.user_edited = 1 OR $.order_manual = 1 OR $.deleted_by IS 'user')",
  },
  orders: { cols: ['name', 'client_id', 'status', 'price_mode', 'fixed_price_kc', 'budget_kc', 'date_from', 'date_to', 'note', 'is_deleted'], title: '$.name' },
  clients: { cols: ['name', 'ico', 'dic', 'address', 'note', 'is_deleted'], title: '$.name' },
  order_expenses: {
    cols: ['date', 'amount_kc', 'description', 'category', 'shop', 'doc_number', 'paid_by', 'note', 'rebill', 'markup_pct', 'order_id', 'is_deleted'],
    title: '$.description',
    day: '$.date',
  },
  order_items: { cols: ['date', 'description', 'quantity', 'unit', 'unit_price_kc', 'note', 'order_id', 'invoice_batch_id', 'is_deleted'], title: '$.description', day: '$.date' },
  invoices: { cols: ['number', 'client_id', 'status', 'issue_date', 'due_date', 'payment', 'total_kc', 'paid_at', 'is_deleted'], title: '$.number' },
  people: { cols: ['name', 'rate_hour_kc', 'rate_day_kc', 'billable', 'is_deleted'], title: '$.name' },
  work_categories: {
    cols: ['name', 'rate_hour_kc', 'rate_day_kc', 'rate_km_kc', 'default_unit', 'weekend_pct', 'holiday_pct', 'plate', 'counter_unit', 'is_deleted'],
    title: '$.name',
  },
  places: { cols: ['name', 'radius_m', 'is_home', 'is_private', 'is_deleted'], title: '$.name' },
  fuel_entries: { cols: ['category_id', 'fueled_at', 'liters', 'price_total_kc', 'counter_value', 'payment', 'note', 'is_deleted'], title: nameOf('work_categories', '$.category_id'), day: localDay('fueled_at') },
  service_records: { cols: ['done_at', 'counter_value', 'work_done', 'material', 'done_by', 'note', 'is_deleted'], title: nameOf('work_categories', '$.category_id') },
  defects: { cols: ['description', 'severity', 'resolved_at', 'resolution_note', 'is_deleted'], title: nameOf('work_categories', '$.category_id') },
  logbook_months: { cols: ['month'], title: nameOf('work_categories', '$.category_id') },
  settings: { cols: ['value'], title: '$.key', when: `$.key IN (${LOGGED_SETTINGS.map((k) => `'${k}'`).join(', ')})` },
};

export const CHANGE_LOG_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS change_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    uuid TEXT NOT NULL UNIQUE DEFAULT (${UUID_SQL}),
    at TEXT NOT NULL,
    device TEXT NOT NULL,
    table_name TEXT NOT NULL,
    record_uuid TEXT NOT NULL,
    day TEXT,
    title TEXT NOT NULL DEFAULT '',
    action TEXT NOT NULL,
    changes_json TEXT NOT NULL DEFAULT '{}'
  );
  CREATE INDEX IF NOT EXISTS idx_change_log_day ON change_log (day);
  CREATE INDEX IF NOT EXISTS idx_change_log_record ON change_log (table_name, record_uuid);
  CREATE INDEX IF NOT EXISTS idx_change_log_at ON change_log (at);
`;

export function changeLogTriggersSql(): string {
  return Object.entries(LOGGED)
    .map(([table, l]) => {
      const entity = SYNC_ENTITIES.find((e) => e.table === table)!;
      const on = (sql: string | undefined, row: 'OLD' | 'NEW') => (sql ?? 'NULL').replace(/\$/g, row);
      const value = (col: string, row: 'OLD' | 'NEW') => {
        const ref = entity.refs?.[col];
        const raw = `${row}.${col}`;
        if (col === 'invoice_batch_id') return `CASE WHEN ${raw} IS NOT NULL THEN 1 END`;
        return ref === 'orders' ? ORDER_NAME(raw) : ref ? nameOf(ref, raw) : raw;
      };
      const write = (row: 'OLD' | 'NEW', action: string, before: boolean, after: boolean) => `
        INSERT INTO change_log (at, device, table_name, record_uuid, day, title, action, changes_json)
        SELECT ${NOW_SQL}, COALESCE((SELECT value FROM sync_state WHERE key = 'device_kind'), 'telefon'), '${table}',
          COALESCE(${entity.naturalKey ? naturalKeySql(entity, row) : `${row}.uuid`}, ''), ${on(l.day, row)}, COALESCE(${on(l.title, row)}, ''), ${action},
          (SELECT json_group_object(c, json_array(o, n)) FROM (
            ${l.cols.map((c) => `SELECT '${c}' AS c, ${before ? value(c, 'OLD') : 'NULL'} AS o, ${after ? value(c, 'NEW') : 'NULL'} AS n`).join(' UNION ALL ')}
          ) WHERE o IS NOT n);`;
      const allowed = (row: 'OLD' | 'NEW') => `${ENABLED}${l.when ? ` AND ${on(l.when, row)}` : ''}`;
      const changed = l.cols.map((c) => `OLD.${c} IS NOT NEW.${c}`).join(' OR ');
      const soft = l.cols.includes('is_deleted') ? "CASE WHEN OLD.is_deleted = 0 AND NEW.is_deleted = 1 THEN 'delete' ELSE 'update' END" : "'update'";
      const hasUuid = !entity.naturalKey;
      return `
      CREATE TRIGGER IF NOT EXISTS log_ins_${table} AFTER INSERT ON ${table} WHEN ${allowed('NEW')} ${hasUuid ? 'AND NEW.uuid IS NOT NULL' : ''}
      BEGIN ${write('NEW', "'insert'", false, true)} END;
      ${
        hasUuid
          ? // starším tabulkám dává uuid až trigger po vložení
            `CREATE TRIGGER IF NOT EXISTS log_uuid_${table} AFTER UPDATE ON ${table} WHEN OLD.uuid IS NULL AND NEW.uuid IS NOT NULL AND ${allowed('NEW')}
      BEGIN ${write('NEW', "'insert'", false, true)} END;`
          : ''
      }
      CREATE TRIGGER IF NOT EXISTS log_upd_${table} AFTER UPDATE ON ${table} WHEN (${changed}) AND ${allowed('NEW')}
      BEGIN ${write('NEW', soft, true, true)} END;
      CREATE TRIGGER IF NOT EXISTS log_del_${table} AFTER DELETE ON ${table} WHEN ${allowed('OLD')}
      BEGIN ${write('OLD', "'delete'", true, false)} END;`;
    })
    .join('\n');
}
