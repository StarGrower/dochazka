// Testy ARES (lib/ares.ts) s podvrženou sítí - kontrola IČO, co se posílá
// na server, převod odpovědi a chybové stavy. Spuštění: npm run test:ares
// Tvar odpovědí podle skutečného API (subjekt = Ministerstvo financí).

import assert from 'node:assert/strict';

import { aresByIco, aresChanges, AresError, aresSearch, formatAresAddress, icoValid, normalizeIco } from '../lib/ares';

type Call = { url: string; init: RequestInit };
const calls: Call[] = [];
function mock(status: number, body: unknown) {
  calls.length = 0;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return { status, json: async () => body };
  }) as unknown as typeof fetch;
}

const MF = {
  ico: '00006947', obchodniJmeno: 'Ministerstvo financí', dic: 'CZ00006947',
  sidlo: { nazevObce: 'Praha', psc: 11800, textovaAdresa: 'Letenská 525/15, Malá Strana, 11800 Praha 1' },
};

const tests: [string, () => void | Promise<void>][] = [
  ['IČO: kontrolní číslice mod 11, doplnění nul', () => {
    for (const ok of ['00006947', '6947', '99999994', '98765434', '25596641']) assert.ok(icoValid(ok), ok);
    for (const bad of ['00006948', '12345678', '', '123456789', 'abc', '00000000', '0']) assert.ok(!icoValid(bad), bad);
    assert.equal(normalizeIco(' 69 47 '), '00006947');
  }],
  ['neplatné IČO se ohlásí bez dotazu na server', async () => {
    mock(200, MF);
    await assert.rejects(aresByIco('12345678'), (e: Error) => e instanceof AresError && /není platné/.test(e.message));
    assert.equal(calls.length, 0);
  }],
  ['detail: jen IČO v adrese, převod jména, adresy a DIČ', async () => {
    mock(200, MF);
    const s = await aresByIco('6947');
    assert.deepEqual(s, { name: 'Ministerstvo financí', ico: '00006947', dic: 'CZ00006947', address: 'Letenská 525/15, Malá Strana, 118 00 Praha 1', town: 'Praha' });
    assert.equal(calls[0].url, 'https://ares.gov.cz/ekonomicke-subjekty-v-be/rest/ekonomicke-subjekty/00006947');
    assert.equal(calls[0].init.method, 'GET');
    assert.equal(calls[0].init.body, undefined);
    assert.equal(formatAresAddress('č.p. 21, 37853 Strmilov'), 'č.p. 21, 378 53 Strmilov');
    assert.equal(formatAresAddress('Ulice 12345, 60200 Brno'), 'Ulice 12345, 602 00 Brno');
  }],
  ['nenalezeno, chyba serveru, offline', async () => {
    mock(404, { kod: 'NENALEZENO', subKod: 'VYSTUP_SUBJEKT_NENALEZEN' });
    await assert.rejects(aresByIco('99999994'), /99999994 v ARES není/);
    mock(500, null);
    await assert.rejects(aresByIco('99999994'), /nejde načíst/);
    globalThis.fetch = (async () => { throw new TypeError('Network request failed'); }) as unknown as typeof fetch;
    await assert.rejects(aresByIco('99999994'), /připojení k internetu/);
    await assert.rejects(aresSearch('stavby', ''), /připojení k internetu/);
  }],
  ['hledání: od 3 znaků, posílá se jen text a obec, bez IČO se vynechá', async () => {
    mock(200, { pocetCelkem: 2, ekonomickeSubjekty: [MF, { icoId: 'ARES_1', obchodniJmeno: 'Bez IČO' }] });
    assert.deepEqual(await aresSearch(' mi ', ''), { items: [], more: false });
    assert.equal(calls.length, 0);
    const r = await aresSearch(' ministerstvo ', 'Praha');
    assert.equal(r.items.length, 1);
    assert.equal(r.more, false);
    assert.deepEqual(JSON.parse(calls[0].init.body as string), { obchodniJmeno: 'ministerstvo', sidlo: { textovaAdresa: 'Praha' }, pocet: 10, start: 0 });
    await aresSearch('ministerstvo', '');
    assert.deepEqual(JSON.parse(calls[1].init.body as string), { obchodniJmeno: 'ministerstvo', pocet: 10, start: 0 });
  }],
  ['hledání: víc než 10 nebo příliš mnoho -> upřesnit', async () => {
    mock(200, { pocetCelkem: 11, ekonomickeSubjekty: Array.from({ length: 12 }, () => MF) });
    const r = await aresSearch('novák', '');
    assert.equal(r.items.length, 10);
    assert.ok(r.more);
    mock(400, { kod: 'CHYBA_VSTUPU', subKod: 'VYSTUP_PRILIS_MNOHO_VYSLEDKU' });
    assert.deepEqual(await aresSearch('novák', ''), { items: [], more: true });
    mock(400, { kod: 'CHYBA_VSTUPU', subKod: 'JINA' });
    await assert.rejects(aresSearch('novák', ''), /teď nejde/);
  }],
  ['zrušené hledání (další písmeno) není chyba pro uživatele', async () => {
    globalThis.fetch = ((_: string, init: RequestInit) =>
      new Promise((_resolve, reject) => init.signal!.addEventListener('abort', () => reject(new Error('aborted'))))) as unknown as typeof fetch;
    const c = new AbortController();
    const p = aresSearch('novák', '', c.signal);
    c.abort();
    await assert.rejects(p, (e: Error) => !(e instanceof AresError));
  }],
  ['co se přepíše: jen vyplněná a jiná pole, prázdné z ARES nic nemaže', () => {
    const found = { name: 'Ministerstvo financí', address: 'Letenská 1', ico: '00006947', dic: '' };
    const r = aresChanges({ name: 'Ministerstvo', address: '', ico: '6947', dic: 'CZ1' }, found);
    assert.deepEqual(r.patch, { name: 'Ministerstvo financí', address: 'Letenská 1', ico: '00006947' });
    assert.deepEqual(r.overwritten, ['Jméno: Ministerstvo → Ministerstvo financí']);
    assert.deepEqual(aresChanges(found, found), { patch: {}, overwritten: [] });
  }],
];

(async () => {
  let failed = 0;
  for (const [name, fn] of tests) {
    try {
      await fn();
      console.log(`OK    ${name}`);
    } catch (err) {
      failed++;
      console.log(`FAIL  ${name}\n      ${(err as Error).message}`);
    }
  }
  console.log(`\n${tests.length - failed}/${tests.length} OK`);
  process.exit(failed ? 1 : 0);
})();
