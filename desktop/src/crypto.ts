// Dešifrování balíčku .dprenos (WebCrypto ve WebView2) - protějšek
// TransferCrypto.swift v telefonu a scripts/dprenos-crypto.ts.

import { normalizePassword, transferError, type Envelope } from '../../packages/core/transferFormat';

const bytes = (base64: string) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

export async function openSealed({ header, aad, sealed }: Envelope, password: string): Promise<Uint8Array> {
  const secret = await crypto.subtle.importKey('raw', new TextEncoder().encode(normalizePassword(password)), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: bytes(header.salt), iterations: header.iterations }, secret, { name: 'AES-GCM', length: 256 }, false, ['decrypt']
  );
  try {
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(header.nonce), additionalData: aad as BufferSource, tagLength: 128 }, key, sealed as BufferSource));
  } catch {
    // Soubor je celý (součet v readEnvelope sedí), takže nesedí heslo.
    throw transferError('password');
  }
}
