// Náhled v obyčejném prohlížeči (npm run dev) bez Rustu: stejné příkazy jako
// src-tauri/src/lib.rs nad node:sqlite. Jen pro vývoj, do appky se nedostane.
// Data jsou v DOCHAZKA_SLOZKA, jinak v dočasné složce.

import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import type { Plugin } from 'vite';

type Args = Record<string, never>;

const pack = (v: unknown) => (v instanceof Uint8Array ? { $b: Buffer.from(v).toString('base64') } : v);
const unpack = (v: unknown) => (v && typeof v === 'object' && '$b' in v ? new Uint8Array(Buffer.from(String(v.$b), 'base64')) : typeof v === 'boolean' ? Number(v) : v);

export function devBackend(): Plugin {
  const root = (process.env.DOCHAZKA_SLOZKA ?? join(tmpdir(), 'dochazka-nahled')).replaceAll('\\', '/');
  const open = new Map<string, DatabaseSync>();
  let secret: string | null = null;
  const path = (db: string) => {
    if (db === 'spolecne') return `${root}/spolecne.db`;
    if (!/^[0-9a-f]{32}$/.test(db)) throw new Error('Neplatný profil.');
    return `${root}/lide/${db}/dochazka.db`;
  };
  const get = (db: string) => {
    const c = open.get(db);
    if (!c) throw new Error('Databáze není otevřená.');
    return c;
  };
  const close = (db: string) => {
    open.get(db)?.close();
    open.delete(db);
  };
  const commands: Record<string, (a: Args) => unknown> = {
    db_open({ db }) {
      const file = path(db);
      fs.mkdirSync(file.slice(0, file.lastIndexOf('/')), { recursive: true });
      if (!open.has(db)) open.set(db, new DatabaseSync(file, { enableForeignKeyConstraints: false }));
      return file;
    },
    db_close: ({ db }) => close(db),
    db_exec: ({ db, sql }) => get(db).exec(sql),
    db_run({ db, sql, params }) {
      const r = get(db).prepare(sql).run(...(params as unknown[]).map(unpack as never) as never[]);
      return { lastInsertRowId: Number(r.lastInsertRowid), changes: Number(r.changes) };
    },
    db_all: ({ db, sql, params }) =>
      get(db).prepare(sql).all(...(params as unknown[]).map(unpack as never) as never[]).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, pack(v)]))),
    backup_new({ db, name }) {
      fs.mkdirSync(`${root}/zalohy/${db}`, { recursive: true });
      const files = fs.readdirSync(`${root}/zalohy/${db}`).filter((f) => f.endsWith('.db')).sort();
      for (const f of files.slice(0, Math.max(0, files.length - 19))) fs.rmSync(`${root}/zalohy/${db}/${f}`);
      return `${root}/zalohy/${db}/${name}.db`;
    },
    db_restore({ db, backup }) {
      if (!fs.existsSync(backup)) throw new Error('Záloha už neexistuje.');
      close(db);
      for (const end of ['-wal', '-shm']) fs.rmSync(path(db) + end, { force: true });
      fs.copyFileSync(backup, path(db));
    },
    profile_remove({ db }) {
      path(db);
      close(db);
      fs.rmSync(`${root}/lide/${db}`, { recursive: true, force: true });
    },
    secret_get: () => secret,
    secret_set: ({ value }) => {
      secret = value;
    },
    // Windows Hello: jde, když ve složce s daty leží hello.txt; obsah "ano" potvrdí.
    hello_available: () => fs.existsSync(`${root}/hello.txt`),
    hello_verify: () => fs.readFileSync(`${root}/hello.txt`, 'utf8').trim() === 'ano',
    // Přetažení nebo dvojklik: cesty v otevrit.txt ve složce s daty.
    opened_files() {
      const list = `${root}/otevrit.txt`;
      if (!fs.existsSync(list)) return [];
      const files = fs.readFileSync(list, 'utf8').trim().split(/\r?\n/).filter(Boolean);
      fs.rmSync(list);
      return files;
    },
    // Ukládá se do složky "ulozeno" ve složce s daty.
    pick_save({ name }) {
      fs.mkdirSync(`${root}/ulozeno`, { recursive: true });
      return `${root}/ulozeno/${String(name)}`;
    },
    pick_folder() {
      fs.mkdirSync(`${root}/ulozeno`, { recursive: true });
      return `${root}/ulozeno`;
    },
    file_write({ path: file, bytes }) {
      fs.writeFileSync(file, Buffer.from(String(bytes), 'base64'));
      return file;
    },
    file_show: () => null,
    // Místo okna pro výběr souboru: balicek.txt ve složce s daty, jedna
    // cesta na řádek, každé kliknutí vezme další.
    pick_package() {
      const list = `${root}/balicek.txt`;
      if (!fs.existsSync(list)) return null;
      const [first, ...rest] = fs.readFileSync(list, 'utf8').trim().split(/\r?\n/);
      if (rest.length > 0) fs.writeFileSync(list, rest.join('\n'));
      return first || null;
    },
  };
  return {
    name: 'dochazka-dev-backend',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__dev', (req, res) => {
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
          const { cmd, args } = JSON.parse(body) as { cmd: string; args: Args };
          try {
            if (cmd === 'pdf_make') return res.end(pdf(root, String(args['html'])));
            if (cmd === 'file_read') return res.end(fs.readFileSync(String(args['path'])));
            res.end(JSON.stringify(commands[cmd](args) ?? null));
          } catch (e) {
            res.statusCode = 500;
            res.end(String((e as Error).message));
          }
        });
      });
    },
  };
}

// V appce tiskne WebView2, tady Edge - stejné jádro.
function pdf(root: string, html: string): Buffer {
  fs.writeFileSync(`${root}/tisk.html`, html);
  execFileSync('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless', '--disable-gpu', '--no-pdf-header-footer', `--user-data-dir=${root}/edge`, `--print-to-pdf=${root}/tisk.pdf`, `file:///${root}/tisk.html`]);
  return fs.readFileSync(`${root}/tisk.pdf`);
}