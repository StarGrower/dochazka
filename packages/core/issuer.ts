// Kdo vystavuje faktury. Vystavuje jen jedno zařízení, jinak by dvě faktury
// dostaly stejné číslo; druhé píše koncepty.
//
// Roli předává dosavadní vystavovatel v balíčku se všemi daty: přestane
// vystavovat hned, druhý začne po načtení. Nikdy tak nevystavují obě, nejvýš
// chvíli žádné. `term` roste s každým předáním nebo převzetím, takže starší
// zpráva novější stav nepřepíše.

import { getDb } from './db';
import type { BindValue, Database } from './database';

export type IssuerRole = 'me' | 'offered' | 'other'; // offered = předáno, druhá strana to ještě nepotvrdila

export interface IssuerState {
  role: IssuerRole;
  term: number;
}

// V balíčku: kdo vystavuje z pohledu odesílatele.
export interface TransferIssuer {
  who: 'sender' | 'receiver' | 'other';
  term: number;
}

type Reader = Pick<Database, 'getAllAsync'>;

export async function getIssuer(db?: Reader): Promise<IssuerState> {
  const rows = await (db ?? (await getDb())).getAllAsync<{ key: string; value: string }>("SELECT key, value FROM sync_state WHERE key IN ('issuer', 'issuer_term', 'device_kind')");
  const get = (key: string) => rows.find((r) => r.key === key)?.value;
  // Dokud se nikdy nic nepředalo, vystavuje telefon.
  return { role: (get('issuer') as IssuerRole | undefined) ?? (get('device_kind') === 'pocitac' ? 'other' : 'me'), term: Number(get('issuer_term') ?? 0) };
}

const SAVE = "INSERT OR REPLACE INTO sync_state (key, value) VALUES ('issuer', ?), ('issuer_term', ?)";
const params = (s: IssuerState): BindValue[] => [s.role, String(s.term)];

export const saveIssuer = async (s: IssuerState, db?: Pick<Database, 'runAsync'>): Promise<void> => {
  await (db ?? (await getDb())).runAsync(SAVE, params(s));
};

export const ISSUER_ERROR = 'Faktury teď vystavuje druhé zařízení. Tady jde uložit koncept.';
export async function requireIssuer(): Promise<void> {
  if ((await getIssuer()).role !== 'me') throw new Error(ISSUER_ERROR);
}

// Ruční převzetí (druhé zařízení je ztracené nebo rozbité). Ptá se a
// varuje obrazovka.
export async function takeOverIssuing(): Promise<void> {
  const { term } = await getIssuer();
  await saveIssuer({ role: 'me', term: term + 1 });
}

// Co napsat do balíčku a co si po jeho uložení zapamatovat. Nepotvrzené
// předání se opakuje v každém dalším balíčku se všemi daty.
export function issuerForPackage(s: IssuerState, handOver: boolean, full: boolean): { issuer: TransferIssuer; after: IssuerState } {
  if (handOver) {
    if (!full) throw new Error('Předat vystavování jde jen se všemi daty.');
    if (s.role !== 'me') throw new Error(ISSUER_ERROR);
    const term = s.term + 1;
    return { issuer: { who: 'receiver', term }, after: { role: 'offered', term } };
  }
  const who = s.role === 'me' ? 'sender' : s.role === 'offered' && full ? 'receiver' : 'other';
  return { issuer: { who, term: s.term }, after: s };
}

// Stav po načtení balíčku.
export function issuerAfterImport(mine: IssuerState, theirs: TransferIssuer, full: boolean): IssuerState {
  if (theirs.term < mine.term) return mine;
  if (theirs.term === mine.term) return mine.role === 'offered' && theirs.who === 'sender' ? { ...mine, role: 'other' } : mine;
  // Předání bez všech dat by mohlo vynechat faktury, a tím i čísla.
  if (theirs.who === 'receiver' && !full) return mine;
  return { role: theirs.who === 'receiver' ? 'me' : 'other', term: theirs.term };
}

// Po návratu ke starší databázi (vrácení přenosu, obnova zálohy) platí
// současná role, ale vystavovat nesmí nikdo, kdo v té databázi nevystavoval:
// chyběly by mu faktury druhé strany.
export const issuerAfterRollback = (now: IssuerState, restored: IssuerState): IssuerState => (now.role === 'me' && restored.role !== 'me' ? restored : now);
