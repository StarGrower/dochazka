// Šifrování balíčku .dprenos v Node - protějšek modules/dochazka-native/ios/
// TransferCrypto.swift (stejný formát, ověřuje scripts/transfer-check).

import { createCipheriv, createDecipheriv, pbkdf2Sync, randomBytes } from 'node:crypto';

import { buildEnvelope, buildPrefix, normalizePassword, PBKDF2_ITERATIONS, readEnvelope, TRANSFER_FORMAT, transferError } from '../lib/transferFormat';

const deriveKey = (password: string, salt: Buffer, iterations: number) => pbkdf2Sync(Buffer.from(normalizePassword(password), 'utf8'), salt, iterations, 32, 'sha256');

export function encryptTransfer(zip: Uint8Array, password: string, iterations = PBKDF2_ITERATIONS): Uint8Array {
  const salt = randomBytes(16);
  const nonce = randomBytes(12);
  const prefix = buildPrefix({
    format: TRANSFER_FORMAT, kdf: 'PBKDF2-HMAC-SHA256', iterations, salt: salt.toString('base64'), nonce: nonce.toString('base64'), cipher: 'AES-256-GCM',
  });
  const cipher = createCipheriv('aes-256-gcm', deriveKey(password, salt, iterations), nonce).setAAD(prefix);
  const sealed = Buffer.concat([cipher.update(zip), cipher.final(), cipher.getAuthTag()]);
  return buildEnvelope(prefix, sealed);
}

export function decryptTransfer(file: Uint8Array, password: string): Uint8Array {
  const { header, aad, sealed } = readEnvelope(file);
  const key = deriveKey(password, Buffer.from(header.salt, 'base64'), header.iterations);
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(header.nonce, 'base64'), { authTagLength: 16 }).setAAD(aad);
  decipher.setAuthTag(sealed.subarray(sealed.length - 16));
  try {
    return Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - 16)), decipher.final()]);
  } catch {
    // Soubor je celý (součet v readEnvelope sedí), takže nesedí heslo.
    throw transferError('password');
  }
}
