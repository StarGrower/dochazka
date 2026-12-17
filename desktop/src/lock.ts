// Zámek appky: heslo, záchranný kód a Windows Hello. Chrání před zvědavým
// kolegou u zapnutého počítače, databázi nešifruje. Nastavení je ve společné
// databázi počítače, do telefonu se nepřenáší.

import { normalizePassword, PBKDF2_ITERATIONS } from '../../packages/core/transferFormat';
import { getPreference, setPreference } from './profiles';

export interface LockConfig {
  salt: string;
  iterations: number;
  password: string; // otisky, ne samotné heslo a kód
  code: string;
  hello: boolean;
  minutes: number; // bez práce s appkou; 0 = jen při spuštění
}

export const MIN_LOCK_PASSWORD = 6;
export const IDLE_CHOICES = [5, 15, 30, 60, 0];
const KEY = 'zamek';
export const sideIncomeLockKey = (personId: string) => `zamek-prijmy|${personId}`; // každý má vlastní

export async function loadLock(key = KEY): Promise<LockConfig | null> {
  const saved = await getPreference(key);
  return saved ? (JSON.parse(saved) as LockConfig) : null;
}
export const saveLock = (config: LockConfig | null, key = KEY) => setPreference(key, config ? JSON.stringify(config) : '');

async function fingerprint(secret: string, salt: string, iterations: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations }, key, 256);
  return btoa(String.fromCharCode(...new Uint8Array(bits)));
}

// Bez znaků, které se při opisování pletou (0/O, 1/I/L).
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 16;
const plainCode = (text: string) => text.toUpperCase().replace(/[^A-Z0-9]/g, '');

function newCode(): string {
  let code = '';
  while (code.length < CODE_LENGTH) {
    const [n] = crypto.getRandomValues(new Uint8Array(1));
    if (n < ALPHABET.length * 8) code += ALPHABET[n % ALPHABET.length];
  }
  return code;
}

export async function createLock(password: string, options: Pick<LockConfig, 'hello' | 'minutes'>): Promise<{ config: LockConfig; code: string }> {
  const salt = crypto.randomUUID();
  const code = newCode();
  const config = {
    ...options,
    salt,
    iterations: PBKDF2_ITERATIONS,
    password: await fingerprint(normalizePassword(password), salt, PBKDF2_ITERATIONS),
    code: await fingerprint(code, salt, PBKDF2_ITERATIONS),
  };
  return { config, code: code.match(/.{4}/g)!.join('-') };
}

export type UnlockedBy = 'password' | 'code' | 'hello';

export async function checkSecret(config: LockConfig, text: string): Promise<UnlockedBy | null> {
  if ((await fingerprint(normalizePassword(text), config.salt, config.iterations)) === config.password) return 'password';
  const code = plainCode(text);
  return code.length === CODE_LENGTH && (await fingerprint(code, config.salt, config.iterations)) === config.code ? 'code' : null;
}

// Zavolá `lock` po době bez myši a klávesnice. Po probuzení počítače zamkne
// hned první pohyb myší, i když časovač mezitím neběžel.
export function watchIdle(minutes: number, lock: () => void): () => void {
  let last = Date.now();
  const check = () => Date.now() - last >= minutes * 60_000;
  const active = () => {
    if (check()) lock();
    else last = Date.now();
  };
  const events = ['pointermove', 'pointerdown', 'keydown', 'wheel'] as const;
  for (const e of events) window.addEventListener(e, active, { capture: true, passive: true });
  const timer = setInterval(() => check() && lock(), 5_000);
  return () => {
    clearInterval(timer);
    for (const e of events) window.removeEventListener(e, active, { capture: true });
  };
}
