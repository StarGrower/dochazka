// QR kód jako PNG (příloha upomínky) - čistě v JS, bez nativní knihovny:
// 1bitová šedá, pixely zabalené zlibem z fflate. Kolem kódu je bílý okraj
// 4 moduly, který QR potřebuje, aby ho banka přečetla i na tmavém pozadí.

import { zlibSync } from 'fflate';

import { qrModules } from './spayd';

const QUIET = 4;
const SCALE = 12; // px na modul

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  let crc = 0xffffffff;
  for (let i = 4; i < 8 + data.length; i++) crc = CRC[(crc ^ out[i]) & 0xff] ^ (crc >>> 8);
  view.setUint32(8 + data.length, (crc ^ 0xffffffff) >>> 0);
  return out;
}

export function qrPng(text: string): Uint8Array {
  const modules = qrModules(text);
  const size = (modules.size + 2 * QUIET) * SCALE;
  const stride = 1 + Math.ceil(size / 8); // 1 bajt filtru + bity řádku
  const raw = new Uint8Array(stride * size);
  for (let y = 0; y < size; y++) {
    const row = Math.floor(y / SCALE) - QUIET;
    for (let x = 0; x < size; x++) {
      const col = Math.floor(x / SCALE) - QUIET;
      const dark = row >= 0 && col >= 0 && row < modules.size && col < modules.size && modules.get(row, col);
      if (!dark) raw[y * stride + 1 + (x >> 3)] |= 0x80 >> (x & 7); // 1 = bílá
    }
  }
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, size);
  view.setUint32(4, size);
  header.set([1, 0, 0, 0, 0], 8); // 1 bit, stupně šedi
  const parts = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', zlibSync(raw)), chunk('IEND', new Uint8Array(0))];
  const png = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) {
    png.set(p, at);
    at += p.length;
  }
  return png;
}
