// QR Platba (SPAYD 1.0, ČBA) - text platby a QR kód jako SVG pro PDF
// faktury. Generuje se OFFLINE knihovnou `qrcode` (je v projektu jako
// závislost react-native-qrcode-svg), korekce chyb M.
//
// Přesné pořadí polí (ověřené v bance):
// SPD*1.0*ACC:{IBAN}*AM:{částka}*CC:CZK*RN:{JMÉNO}*PT:IP*MSG:FAKTURA {číslo}*X-VS:{VS}
// - částka s tečkou a 2 desetinnými místy
// - PT:IP = okamžitá platba; datum splatnosti (DT) se do QR nedává
// - RN (dodavatel) a MSG VELKÝMI bez diakritiky a "*", max 35 / 60 znaků

// eslint-disable-next-line @typescript-eslint/no-require-imports
const QRCode = require('qrcode') as {
  create: (text: string, opts: { errorCorrectionLevel: 'L' | 'M' | 'Q' | 'H' }) => { modules: { size: number; get: (row: number, col: number) => number | boolean } };
};

export interface SpaydInput {
  iban: string;
  amountKc: number;
  name: string; // jméno dodavatele (RN), '' = pole se vynechá
  vs: string;
  message: string;
}

export function stripDiacritics(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

const clean = (s: string) => s.replace(/\*/g, '').trim();

// Text do QR: VELKÝMI, bez diakritiky, jen běžné znaky, bez "*".
export function spaydText(text: string, max: number): string {
  return stripDiacritics(text)
    .toUpperCase()
    .replace(/[^\x20-\x7e]+/g, ' ')
    .replace(/\*/g, '')
    .replace(/ {2,}/g, ' ')
    .trim()
    .slice(0, max)
    .trim();
}

export function buildSpayd(p: SpaydInput): string {
  const fields = [
    'SPD',
    '1.0',
    `ACC:${clean(p.iban.replace(/\s/g, '').toUpperCase())}`,
    `AM:${(Math.round(p.amountKc * 100) / 100).toFixed(2)}`,
    'CC:CZK',
  ];
  const name = spaydText(p.name, 35);
  if (name) fields.push(`RN:${name}`);
  fields.push('PT:IP');
  const msg = spaydText(p.message, 60);
  if (msg) fields.push(`MSG:${msg}`);
  const vs = clean(p.vs);
  if (vs) fields.push(`X-VS:${vs}`);
  return fields.join('*');
}

// QR faktury - stejné pro PDF i obrázek k upomínce; null = bez účtu / hotově.
export function invoiceSpayd(inv: { number: string; totalKc: number; payment: string; supplier: { name: string; iban: string | null } }): string | null {
  if (inv.payment !== 'transfer' || !inv.supplier.iban) return null;
  return buildSpayd({ iban: inv.supplier.iban, amountKc: inv.totalKc, name: inv.supplier.name, vs: inv.number, message: `FAKTURA ${inv.number}` });
}

// Moduly QR kódu (korekce M) - stejné pro SVG v PDF i PNG k upomínce.
export const qrModules = (text: string) => QRCode.create(text, { errorCorrectionLevel: 'M' }).modules;

// Čtvercové SVG (viewBox v modulech, bez okrajů - okraj dělá rámeček v
// PDF). Tmavé moduly jako jedna cesta, ostré hrany.
export function qrSvg(text: string, sizeCss: string): string {
  const modules = qrModules(text);
  const n = modules.size;
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (modules.get(y, x)) d += `M${x} ${y}h1v1h-1z`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" width="${sizeCss}" height="${sizeCss}" shape-rendering="crispEdges" role="img" aria-label="QR Platba"><path d="${d}" fill="#000"/></svg>`;
}
