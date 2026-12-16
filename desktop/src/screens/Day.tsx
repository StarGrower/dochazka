// Detail dne (předloha 4), v etapě B jen pro čtení: mapa vlevo, průběh dne
// s přejezdy a zápisy vpravo.

import { Fragment, useEffect, useState } from 'react';

import { formatDayLong, formatHodiny, formatNumberCs, formatQuantity } from '../../../packages/core/format';
import { holidayName } from '../../../packages/core/holidays';
import { formatDurationHM } from '../../../packages/core/stayProposal';
import { tripKm } from '../../../packages/core/tripPlan';
import type { Trip, VisitWithPlace } from '../../../packages/core/types';
import type { TimelineStay } from '../../../packages/core/dayTimeline';
import DayMap from '../DayMap';
import { loadDay, type DayData, type DayRecord } from '../dayData';
import type { Profile } from '../profiles';
import { hhmm, Icon, isTyping, shiftDay } from '../ui';

const isHome = (v: VisitWithPlace) => v.placeIsHome || v.placeIsPrivate;

function Fields({ r, showPlace = false }: { r: DayRecord; showPlace?: boolean }) {
  const items: [string, string | null][] = [
    ['Místo', showPlace ? r.placeName : null], ['Od', r.from], ['Do', r.to], ['Práce', r.categoryName], ['Množství', formatQuantity(r.quantity, r.unit)],
    ['Zakázka', r.orderName], ['Pracovník', r.workerName], ['Poznámka', r.note || null],
  ];
  return (
    <div className="fields">
      {items.map(([label, value]) => value && <span key={label}>{label} <b>{value}</b></span>)}
    </div>
  );
}

export default function Day({ date, profile, onDate, onBack, onError }: { date: string; profile: Profile; onDate(d: string): void; onBack(): void; onError(e: unknown): void }) {
  const [day, setDay] = useState<DayData | null>(null);

  useEffect(() => {
    let live = true;
    loadDay(date).then((d) => live && setDay(d)).catch(onError);
    return () => {
      live = false;
    };
  }, [date, profile.id, onError]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (isTyping(e) || (e.target instanceof HTMLElement && e.target.closest('.map'))) return;
      if (e.key === 'ArrowLeft') onDate(shiftDay(date, -1));
      else if (e.key === 'ArrowRight') onDate(shiftDay(date, 1));
      else if (e.key === 'Escape') onBack();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  const stays = day?.timeline.filter((i): i is TimelineStay<VisitWithPlace> => i.kind === 'stay') ?? [];
  const numbers = new Map<number, string>();
  for (const s of stays) numbers.set(s.visit.id, isHome(s.visit) ? '⌂' : String([...numbers.values()].filter((n) => n !== '⌂').length + 1));

  // Zápis se ukáže u prvního pobytu na svém místě, ostatní dole zvlášť.
  const shown = new Set<number>();
  const recordsAt = (s: TimelineStay<VisitWithPlace>) => {
    if (!day || s.visit.placeId === null || stays.find((x) => x.visit.placeId === s.visit.placeId) !== s) return [];
    const list = day.records.filter((r) => r.placeId === s.visit.placeId);
    list.forEach((r) => shown.add(r.id));
    return list;
  };

  // Přejezd k mezeře v průběhu dne = největší časový překryv (jako v telefonu).
  const tripFor = (from: number, to: number): Trip | null => {
    let best: Trip | null = null;
    let most = 0;
    for (const t of day?.trips ?? []) {
      const overlap = Math.min(to, Date.parse(t.endAt)) - Math.max(from, Date.parse(t.startAt));
      if (overlap > most) [best, most] = [t, overlap];
    }
    return best;
  };
  const tripText = (t: Trip | null, from: number, to: number) => {
    const homes = new Set(stays.filter((s) => s.visit.placeIsHome).map((s) => s.visit.placeId));
    const name = t && t.toPlaceId !== null && homes.has(t.toPlaceId) ? 'Domů' : t && t.fromPlaceId !== null && homes.has(t.fromPlaceId) ? 'Z domova' : 'Přejezd';
    const ms = t ? Date.parse(t.endAt) - Date.parse(t.startAt) : to - from;
    const estimate = t?.isEstimate && t.kmOverride === null ? '≈ ' : '';
    return [name, t && `${estimate}${formatNumberCs(Math.round(tripKm(t) * 10) / 10)} km`, formatDurationHM(ms), t?.isPrivate && 'soukromá jízda'].filter(Boolean).join(' · ');
  };

  const body = day?.timeline.map((item) => {
    if (item.kind === 'travel') {
      return <div className="trip" key={`t${item.fromMs}`}><i />{tripText(tripFor(item.fromMs, item.toMs), item.fromMs, item.toMs)}</div>;
    }
    const v = item.visit;
    const records = recordsAt(item);
    const hours = records.filter((r) => r.unit === 'hour').reduce((s, r) => s + r.quantity, 0);
    const from = item.startsBeforeDay ? '0:00' : v.startUncertain ? '?' : hhmm(item.segStartMs);
    const to = item.ongoing ? 'probíhá' : item.endsAfterDay ? '24:00' : hhmm(item.segEndMs);
    return (
      <div className={`stay ${isHome(v) ? 'home' : ''}`} key={v.id}>
        <div className="head">
          <span className="no">{numbers.get(v.id)}</span>
          <b>{v.placeName ?? 'Neznámé místo'}</b>
          <span className="muted small">{from} – {to}</span>
          {hours > 0 && <span className="cd">{formatHodiny(hours)}</span>}
        </div>
        {records.map((r) => <Fields key={r.id} r={r} />)}
      </div>
    );
  });
  const rest = day?.records.filter((r) => !shown.has(r.id)) ?? [];
  const holiday = holidayName(date);

  return (
    <>
      <header className="row between">
        <div className="row">
          <button className="btn sq" aria-label="Předchozí den" onClick={() => onDate(shiftDay(date, -1))}><Icon name="vlevo" size={18} /></button>
          <div style={{ minWidth: 360 }}>
            <h1 className="cd" style={{ fontSize: 40 }}>{formatDayLong(date)}</h1>
            <div className="muted" style={{ fontSize: 14, marginTop: 4 }}>
              {[profile.name, day && day.hours > 0 ? formatDurationHM(day.hours * 3600000) : null, day && day.km > 0 ? `${Math.round(day.km)} km` : null, holiday].filter(Boolean).join(' · ')}
            </div>
          </div>
          <button className="btn sq" aria-label="Další den" onClick={() => onDate(shiftDay(date, 1))}><Icon name="vpravo" size={18} /></button>
        </div>
        <div className="row"><span className="muted small">Zatím jen pro čtení</span><button className="btn" onClick={onBack}>Zpět na přehled</button></div>
      </header>

      {day && (
        <section className="columns">
          <div style={{ flex: '3 1 0', minWidth: 0 }}><DayMap day={day} stays={stays} numbers={numbers} /></div>
          <div className="stack" style={{ flex: '2 1 0', minWidth: 380 }}>
            {body}
            {stays.length === 0 && rest.length === 0 && <div className="muted">Tenhle den je prázdný.</div>}
            {rest.length > 0 && stays.length > 0 && <div className="muted small" style={{ marginTop: 6 }}>ZAPSÁNO BEZ POBYTU</div>}
            {rest.map((r) => (
              <Fragment key={r.id}><div className="stay"><Fields r={r} showPlace /></div></Fragment>
            ))}
            {day.note && (
              <div className="stack" style={{ gap: 6 }}>
                <span className="muted small" style={{ textTransform: 'uppercase', letterSpacing: '.06em' }}>Poznámka ke dni</span>
                <div className="card" style={{ whiteSpace: 'pre-wrap' }}>{day.note}</div>
              </div>
            )}
          </div>
        </section>
      )}
    </>
  );
}
