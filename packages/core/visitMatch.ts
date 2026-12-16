// Párování přepočítaných automatických pobytů s uloženými (migrace v13).
//
// Přepočet (lib/visits.ts) dřív všechny automatické pobyty smazal a vložil
// znovu, takže po každé události dostaly nová UUID a počítač by je při
// načtení přenosu viděl jako jiné - každý pobyt by byl dvakrát. Teď si
// odpovídající pobyt řádek (a tím UUID) nechá, jen se mu upraví časy; zmizí
// a vznikne jen to, co opravdu zmizelo a vzniklo. Čistá funkce.

import { isSameLocation, type TimelineVisitInput } from './dayTimeline';

const NEAR_START_MS = 15 * 60 * 1000;

export interface VisitMatch {
  keep: { existing: number; next: number }[]; // indexy
  insert: number[];
  remove: number[];
}

export function matchVisits(existing: TimelineVisitInput[], next: TimelineVisitInput[]): VisitMatch {
  const span = (v: TimelineVisitInput) => ({ from: Date.parse(v.startAt), to: v.endAt === null ? Infinity : Date.parse(v.endAt) });
  const a = existing.map(span);
  const b = next.map(span);
  const pairs: { i: number; j: number; rank: number; overlap: number; shift: number }[] = [];
  for (let i = 0; i < a.length; i++) {
    for (let j = 0; j < b.length; j++) {
      const overlap = Math.min(a[i].to, b[j].to) - Math.max(a[i].from, b[j].from);
      const shift = Math.abs(a[i].from - b[j].from);
      if (overlap <= 0 && shift > NEAR_START_MS) continue;
      if (isSameLocation(existing[i], next[j])) {
        pairs.push({ i, j, rank: 0, overlap, shift });
        continue;
      }
      // Jiné místo ve stejném čase = tentýž pobyt, jen se mezitím uložilo
      // (nebo smazalo) místo. Musí se krýt aspoň z poloviny kratšího.
      const shorter = Math.min(a[i].to - a[i].from, b[j].to - b[j].from);
      if (overlap > 0 && (overlap === Infinity || overlap >= shorter / 2)) pairs.push({ i, j, rank: 1, overlap, shift });
    }
  }
  pairs.sort((x, y) => x.rank - y.rank || (x.overlap === y.overlap ? 0 : y.overlap - x.overlap) || x.shift - y.shift || x.i - y.i || x.j - y.j);
  const usedA = new Set<number>();
  const usedB = new Set<number>();
  const keep: VisitMatch['keep'] = [];
  for (const p of pairs) {
    if (usedA.has(p.i) || usedB.has(p.j)) continue;
    usedA.add(p.i);
    usedB.add(p.j);
    keep.push({ existing: p.i, next: p.j });
  }
  return {
    keep,
    insert: next.map((_, j) => j).filter((j) => !usedB.has(j)),
    remove: existing.map((_, i) => i).filter((i) => !usedA.has(i)),
  };
}
