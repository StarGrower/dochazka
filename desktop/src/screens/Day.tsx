// Detail dne (předloha 4): mapa vlevo, průběh dne s přejezdy a zápisy
// vpravo. Úpravy se sbírají v rozdělaném dni a zapíšou se najednou
// tlačítkem Uložit (packages/core/dayEdit.ts).

import { useCallback, useEffect, useMemo, useState } from 'react';

import { dayDraft, draftPrice, hoursBetween, isDayChanged, recordDraft, saveDay, stayHours, type DayDraft, type RecordDraft, type TripDraft, type VisitDraft } from '../../../packages/core/dayEdit';
import { buildDayTimeline, localDayBounds, type TimelineStay } from '../../../packages/core/dayTimeline';
import { formatDayLong, formatHodiny, formatKc, formatNumberCs, UNIT_RATE_LABEL, UNIT_SHORT } from '../../../packages/core/format';
import { holidayName } from '../../../packages/core/holidays';
import { autoOrderFor } from '../../../packages/core/orders';
import { MANUAL_TRIP_LABEL } from '../../../packages/core/orderEntries';
import { NO_LOCATION_LABEL } from '../../../packages/core/orderWork';
import { formatDurationHM } from '../../../packages/core/stayProposal';
import { privacyNow } from '../../../packages/core/tripKind';
import { tripKm } from '../../../packages/core/tripPlan';
import { ME_ID, type RateUnit, type TripPrivacy, type VisitWithPlace } from '../../../packages/core/types';
import { defaultQuantityFor, recordAmountKc } from '../../../packages/core/workCalc';
import ChangeList from '../ChangeList';
import DayMap from '../DayMap';
import { loadDay, type DayData } from '../dayData';
import { NumberField, Select, type Option } from '../fields';
import type { Profile } from '../profiles';
import { type DayFocus, hhmm, Icon, isTyping, message, shiftDay } from '../ui';

const isHome = (v: VisitWithPlace) => v.placeIsHome || v.placeIsPrivate;
const id = (v: number | null) => (v === null ? '' : String(v));
const num = (v: string) => (v === '' ? null : Number(v));
const sameTimes = (r: RecordDraft, v: VisitDraft) => r.timeFrom === v.from && r.timeTo === v.to;
let newKey = 0;

// Rozdělané úpravy pro hlavní okno: před odchodem z obrazovky se zeptá.
export interface Unsaved {
  save(): Promise<boolean>;
}

interface Props {
  date: string;
  profile: Profile;
  onDate(d: string): void;
  backLabel: string;
  focus: DayFocus | null; // záznam nebo jízda, kvůli které se sem přišlo
  onBack(): void;
  onError(e: unknown): void;
  onUnsaved(u: Unsaved | null): void;
}

export default function Day({ date, profile, focus, backLabel, onDate, onBack, onError, onUnsaved }: Props) {
  const [day, setDay] = useState<DayData | null>(null);
  const [draft, setDraft] = useState<DayDraft | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set()); // rozbalené zápisy a přejezdy
  const [problem, setProblem] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const show = useCallback((d: DayData) => {
    setDay(d);
    setDraft(dayDraft(d.records, d.visits, d.trips, d.note));
    setOpen(new Set());
    setProblem(null);
  }, []);

  useEffect(() => {
    let live = true;
    setWarning(null);
    loadDay(date).then((d) => live && show(d)).catch(onError);
    return () => {
      live = false;
    };
  }, [date, profile.id, show, onError]);

  const changed = !!day && !!draft && isDayChanged(draft, day.note);

  const save = useCallback(async (): Promise<boolean> => {
    if (!day || !draft) return true;
    setSaving(true);
    setProblem(null);
    try {
      setWarning(await saveDay(date, draft, day.note, day.context));
    } catch (e) {
      setProblem(message(e));
      setSaving(false);
      return false;
    }
    setSaving(false);
    await loadDay(date).then(show).catch(onError);
    return true;
  }, [day, draft, date, show, onError]);

  useEffect(() => {
    onUnsaved(changed ? { save } : null);
    return () => onUnsaved(null);
  }, [changed, save, onUnsaved]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.ctrlKey && !e.altKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (changed && !saving) void save();
        return;
      }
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

  // Odkud se přišlo: záznam nebo jízda se zvýrazní a odroluje na oči.
  const marked = focus && focus.date === date ? focus : null;
  useEffect(() => {
    if (day?.date === date) document.querySelector('.mark')?.scrollIntoView({ block: 'center' });
  }, [day, date]);

  // --- úpravy rozdělaného dne ---

  const setRecord = (key: string, patch: Partial<RecordDraft>) => setDraft((d) => d && { ...d, records: d.records.map((r) => (r.key === key ? { ...r, ...patch } : r)) });
  const setTrip = (tripId: number, patch: Partial<TripDraft>) => setDraft((d) => d && { ...d, trips: d.trips.map((t) => (t.original.id === tripId ? { ...t, ...patch } : t)) });
  const toggle = (key: string) => setOpen((s) => {
    const n = new Set(s);
    if (!n.delete(key)) n.add(key);
    return n;
  });

  // Délka pobytu v tomhle dni podle časů v polích.
  const lengthOf = (v: VisitDraft): number => {
    const { startMs, endMs } = localDayBounds(date);
    const at = (iso: string, clock: string) => {
      const d = new Date(iso);
      return new Date(d.getFullYear(), d.getMonth(), d.getDate(), Number(clock.slice(0, 2)), Number(clock.slice(3))).getTime();
    };
    if (!v.from) return 0;
    const from = at(v.original.startAt, v.from);
    const to = v.to ? at(v.original.endAt ?? `${date}T12:00:00`, v.to) : Date.now();
    return Math.max(0, Math.min(to, endMs) - Math.max(from, startMs));
  };

  // Když hodiny u jediného zápisu odpovídaly délce pobytu, po změně časů se
  // dopočítají znovu. Ručně zadané hodiny zůstanou.
  const setVisit = (visitId: number, patch: Partial<VisitDraft>) => setDraft((d) => {
    if (!d || !day) return d;
    const old = d.visits.find((v) => v.original.id === visitId)!;
    const next = { ...old, ...patch };
    const here = d.records.filter((r) => !r.deleted && r.placeId !== null && r.placeId === old.original.placeId && r.workerId === ME_ID && r.unit === 'hour');
    const before = [stayHours(lengthOf(old), day.context), lengthOf(old) / 3600000]; // podle nastavení, nebo přesná délka
    const after = stayHours(lengthOf(next), day.context);
    const follow = here.length === 1 && !here[0].original?.invoiceBatchId && (!here[0].timeFrom || sameTimes(here[0], old)) && after > 0 && before.some((h) => Math.abs((here[0].quantity ?? -1) - h) < 0.06) ? here[0].key : null;
    return {
      ...d,
      visits: d.visits.map((v) => (v === old ? next : v)),
      records: d.records.map((r) => (r.key === follow ? { ...r, quantity: after, ...(r.timeFrom ? { timeFrom: next.from, timeTo: next.to } : {}) } : r)),
    };
  });

  const addRecord = (placeId: number | null, visit: VisitDraft | null) => {
    if (!day) return;
    const { settings, categories } = day.context;
    const active = categories.filter((c) => !c.isDeleted);
    const category = active.find((c) => c.id === settings.defaultCategoryIds[0]) ?? active[0];
    if (!category) return setProblem('Nejdřív založ stroj nebo práci v telefonu.');
    const key = `n${++newKey}`;
    const unit = visit ? 'hour' : category.defaultUnit;
    const quantity = (visit ? stayHours(lengthOf(visit), day.context) : defaultQuantityFor(unit, settings)) || null;
    setDraft((d) => d && {
      ...d,
      records: [...d.records, { key, original: null, categoryId: category.id, quantity, unit, placeId, order: null, workerId: ME_ID, timeFrom: '', timeTo: '', note: '', deleted: false }],
    });
    if (!visit) setOpen((s) => new Set(s).add(key));
  };

  // --- zobrazení ---

  const timeline = useMemo(() => (day ? buildDayTimeline(day.visits, date, Date.now()) : []), [day, date]);
  const stays = timeline.filter((i): i is TimelineStay<VisitWithPlace> => i.kind === 'stay');
  const numbers = new Map<number, string>();
  for (const s of stays) numbers.set(s.visit.id, isHome(s.visit) ? '⌂' : String([...numbers.values()].filter((n) => n !== '⌂').length + 1));

  if (!day || !draft) return null;
  const { settings, categories, people } = day.context;

  const categoryOptions = (current: number): Option[] => categories.filter((c) => !c.isDeleted || c.id === current).map((c) => [String(c.id), c.name]);
  const placeOptions = (current: number | null): Option[] => [
    ['', 'Bez místa'],
    ...(current !== null && !day.places.some((p) => p.id === current) ? [[String(current), day.placeNames.get(current) ?? 'Smazané místo'] as Option] : []),
    ...day.places.map((p): Option => [String(p.id), p.name]),
  ];
  const workerOptions = (current: number): Option[] => {
    const list = day.workers.some((w) => w.id === current) ? day.workers : [...day.workers, ...people.filter((p) => p.id === current)];
    return list.map((p) => [String(p.id), p.id === ME_ID ? 'Já' : p.name]);
  };
  const orderOptions = (current: number | null, placeId: number | null): Option[] => {
    const auto = autoOrderFor(day.orders, placeId, date);
    return [
      ['', auto ? `${auto.name} (podle místa)` : 'Nepřiřazeno'],
      ...day.orders.filter((o) => o.status !== 'paid' || o.id === current).map((o): Option => [String(o.id), o.name]),
      ['-1', 'Bez zakázky'],
    ];
  };

  const recordRow = (r: RecordDraft, stay: VisitDraft | null) => {
    const billed = !!r.original?.invoiceBatchId;
    if (r.deleted) {
      return (
        <div className="rec gone" key={r.key}>
          <s>{categories.find((c) => c.id === r.categoryId)?.name} {r.quantity !== null && formatNumberCs(r.quantity)} {UNIT_SHORT[r.unit]}</s>
          <span className="end"><button className="link" onClick={() => setRecord(r.key, { deleted: false })}>Vrátit</button></span>
        </div>
      );
    }
    const ownTimes = (!!r.timeFrom || !!r.timeTo) && !(stay && sameTimes(r, stay)); // jiné než u pobytu
    const detail = open.has(r.key) || ownTimes || !!r.note || r.workerId !== ME_ID;
    const setTimes = (patch: { timeFrom?: string; timeTo?: string }) => {
      const t = { timeFrom: r.timeFrom, timeTo: r.timeTo, ...patch };
      const hours = r.unit === 'hour' && !billed ? hoursBetween(t.timeFrom, t.timeTo, settings) : null;
      setRecord(r.key, { ...t, ...(hours !== null ? { quantity: hours } : {}) });
    };
    let price = null;
    try {
      price = draftPrice(date, r, day.context);
    } catch {
      // smazaná práce bez ceníku - cena se ukáže po uložení
    }
    return (
      <div className={`rec ${r.original && r.original.id === marked?.recordId ? 'mark' : ''}`} key={r.key}>
        <label className="f">Práce <Select label="Práce" value={String(r.categoryId)} disabled={billed} options={categoryOptions(r.categoryId)} onChange={(v) => {
          const c = categories.find((x) => x.id === Number(v))!;
          setRecord(r.key, { categoryId: c.id, ...(r.original ? {} : { unit: r.quantity === null ? c.defaultUnit : r.unit }) });
        }} /></label>
        <label className="f">Množství <NumberField label="Množství" value={r.quantity} disabled={billed} onChange={(quantity) => setRecord(r.key, { quantity })} /></label>
        <label className="f"><Select label="Jednotka" value={r.unit} disabled={billed} options={Object.entries(UNIT_SHORT) as Option[]} onChange={(v) => setRecord(r.key, { unit: v as RateUnit })} /></label>
        <label className="f">Zakázka <Select label="Zakázka" value={billed ? id(r.original!.orderId) : id(r.order)} disabled={billed} options={orderOptions(billed ? r.original!.orderId : r.order, r.placeId)} onChange={(v) => setRecord(r.key, { order: num(v) })} /></label>
        {detail && (
          <>
            {(!stay || ownTimes || open.has(r.key)) && (
              <>
                <label className="f">Od <input type="time" aria-label="Čas zápisu od" value={r.timeFrom} onChange={(e) => setTimes({ timeFrom: e.target.value })} /></label>
                <label className="f">Do <input type="time" aria-label="Čas zápisu do" value={r.timeTo} onChange={(e) => setTimes({ timeTo: e.target.value })} /></label>
              </>
            )}
            <label className="f">Místo <Select label="Místo" value={id(r.placeId)} disabled={billed} options={placeOptions(r.placeId)} onChange={(v) => setRecord(r.key, { placeId: num(v) })} /></label>
            <label className="f">Pracovník <Select label="Pracovník" value={String(r.workerId)} disabled={billed} options={workerOptions(r.workerId)} onChange={(v) => setRecord(r.key, { workerId: Number(v) })} /></label>
            <label className="f">Poznámka k zakázce <input className="wide" aria-label="Poznámka k zakázce" value={r.note} onChange={(e) => setRecord(r.key, { note: e.target.value })} /></label>
          </>
        )}
        <span className="end" style={{ alignItems: 'center' }}>
          {r.original?.noLocation && r.placeId === null && <span className="muted small">{NO_LOCATION_LABEL}</span>}
          {price && r.quantity !== null && price.rateKc > 0 && (
            <span className="muted small" title={`${formatNumberCs(price.rateKc)} ${UNIT_RATE_LABEL[r.unit]}${price.surchargePct ? ` + ${formatNumberCs(price.surchargePct)} %` : ''}`}>{formatKc(recordAmountKc({ quantity: r.quantity, ...price }))}</span>
          )}
          {!detail && <button className="link" onClick={() => toggle(r.key)}>Více</button>}
          {billed ? <span className="muted small">vyfakturováno</span> : (
            <>
              <button className="link red" onClick={() => (r.original ? setRecord(r.key, { ...recordDraft(r.original), deleted: true }) : setDraft({ ...draft, records: draft.records.filter((x) => x !== r) }))}>Smazat</button>
            </>
          )}
        </span>
      </div>
    );
  };

  // Zápis se ukáže u prvního pobytu na svém místě, ostatní dole zvlášť.
  const shown = new Set<string>();
  const recordsAt = (s: TimelineStay<VisitWithPlace>) => {
    if (s.visit.placeId === null || stays.find((x) => x.visit.placeId === s.visit.placeId) !== s) return [];
    const list = draft.records.filter((r) => r.placeId === s.visit.placeId);
    list.forEach((r) => shown.add(r.key));
    return list;
  };

  // Přejezd k mezeře v průběhu dne = největší časový překryv (jako v telefonu).
  const tripFor = (from: number, to: number): TripDraft | null => {
    let best: TripDraft | null = null;
    let most = 0;
    for (const t of draft.trips) {
      const overlap = Math.min(to, Date.parse(t.original.endAt)) - Math.max(from, Date.parse(t.original.startAt));
      if (overlap > most) [best, most] = [t, overlap];
    }
    return best;
  };
  const kmOf = (t: TripDraft) => tripKm({ ...t.original, kmOverride: t.km });
  const privateTrip = (t: TripDraft) => privacyNow(t.privacy, t.original.autoPrivate, t.order);
  const homes = new Set(stays.filter((s) => s.visit.placeIsHome).map((s) => s.visit.placeId));
  const tripRow = (t: TripDraft | null, from: number, to: number) => {
    const o = t?.original;
    const name = o?.isManual ? `${o.fromText} → ${o.toText}` : o && o.toPlaceId !== null && homes.has(o.toPlaceId) ? 'Domů' : o && o.fromPlaceId !== null && homes.has(o.fromPlaceId) ? 'Z domova' : 'Přejezd';
    const ms = o ? Date.parse(o.endAt) - Date.parse(o.startAt) : to - from;
    const estimate = o?.isEstimate && t!.km === null ? '≈ ' : '';
    const text = [name, t && `${estimate}${formatNumberCs(Math.round(kmOf(t) * 10) / 10)} km`, o?.isManual ? MANUAL_TRIP_LABEL : formatDurationHM(ms), o?.isManual && o.purpose, t && privateTrip(t) && 'soukromá jízda'].filter(Boolean).join(' · ');
    if (!t || !o) return <div className="trip" key={`t${from}`}><i />{text}</div>;
    const key = `t${o.id}`;
    if (t.deleted) return <div className="trip" key={key}><i /><s>{text}</s><button className="link" style={{ flex: 'none' }} onClick={() => setTrip(o.id, { deleted: false })}>Vrátit</button></div>;
    return (
      <div className={`trip ${open.has(key) ? 'open' : ''} ${o.id === marked?.tripId ? 'mark' : ''}`} key={key}>
        <i />
        <div style={{ flex: 1 }}>
          <button aria-expanded={open.has(key)} title="Upravit přejezd" onClick={() => toggle(key)}>{text}</button>
          {open.has(key) && (
            <div className="rec" style={{ padding: '8px 0' }}>
              <label className="f">Km <NumberField label="Km" value={t.km} placeholder={formatNumberCs(Math.round(tripKm({ ...o, kmOverride: null }) * 10) / 10)} onChange={(km) => setTrip(o.id, { km })} /></label>
              <label className="f">Vozidlo <Select label="Vozidlo" value={id(t.vehicleId)} options={[['', 'Výchozí'], ...categoryOptions(t.vehicleId ?? -1)]} onChange={(v) => setTrip(o.id, { vehicleId: num(v) })} /></label>
              <label className="f">Zakázka <Select label="Zakázka" value={o.invoiceBatchId ? id(o.orderId) : id(t.order)} disabled={!!o.invoiceBatchId} options={orderOptions(o.invoiceBatchId ? o.orderId : t.order, (autoOrderFor(day.orders, o.toPlaceId, date) ? o.toPlaceId : o.fromPlaceId))} onChange={(v) => setTrip(o.id, { order: num(v) })} /></label>
              <label className="f">Druh <Select label="Druh jízdy" value={t.privacy} options={[['auto', `Automaticky: ${privacyNow('auto', o.autoPrivate, t.order) ? 'soukromá' : 'služební'}`], ['business', 'Služební'], ['private', 'Soukromá']]} onChange={(v) => setTrip(o.id, { privacy: v as TripPrivacy })} /></label>
              {o.invoiceBatchId ? <span className="end muted small">vyfakturováno</span> : <span className="end"><button className="link red" style={{ flex: 'none' }} onClick={() => setTrip(o.id, { deleted: true })}>Smazat přejezd</button></span>}
            </div>
          )}
        </div>
      </div>
    );
  };

  const body = timeline.map((item) => {
    if (item.kind === 'travel') return tripRow(tripFor(item.fromMs, item.toMs), item.fromMs, item.toMs);
    const v = item.visit;
    const visit = draft.visits.find((x) => x.original.id === v.id)!;
    const records = recordsAt(item);
    const hours = records.filter((r) => r.unit === 'hour' && !r.deleted).reduce((s, r) => s + (r.quantity ?? 0), 0);
    const name = v.placeName ?? 'Neznámé místo';
    const after = stays[stays.indexOf(item) + 1];
    const next = after && draft.visits.find((x) => x.original.id === after.visit.id);
    const overlaps = !visit.deleted && !item.endsAfterDay && next && !next.deleted && !!visit.to && !!next.from && visit.to > next.from;
    return (
      <div className={`stay ${isHome(v) ? 'home' : ''} ${visit.deleted ? 'gone' : ''}`} key={`v${v.id}`}>
        <div className="head">
          <span className="no">{numbers.get(v.id)}</span>
          <b>{visit.deleted ? <s>{name}</s> : name}</b>
          {hours > 0 && <span className="cd">{formatHodiny(hours)}</span>}
        </div>
        {visit.deleted ? (
          <div className="rec"><span className="muted small">Pobyt se smaže, zápisy práce zůstanou.</span><span className="end"><button className="link" onClick={() => setVisit(v.id, { deleted: false })}>Vrátit</button></span></div>
        ) : (
          <div className="rec">
            {item.startsBeforeDay ? <span className="f">Od 0:00</span> : <label className="f">Od <input type="time" aria-label={`${name}: od`} value={visit.from} onChange={(e) => setVisit(v.id, { from: e.target.value })} /></label>}
            {item.endsAfterDay ? <span className="f">Do 24:00</span> : (
              <label className="f">Do <input type="time" aria-label={`${name}: do`} value={visit.to} onChange={(e) => setVisit(v.id, { to: e.target.value })} />{!v.endAt && !visit.to && <span>probíhá (teď {hhmm(Date.now())})</span>}</label>
            )}
            <span className="end">
              {!isHome(v) && v.placeId !== null && records.length === 0 && <button className="link" onClick={() => addRecord(v.placeId, visit)}>Zapsat práci</button>}
              <button className="link red" onClick={() => setVisit(v.id, { deleted: true })}>Smazat pobyt</button>
            </span>
          </div>
        )}
        {overlaps && <div className="small red">Končí až po začátku dalšího pobytu ({next.from}).</div>}
        {records.map((r) => recordRow(r, visit))}
      </div>
    );
  });
  const rest = draft.records.filter((r) => !shown.has(r.key));
  const manualTrips = draft.trips.filter((t) => t.original.isManual); // bez času, do průběhu dne nepatří
  const holiday = holidayName(date);
  const mine = draft.records.filter((r) => !r.deleted && r.workerId === ME_ID && r.unit === 'hour').reduce((s, r) => s + (r.quantity ?? 0), 0);
  const { startMs, endMs } = localDayBounds(date);
  const km = draft.trips.filter((t) => !t.deleted && !privateTrip(t) && Date.parse(t.original.startAt) >= startMs && Date.parse(t.original.startAt) < endMs).reduce((s, t) => s + kmOf(t), 0);

  return (
    <>
      <header className="row between">
        <div className="row">
          <button className="btn sq" aria-label="Předchozí den" onClick={() => onDate(shiftDay(date, -1))}><Icon name="vlevo" size={18} /></button>
          <div style={{ minWidth: 340 }}>
            <h1 className="cd" style={{ fontSize: 40 }}>{formatDayLong(date)}</h1>
            <div className="muted" style={{ fontSize: 14, marginTop: 4 }}>
              {[profile.name, mine > 0 ? formatDurationHM(mine * 3600000) : null, km > 0 ? `${Math.round(km)} km` : null, holiday].filter(Boolean).join(' · ')}
            </div>
          </div>
          <button className="btn sq" aria-label="Další den" onClick={() => onDate(shiftDay(date, 1))}><Icon name="vpravo" size={18} /></button>
        </div>
        <div className="row">
          {!changed && <button className="btn" onClick={onBack}>{backLabel}</button>}
          {changed && <button className="btn" disabled={saving} onClick={() => show(day)}>Vrátit změny</button>}
          <button className="btn p" disabled={!changed || saving} title="Ctrl+S" onClick={() => void save()}>{saving ? 'Ukládám…' : 'Uložit'}</button>
        </div>
      </header>
      {problem && <div className="notice bad" role="alert">{problem}</div>}
      {warning && <div className="notice bad" role="status" style={{ whiteSpace: 'pre-line' }}>Pozor, nevyřešená závada. {warning}</div>}

      <section className="columns">
        <div style={{ flex: '5 1 0', minWidth: 0 }}><DayMap day={day} stays={stays} numbers={numbers} selected={marked?.tripId ?? null} /></div>
        <div className="stack" style={{ flex: '4 1 0', minWidth: 440 }}>
          {body}
          {stays.length === 0 && rest.length === 0 && manualTrips.length === 0 && <div className="muted">Tenhle den je prázdný.</div>}
          {manualTrips.length > 0 && <div className="muted small" style={{ marginTop: 6 }}>RUČNÍ JÍZDY</div>}
          {manualTrips.map((t) => tripRow(t, 0, 0))}
          {rest.length > 0 && stays.length > 0 && <div className="muted small" style={{ marginTop: 6 }}>ZAPSÁNO BEZ POBYTU</div>}
          {rest.map((r) => {
            const name = r.placeId === null ? null : day.placeNames.get(r.placeId);
            return <div className="stay" key={r.key}>{name && <div className="head"><b>{name}</b></div>}{recordRow(r, null)}</div>;
          })}
          <button className="btn" onClick={() => addRecord(null, null)}>+ Přidat záznam ručně</button>
          <label className="stack muted small" style={{ gap: 6 }}>
            <span style={{ textTransform: 'uppercase', letterSpacing: '.06em' }}>Poznámka ke dni{settings.dayNoteRequired ? ' *' : ''}</span>
            <textarea className="area" rows={3} value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} />
          </label>
          {day.changes.length > 0 && (
            <details>
              <summary>Záznam změn ({day.changes.length})</summary>
              <div style={{ marginTop: 10 }}><ChangeList items={day.changes} /></div>
            </details>
          )}
        </div>
      </section>
    </>
  );
}
