// Pravidlo: PC appka nikdy nesleduje polohu, jen ji přijímá z telefonu
// (PLAN_DESKTOP.md, Úpravy 1–5). Spouští se před každým sestavením desktopu
// a skončí chybou, když se v něm objeví přístup k poloze.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const FORBIDDEN = /navigator\s*\.\s*geolocation|getCurrentPosition|watchPosition|\.locate\(|Devices[_.]Geolocation|plugin-geolocation|expo-location/;
const files = (dir) =>
  fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) => {
    const p = `${dir}/${e.name}`;
    return e.isDirectory() ? files(p) : /\.(tsx?|rs|toml|json|html)$/.test(e.name) ? [p] : [];
  });

const checked = [...['desktop/src', 'desktop/src-tauri/src', 'desktop/src-tauri/capabilities', 'packages/core'].flatMap(files), 'desktop/package.json', 'desktop/index.html', 'desktop/src-tauri/Cargo.toml'];
const bad = checked.filter((f) => FORBIDDEN.test(fs.readFileSync(path.join(root, f), 'utf8')));
const policy = JSON.parse(fs.readFileSync(path.join(root, 'desktop/src-tauri/tauri.conf.json'), 'utf8')).app.security.headers?.['Permissions-Policy'];
if (policy !== 'geolocation=()') bad.push('desktop/src-tauri/tauri.conf.json (chybí zákaz geolocation)');
if (bad.length > 0) {
  console.error(`PC appka nesmí sledovat polohu:\n  ${bad.join('\n  ')}`);
  process.exit(1);
}
console.log(`Bez přístupu k poloze: OK (${checked.length} souborů)`);
