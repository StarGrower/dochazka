// Datový model pro synchronizaci s počítačem (migrace v13) - popis tabulek,
// které se přenášejí, a SQL pro hlídání změn. Čistý modul bez DB, ať ho
// použije migrace (lib/db.ts), export (lib/transferData.ts) i testy.
//
// - Každý přenášený záznam má stálé `uuid` a `updated_at` (jen k zobrazení,
//   konflikty se poznají podle otisku obsahu - lib/transferMerge.ts).
// - Fyzicky smazaný řádek nechá stopu v `sync_deleted` (tombstone), jinak by
//   se při přenosu z druhé strany vrátil.
// - Vazby mezi záznamy jdou v balíčku přes uuid, ne přes místní čísla řádků.
// - Souřadnice (`geo`) jsou v balíčku oddělené od ostatních dat, ať jdou
//   vynechat a jejich vynechání nevypadalo jako změna záznamu.

export interface SyncEntity {
  table: string;
  // Záznam bez uuid: klíč tvoří tyto sloupce (odkazy se převedou na uuid).
  naturalKey?: string[];
  refs?: Record<string, string>; // sloupec -> tabulka, na kterou odkazuje
  // Odkazy, které samy o sobě nepřitáhnou odkazovaný záznam do částečného
  // exportu (jinak by "jedna zakázka" vytáhla i cizí data).
  softRefs?: string[];
  geo?: string[];
  skip?: string[]; // jen místní / velké sloupce (nejsou v data)
  where?: string; // které řádky se vůbec přenášejí
  // Sloupce přidané po verzi 14 a jejich výchozí hodnota. Výchozí hodnota se
  // do záznamu nepíše: otisk starších záznamů zůstane stejný jako před
  // aktualizací, jinak by první přenos po ní hlásil rozdíly, které nejsou.
  added?: Record<string, number | string | null>;
}

export const SYNC_ENTITIES: SyncEntity[] = [
  { table: 'people' },
  { table: 'machine_templates' },
  { table: 'work_categories', refs: { template_id: 'machine_templates', author_id: 'people' } },
  { table: 'places', refs: { author_id: 'people' }, geo: ['latitude', 'longitude'], skip: ['coords_hidden'] },
  { table: 'clients', refs: { author_id: 'people' } },
  { table: 'orders', refs: { client_id: 'clients', author_id: 'people' } }, // + místa zakázky (order_places)
  { table: 'invoice_batches', refs: { order_id: 'orders', author_id: 'people' } },
  {
    table: 'order_expenses',
    refs: { order_id: 'orders', invoice_batch_id: 'invoice_batches', paid_by: 'people', author_id: 'people' },
    added: { shop: '', doc_number: '', paid_by: null, note: '', rebill: 0, markup_pct: 0 },
  },
  { table: 'order_items', refs: { order_id: 'orders', invoice_batch_id: 'invoice_batches', author_id: 'people' } },
  { table: 'day_notes', naturalKey: ['date'] },
  {
    table: 'day_work_records',
    refs: { category_id: 'work_categories', trip_id: 'trips', place_id: 'places', order_id: 'orders', invoice_batch_id: 'invoice_batches', worker_id: 'people', author_id: 'people' },
    softRefs: ['trip_id'],
    added: { no_location: 0 },
  },
  {
    table: 'visits',
    refs: { place_id: 'places', author_id: 'people' },
    geo: ['unknown_latitude', 'unknown_longitude'],
    // staré automatické pobyty nahrazené v opravě 2 - jen balast
    where: "deleted_by IS NOT 'migration'",
  },
  {
    table: 'trips',
    refs: {
      from_place_id: 'places', to_place_id: 'places', vehicle_category_id: 'work_categories', work_record_id: 'day_work_records',
      order_id: 'orders', invoice_batch_id: 'invoice_batches', driver_id: 'people', author_id: 'people',
    },
    softRefs: ['work_record_id'],
    geo: ['from_latitude', 'from_longitude', 'to_latitude', 'to_longitude'],
    skip: ['logged_at'],
    added: { is_business: 0, is_manual: 0, from_text: '', to_text: '' },
  },
  { table: 'photos', skip: ['data'] }, // obrázek je v balíčku jako soubor
  { table: 'service_items', refs: { category_id: 'work_categories' } },
  { table: 'service_records', refs: { category_id: 'work_categories', service_item_id: 'service_items', author_id: 'people' } },
  { table: 'defects', refs: { category_id: 'work_categories', photo_id: 'photos', author_id: 'people' } },
  {
    table: 'fuel_entries',
    refs: { category_id: 'work_categories', counter_photo_id: 'photos', receipt_photo_id: 'photos', author_id: 'people' },
    geo: ['latitude', 'longitude'],
  },
  { table: 'fuel_stock_moves', refs: { fuel_entry_id: 'fuel_entries', author_id: 'people' } },
  { table: 'counter_readings', refs: { category_id: 'work_categories', photo_id: 'photos', fuel_entry_id: 'fuel_entries', author_id: 'people' }, softRefs: ['fuel_entry_id'] },
  {
    table: 'logbook_gaps',
    refs: { category_id: 'work_categories', driver_id: 'people' },
    // Nepřiřazené mezery si každé zařízení dopočítá samo (a při každém
    // přepočtu je zakládá znovu) - přenášejí se jen doplněné člověkem.
    where: "(driver_id IS NOT NULL OR note <> '')",
  },
  { table: 'logbook_months', naturalKey: ['category_id', 'month'], refs: { category_id: 'work_categories' } },
  { table: 'place_suggestions', naturalKey: ['place_id'], refs: { place_id: 'places', category_id: 'work_categories' } },
  // + položky, verze a upomínky uvnitř faktury
  {
    table: 'invoices',
    refs: { order_id: 'orders', client_id: 'clients', invoice_batch_id: 'invoice_batches', remainder_consumed_by: 'invoices', author_id: 'people' },
    softRefs: ['remainder_consumed_by'],
    added: { work_extras_json: null },
  },
  { table: 'settings', naturalKey: ['key'] }, // jen SHARED_SETTINGS
  { table: 'side_incomes' }, // jen na výslovnou volbu, viz isSideIncome
];

// Nastavení společné pro telefon i počítač. Ostatní (poloha, připomenutí,
// velikost písma, zálohy, interní stavy) patří zařízení a nepřenáší se.
export const SHARED_SETTINGS = [
  'default_day_length_hours', 'rounding_minutes', 'rounding_mode', 'numpad_step_hours', 'auto_subtract_break', 'break_minutes',
  'default_category_ids', 'defaults_only_workdays', 'weekend_surcharge_pct', 'holiday_surcharge_pct', 'day_note_required',
  'week_starts_monday', 'logbook_allowance_kc_per_km', 'min_trip_meters',
  'profile_name', 'profile_ico', 'profile_dic', 'profile_address', 'profile_phone', 'profile_email',
  'bank_account', 'default_due_days', 'vat_payer', 'registry_text', 'report_day_order', 'invoice_day_order', 'invoice_reminder_template',
  'purchase_markup_pct', 'invoice_purchases_split',
  'recent_custom_colors',
];

// Příležitostné příjmy: nikdy se nepřenášejí samy od sebe. Bez volby „Včetně
// příležitostných příjmů“ o nich balíček mlčí úplně (záznamy, stopy po
// smazaných, potvrzení, počty i hranice). Do záznamu změn se nepíšou.
const SIDE_INCOME_LIMIT = 'side_income_limit_kc';
export const isSideIncome = (table: string, key: unknown) => table === 'side_incomes' || (table === 'settings' && key === SIDE_INCOME_LIMIT);
export const SYNCED_SETTINGS = [...SHARED_SETTINGS, SIDE_INCOME_LIMIT];

export const UUID_SQL = 'lower(hex(randomblob(16)))';
export const NOW_SQL = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
// Import z počítače triggery vypne (jinak by vlastní zápis vypadal jako
// ruční změna a mazání podle balíčku by znovu vytvořilo tombstony).
export const ENABLED = "NOT EXISTS (SELECT 1 FROM sync_state WHERE key = 'triggers_off')";

export const SIDE_INCOMES_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS side_incomes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    uuid TEXT NOT NULL UNIQUE DEFAULT (${UUID_SQL}),
    date TEXT NOT NULL,
    payer TEXT NOT NULL DEFAULT '',
    work TEXT NOT NULL DEFAULT '',
    amount_kc REAL NOT NULL,
    payment TEXT NOT NULL DEFAULT 'cash',
    note TEXT NOT NULL DEFAULT '',
    updated_at TEXT
  );
`;

export const ORDER_ITEMS_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    uuid TEXT NOT NULL UNIQUE DEFAULT (${UUID_SQL}),
    order_id INTEGER NOT NULL,
    date TEXT,
    description TEXT NOT NULL,
    quantity REAL NOT NULL,
    unit TEXT NOT NULL,
    unit_price_kc REAL NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    invoice_batch_id INTEGER,
    is_deleted INTEGER NOT NULL DEFAULT 0,
    author_id INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (${NOW_SQL}),
    updated_at TEXT
  );
`;

export const SYNC_TABLES_SQL = `
  CREATE TABLE IF NOT EXISTS sync_state (
    key TEXT PRIMARY KEY NOT NULL,
    value TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sync_deleted (
    table_name TEXT NOT NULL,
    uuid TEXT NOT NULL,
    deleted_at TEXT NOT NULL,
    PRIMARY KEY (table_name, uuid)
  );
  CREATE TABLE IF NOT EXISTS sync_base (
    device_id TEXT NOT NULL,
    branch_id TEXT NOT NULL,
    table_name TEXT NOT NULL,
    uuid TEXT NOT NULL,
    hash TEXT NOT NULL,
    geo_hash TEXT,
    PRIMARY KEY (device_id, branch_id, table_name, uuid)
  );
  CREATE TABLE IF NOT EXISTS sync_peers (
    device_id TEXT NOT NULL,
    branch_id TEXT NOT NULL,
    last_seq INTEGER NOT NULL DEFAULT 0,
    last_package_id TEXT,
    person_name TEXT NOT NULL DEFAULT '',
    last_imported_at TEXT,
    PRIMARY KEY (device_id, branch_id)
  );
  CREATE TABLE IF NOT EXISTS sync_imports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    package_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    branch_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    imported_at TEXT NOT NULL,
    backup_path TEXT,
    summary_json TEXT NOT NULL DEFAULT '{}'
  );
`;

// Identita zařízení a větve dat. Větev se mění po obnově zálohy (historie
// se rozešla), zařízení i po "Smazat všechna data".
export const SYNC_IDENTITY_SQL = `
  INSERT OR IGNORE INTO sync_state (key, value) VALUES ('device_id', ${UUID_SQL});
  INSERT OR IGNORE INTO sync_state (key, value) VALUES ('branch_id', ${UUID_SQL});
  INSERT OR IGNORE INTO sync_state (key, value) VALUES ('export_seq', '0');
`;

// Po obnově zálohy: totéž zařízení, ale historie se rozešla.
export const NEW_SYNC_BRANCH_SQL = `
  UPDATE sync_state SET value = ${UUID_SQL} WHERE key = 'branch_id';
  UPDATE sync_state SET value = '0' WHERE key = 'export_seq';
`;

// Klíč záznamu bez uuid jako SQL výraz nad OLD / NEW (stejný tvar skládá
// naturalKeyOf v lib/transferData.ts).
export function naturalKeySql(e: SyncEntity, row: 'OLD' | 'NEW'): string {
  return (e.naturalKey as string[])
    .map((col) => {
      const ref = e.refs?.[col];
      return ref ? `COALESCE((SELECT uuid FROM ${ref} WHERE id = ${row}.${col}), '')` : `${row}.${col}`;
    })
    .join(" || '|' || ");
}

export function syncTriggersSql(): string {
  return SYNC_ENTITIES.map((e) => {
    const t = e.table;
    const only = t === 'settings' ? "AND NEW.key NOT LIKE 'internal.%'" : '';
    // updated_at: kdo si ho při změně nastaví sám, toho trigger nechá být.
    const touch = `
      CREATE TRIGGER IF NOT EXISTS sync_upd_${t} AFTER UPDATE ON ${t} WHEN NEW.updated_at IS OLD.updated_at ${only} AND ${ENABLED}
      BEGIN UPDATE ${t} SET updated_at = ${NOW_SQL} WHERE rowid = NEW.rowid; END;`;
    const key = (row: 'OLD' | 'NEW') => (e.naturalKey ? naturalKeySql(e, row) : `${row}.uuid`);
    const inserted = `
      CREATE TRIGGER IF NOT EXISTS sync_ins_${t} AFTER INSERT ON ${t} WHEN ${ENABLED} ${only}
      BEGIN
        UPDATE ${t} SET updated_at = ${NOW_SQL} WHERE rowid = NEW.rowid AND updated_at IS NULL;
        ${e.naturalKey && t !== 'settings' ? `DELETE FROM sync_deleted WHERE table_name = '${t}' AND uuid = ${key('NEW')};` : ''}
      END;`;
    const deleted =
      t === 'settings'
        ? ''
        : `
      CREATE TRIGGER IF NOT EXISTS sync_del_${t} AFTER DELETE ON ${t} WHEN ${ENABLED} ${e.naturalKey ? '' : 'AND OLD.uuid IS NOT NULL'}
      BEGIN INSERT OR REPLACE INTO sync_deleted (table_name, uuid, deleted_at) VALUES ('${t}', ${key('OLD')}, ${NOW_SQL}); END;`;
    return `DROP TRIGGER IF EXISTS trg_${t}_updated;${touch}${inserted}${deleted}`;
  }).join('\n');
}
