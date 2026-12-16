// Rozhraní databáze pro společné jádro. Telefon ho plní přes expo-sqlite
// (lib/db.ts), počítač přes příkazy v Rustu (desktop/src/platform), testy
// přes node:sqlite. Metody mají stejný tvar jako expo-sqlite.

export type BindValue = string | number | null | boolean | Uint8Array;

export interface Database {
  readonly databasePath: string; // s lomítky /, i na Windows
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, params?: BindValue[]): Promise<{ lastInsertRowId: number; changes: number }>;
  getFirstAsync<T>(sql: string, params?: BindValue[]): Promise<T | null>;
  getAllAsync<T>(sql: string, params?: BindValue[]): Promise<T[]>;
  withExclusiveTransactionAsync(task: (txn: Database) => Promise<void>): Promise<void>;
  closeAsync(): Promise<void>;
}

export interface DatabaseDriver {
  open(name: string): Promise<Database>;
  remove(name: string): Promise<void>;
}

let driver: DatabaseDriver | null = null;

export function setDatabaseDriver(d: DatabaseDriver): void {
  driver = d;
}

export function databaseDriver(): DatabaseDriver {
  if (!driver) throw new Error('Databáze není připravená (chybí setDatabaseDriver).');
  return driver;
}
