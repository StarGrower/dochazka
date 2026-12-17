// Co si tohle zařízení pamatuje o druhé straně kvůli pořadí přenosů (viz
// newerBase v transferMerge.ts). V sync_state, klíč "prenos|zařízení|větev".
//
// Příležitostné příjmy v balíčku většinou nejsou, takže obecné "načetli můj
// balíček" o nich nic neříká. Pořadí balíčků s nimi se proto vede zvlášť.

import { getDb } from './db';
import type { Database } from './database';

interface Stored {
  myBranch: string; // po obnově zálohy se čísla balíčků rozejdou a údaje neplatí
  exportSeq: number; // moje pořadí balíčku při posledním načtení od nich
  full: number; // pořadí posledního načteného balíčku se všemi daty
  seenAtFull: number; // co v něm potvrdili, že načetli ode mě
}

export type Channel = '' | 'prijmy';
const keyOf = (deviceId: string, branchId: string, channel: Channel) => `prenos${channel && `-${channel}`}|${deviceId}|${branchId}`;

async function read(db: Pick<Database, 'getFirstAsync'>, key: string): Promise<Stored | null> {
  const row = await db.getFirstAsync<{ value: string }>('SELECT value FROM sync_state WHERE key = ?', [key]);
  return row && (JSON.parse(row.value) as Stored);
}

export async function getPeerState(deviceId: string, branchId: string, myBranch: string, channel: Channel = ''): Promise<{ exportSeq: number; seenAtFull: number } | null> {
  const s = await read(await getDb(), keyOf(deviceId, branchId, channel));
  return s && s.myBranch === myBranch && s.full > 0 ? s : null;
}

export async function savePeerState(
  db: Database,
  p: { deviceId: string; branchId: string; seq: number; full: boolean; myBranch: string; exportSeq: number; seen: number },
  channel: Channel = ''
): Promise<void> {
  const key = keyOf(p.deviceId, p.branchId, channel);
  const old = await read(db, key);
  const next: Stored = {
    myBranch: p.myBranch,
    exportSeq: p.exportSeq,
    full: p.full ? p.seq : old?.full ?? 0,
    seenAtFull: p.full ? p.seen : old?.myBranch === p.myBranch ? old.seenAtFull : -1,
  };
  await db.runAsync('INSERT OR REPLACE INTO sync_state (key, value) VALUES (?, ?)', [key, JSON.stringify(next)]);
}

// Do balíčku: co jsem od koho naposledy načetl.
export async function seenPackages(channel: Channel = ''): Promise<{ deviceId: string; branchId: string; any: number; full: number }[]> {
  const db = await getDb();
  const peers = await db.getAllAsync<{ deviceId: string; branchId: string; any: number }>('SELECT device_id as deviceId, branch_id as branchId, last_seq as "any" FROM sync_peers');
  const out = [];
  for (const x of peers) {
    const full = (await read(db, keyOf(x.deviceId, x.branchId, channel)))?.full ?? 0;
    out.push({ ...x, any: channel ? full : x.any, full });
  }
  return out;
}
