// Soubor .dprenos ze Swiftu (telefon) musí otevřít Node a naopak, se
// stejnými hláškami. Spouští run.sh na macOS; jen vymyšlená data.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs';

import { BACKUP_MAGIC, TRANSFER_MESSAGES } from '../../lib/transferFormat';
import { decryptTransfer, encryptTransfer } from '../dprenos-crypto';

const [binary, dir] = process.argv.slice(2);
const PASSWORD = 'Příliš žluťoučký kůň';
const swift = (mode: string, input: Uint8Array, password = PASSWORD) => {
  fs.writeFileSync(`${dir}/vstup`, input);
  fs.rmSync(`${dir}/vystup`, { force: true });
  const r = spawnSync(binary, [mode, `${dir}/vstup`, `${dir}/vystup`, password], { encoding: 'utf8' });
  return { error: r.stderr.trim(), output: r.status === 0 ? fs.readFileSync(`${dir}/vystup`) : null };
};

for (const size of [0, 1, 100_000, 5_000_000]) {
  const plain = randomBytes(size);
  const fromSwift = swift('encrypt', plain);
  assert.ok(fromSwift.output, fromSwift.error);
  assert.ok(plain.equals(Buffer.from(decryptTransfer(fromSwift.output, PASSWORD))), `Swift -> Node, ${size} B`);
  const back = swift('decrypt', encryptTransfer(plain, PASSWORD), ` ${PASSWORD.normalize('NFD')} `);
  assert.ok(back.output?.equals(plain), `Node -> Swift, ${size} B: ${back.error}`);
}

const file = encryptTransfer(randomBytes(1000), PASSWORD);
const broken = file.slice();
broken[300] ^= 1;
assert.equal(swift('decrypt', file, 'jiné dlouhé heslo').error, TRANSFER_MESSAGES.password);
assert.equal(swift('decrypt', broken).error, TRANSFER_MESSAGES.corrupt);
assert.equal(swift('decrypt', file.slice(0, 500)).error, TRANSFER_MESSAGES.corrupt);
assert.equal(swift('decrypt', Buffer.from(`${BACKUP_MAGIC}${'x'.repeat(99)}`)).error, TRANSFER_MESSAGES.is_backup);
assert.equal(swift('decrypt', Buffer.from(`DPRENOS2${'x'.repeat(99)}`)).error, TRANSFER_MESSAGES.newer);
assert.equal(swift('decrypt', Buffer.from('cokoliv jiného')).error, TRANSFER_MESSAGES.not_transfer);
console.log('Swift <-> Node OK');
