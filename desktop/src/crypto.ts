// Šifra balíčku .dprenos (WebCrypto ve WebView2) - protějšek
// TransferCrypto.swift v telefonu a scripts/dprenos-crypto.ts.

import { buildEnvelope, buildPrefix, normalizePassword, PBKDF2_ITERATIONS, TRANSFER_FORMAT, transferError, type Envelope, type TransferHeader } from '../../packages/core/transferFormat';

const bytes = (base64: string) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

const base64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));

async function keyFrom(password: string, header: TransferHeader): Promise<CryptoKey> {
  const secret = await crypto.subtle.importKey('raw', new TextEncoder().encode(normalizePassword(password)), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: bytes(header.salt), iterations: header.iterations }, secret, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
const gcm = (header: TransferHeader, aad: Uint8Array) => ({ name: 'AES-GCM', iv: bytes(header.nonce), additionalData: aad as BufferSource, tagLength: 128 });

export async function openSealed({ header, aad, sealed }: Envelope, password: string): Promise<Uint8Array> {
  const key = await keyFrom(password, header);
  try {
    return new Uint8Array(await crypto.subtle.decrypt(gcm(header, aad), key, sealed as BufferSource));
  } catch {
    // Soubor je celý (součet v readEnvelope sedí), takže nesedí heslo.
    throw transferError('password');
  }
}

// Celý soubor .dprenos; sůl a nonce pokaždé nové.
export async function seal(zip: Uint8Array, password: string): Promise<Uint8Array> {
  const random = (n: number) => base64(crypto.getRandomValues(new Uint8Array(n)));
  const header: TransferHeader = { format: TRANSFER_FORMAT, kdf: 'PBKDF2-HMAC-SHA256', iterations: PBKDF2_ITERATIONS, salt: random(16), nonce: random(12), cipher: 'AES-256-GCM' };
  const prefix = buildPrefix(header);
  return buildEnvelope(prefix, new Uint8Array(await crypto.subtle.encrypt(gcm(header, prefix), await keyFrom(password, header), zip as BufferSource)));
}
