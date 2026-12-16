// Databáze v telefonu: připojení přes expo-sqlite. Schéma, migrace a dotazy
// jsou ve společném jádru (packages/core/db.ts).
import * as SQLite from 'expo-sqlite';

import { setDatabaseDriver, type Database } from '../packages/core/database';

// Stejné metody, jen expo-sqlite má parametry popsané přetížením, které
// TypeScript s volitelným polem neporovná.
setDatabaseDriver({
  open: async (name) => (await SQLite.openDatabaseAsync(name)) as unknown as Database,
  remove: (name) => SQLite.deleteDatabaseAsync(name),
});

export type { Database } from '../packages/core/database';
export * from '../packages/core/db';
