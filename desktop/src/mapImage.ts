// Mapa tras do výkazu: dlaždice OpenStreetMap slepené do obrázku. Když je
// podklad mapy vypnutý nebo není internet, výkaz nakreslí jen trasu.

import { setMapSnapshotProvider } from '../../packages/core/report';
import { getPreference } from './profiles';

const TILE = 256;
const PADDING = 24;
const SCALE = 2; // ostřejší tisk

// Web Mercator, pixely při daném přiblížení.
const project = ([lat, lon]: [number, number], zoom: number): [number, number] => {
  const size = TILE * 2 ** zoom;
  const s = Math.sin((lat * Math.PI) / 180);
  return [((lon + 180) / 360) * size, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * size];
};

const tile = (z: number, x: number, y: number) =>
  new Promise<HTMLImageElement>((done, fail) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => done(img);
    img.onerror = () => fail(new Error('Mapa se nenačetla.'));
    img.src = `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;
  });

async function snapshot(routes: [number, number][][], width: number, height: number): Promise<string> {
  if ((await getPreference('mapa')) === 'vypnuto') return '';
  const w = width * SCALE;
  const h = height * SCALE;
  const room = 2 * PADDING * SCALE;
  let zoom = 17;
  let box: [number, number, number, number];
  do {
    zoom--;
    const at = routes.flat().map((p) => project(p, zoom));
    const xs = at.map((p) => p[0]);
    const ys = at.map((p) => p[1]);
    box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  } while (zoom > 2 && (box[2] - box[0] > w - room || box[3] - box[1] > h - room));
  const left = (box[0] + box[2] - w) / 2;
  const top = (box[1] + box[3] - h) / 2;

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const c = canvas.getContext('2d');
  if (!c) return '';
  const jobs: Promise<void>[] = [];
  for (let x = Math.floor(left / TILE); x * TILE < left + w; x++) {
    for (let y = Math.max(0, Math.floor(top / TILE)); y * TILE < top + h && y < 2 ** zoom; y++) {
      jobs.push(tile(zoom, x, y).then((img) => c.drawImage(img, Math.round(x * TILE - left), Math.round(y * TILE - top))));
    }
  }
  await Promise.all(jobs);

  c.lineWidth = 3 * SCALE;
  c.lineJoin = c.lineCap = 'round';
  c.strokeStyle = '#D93A00';
  for (const route of routes) {
    c.beginPath();
    for (const p of route) {
      const [x, y] = project(p, zoom);
      c.lineTo(x - left, y - top);
    }
    c.stroke();
  }
  const credit = '© přispěvatelé OpenStreetMap';
  c.font = `${9 * SCALE}px sans-serif`;
  const wide = c.measureText(credit).width + 12;
  c.fillStyle = '#FFFFFFCC';
  c.fillRect(w - wide, h - 13 * SCALE, wide, 13 * SCALE);
  c.fillStyle = '#333333';
  c.fillText(credit, w - wide + 6, h - 4 * SCALE);
  return canvas.toDataURL('image/jpeg', 0.8); // PNG by měsíční výkaz nafouklo na 9 MB
}

setMapSnapshotProvider(snapshot);
