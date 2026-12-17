// Mapa dne: trasa žlutě, zastávky s čísly. Podklad je z OpenStreetMap a je
// to jediné, kvůli čemu appka sahá na internet - načítá se jen zobrazený
// výřez, bez internetu zůstane samotná trasa a podklad jde vypnout.

import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useEffect, useRef, useState } from 'react';

import type { TimelineStay } from '../../packages/core/dayTimeline';
import type { VisitWithPlace } from '../../packages/core/types';
import type { DayData } from './dayData';
import { getPreference, setPreference } from './profiles';

type Point = [number, number];

// Místo přenesené bez souřadnic má v databázi 0, 0.
const point = (lat: number | null, lon: number | null): Point | null => (lat === null || lon === null || (lat === 0 && lon === 0) ? null : [lat, lon]);

export default function DayMap({ day, stays, numbers, selected = null }: { selected?: number | null; day: DayData; stays: TimelineStay<VisitWithPlace>[]; numbers: Map<number, string> }) {
  const box = useRef<HTMLDivElement>(null);
  const [tiles, setTiles] = useState<boolean | null>(null);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    getPreference('mapa').then((v) => setTiles(v !== 'vypnuto')).catch(() => setTiles(false));
  }, []);

  const stops = stays.flatMap((s) => {
    const v = s.visit;
    const at = v.placeId !== null ? point(v.placeLatitude, v.placeLongitude) : point(v.unknownLatitude, v.unknownLongitude);
    return at ? [{ at, label: numbers.get(v.id) ?? '', name: v.placeName ?? 'Neznámé místo' }] : [];
  });
  const placeAt = new Map(stays.flatMap((s) => (s.visit.placeId !== null ? [[s.visit.placeId, point(s.visit.placeLatitude, s.visit.placeLongitude)] as const] : [])));
  const routes = day.trips.flatMap((t) => {
    const from = t.fromPlaceId !== null ? placeAt.get(t.fromPlaceId) : point(t.fromLatitude, t.fromLongitude);
    const to = t.toPlaceId !== null ? placeAt.get(t.toPlaceId) : point(t.toLatitude, t.toLongitude);
    const gps = (day.points.get(t.id) ?? []).map((p): Point => [p.latitude, p.longitude]);
    const line = [...(from ? [from] : []), ...gps, ...(to ? [to] : [])];
    return line.length > 1 ? [{ id: t.id, line, muted: t.isPrivate, guess: gps.length === 0 }] : [];
  });
  const empty = stops.length === 0 && routes.length === 0;

  useEffect(() => {
    if (!box.current || empty || tiles === null) return;
    const map = L.map(box.current, { zoomControl: true, attributionControl: tiles, keyboard: false });
    map.attributionControl?.setPrefix(false);
    setOffline(false);
    if (tiles) {
      const layer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, keepBuffer: 0, attribution: '© přispěvatelé OpenStreetMap (openstreetmap.org/copyright)' });
      layer.on('tileerror', () => {
        layer.remove();
        setOffline(true);
      });
      layer.addTo(map);
    }
    const chosen = routes.find((r) => r.id === selected);
    if (chosen) L.polyline(chosen.line, { color: '#F3F1EA', weight: 13, lineCap: 'round' }).addTo(map); // světlý okraj pod vybranou
    for (const r of routes) L.polyline(r.line, { color: r.muted ? '#A39F93' : '#F2B705', weight: r === chosen ? 7 : 5, opacity: chosen && r !== chosen ? 0.4 : 1, dashArray: r.guess ? '2 10' : undefined, lineCap: 'round' }).addTo(map);
    for (const s of stops) {
      L.marker(s.at, { icon: L.divIcon({ className: `pin ${s.label === '⌂' ? 'home' : ''}`, html: s.label }), title: s.name, keyboard: false, zIndexOffset: s.label === '⌂' ? 0 : 500 }).addTo(map);
    }
    const bounds = L.latLngBounds(chosen ? chosen.line : [...stops.map((s) => s.at), ...routes.flatMap((r) => r.line)]);
    map.fitBounds(bounds, { padding: [50, 50], maxZoom: 16, animate: false });
    return () => {
      map.remove();
    };
    // Den se vždy načte jako nový objekt, ostatní je z něj odvozené.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day, tiles, empty, selected]);

  if (empty) return <div className="map row" style={{ justifyContent: 'center', height: 200 }}><span className="muted">Pro tenhle den tu nejsou žádné polohy.</span></div>;

  const toggle = () => {
    setPreference('mapa', tiles ? 'vypnuto' : 'zapnuto').catch(() => {});
    setTiles(!tiles);
  };
  return (
    <div className="map">
      <div ref={box} />
      <button className="chip toggle" style={{ background: '#131311' }} onClick={toggle} title="Mapový podklad se stahuje z openstreetmap.org">{tiles ? 'Vypnout podklad' : 'Zapnout mapový podklad'}</button>
      {offline && <div className="hint">Mapový podklad se nenačetl (bez internetu?). Trasa je z tvých dat.</div>}
    </div>
  );
}
