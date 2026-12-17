// Přehled měsíce (předloha 1): součty, kalendář a vybraný den vpravo.

import { useEffect, useMemo, useState } from 'react';

import { getMonthSummary, getSettings } from '../../../packages/core/db';
import { getMonthTripKm } from '../../../packages/core/tripKind';
import { formatDayLong, formatHodiny, formatKc, formatQuantity, monthLabel, todayIso, weekdayShort } from '../../../packages/core/format';
import { holidayName } from '../../../packages/core/holidays';
import { daysOverdue, invoicesLabel } from '../../../packages/core/invoiceFilter';
import { listInvoices } from '../../../packages/core/invoices';
import { listOrderSummaries } from '../../../packages/core/orders';
import type { MonthDaySummary } from '../../../packages/core/types';
import { loadDay, type DayData } from '../dayData';
import type { Profile } from '../profiles';
import { Icon, isTyping, shiftDay, Stat } from '../ui';

interface Props {
  date: string;
  profile: Profile;
  profiles: Profile[];
  onDate(date: string): void;
  onOpenDay(): void;
  onProfile(id: string): void;
  onError(e: unknown): void;
}

interface Month {
  days: Record<string, MonthDaySummary>;
  km: number;
  unbilledKc: number;
  overdue: number;
  monday: boolean;
}

const label = (d: MonthDaySummary | undefined) =>
  !d ? '' : d.hours > 0 ? formatHodiny(d.hours) : d.days > 0 ? formatQuantity(d.days, 'day') : d.km > 0 ? formatQuantity(d.km, 'km') : '';

export default function Overview({ date, profile, profiles, onDate, onOpenDay, onProfile, onError }: Props) {
  const [month, setMonth] = useState<Month | null>(null);
  const [day, setDay] = useState<DayData | null>(null);
  const year = Number(date.slice(0, 4));
  const mon = Number(date.slice(5, 7));
  const today = todayIso();

  useEffect(() => {
    let live = true;
    (async () => {
      const [days, km, orders, invoices, settings] = await Promise.all([getMonthSummary(year, mon), getMonthTripKm(year, mon), listOrderSummaries(), listInvoices(), getSettings()]);
      if (!live) return;
      setMonth({
        days,
        km: Object.values(km).reduce((s, v) => s + v, 0),
        unbilledKc: orders.reduce((s, o) => s + o.unbilledKc, 0),
        overdue: invoices.filter((i) => daysOverdue(i, todayIso()) > 0).length,
        monday: settings.weekStartsMonday,
      });
    })().catch(onError);
    return () => {
      live = false;
    };
  }, [year, mon, profile.id, onError]);

  useEffect(() => {
    let live = true;
    loadDay(date).then((d) => live && setDay(d)).catch(onError);
    return () => {
      live = false;
    };
  }, [date, profile.id, onError]);

  const goMonth = (delta: number) => {
    const last = new Date(year, mon - 1 + delta + 1, 0).getDate();
    const d = new Date(year, mon - 1 + delta, Math.min(Number(date.slice(8)), last), 12);
    onDate(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (isTyping(e)) return;
      const step: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
      if (step[e.key]) onDate(shiftDay(date, step[e.key]));
      else if (e.key === 'PageUp') goMonth(-1);
      else if (e.key === 'PageDown') goMonth(1);
      else if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) onOpenDay();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  const cells = useMemo(() => {
    const first = new Date(year, mon - 1, 1).getDay(); // 0 = neděle
    const before = month?.monday === false ? first : (first + 6) % 7;
    const count = Math.ceil((before + new Date(year, mon, 0).getDate()) / 7) * 7;
    const start = `${year}-${String(mon).padStart(2, '0')}-01`;
    return Array.from({ length: count }, (_, i) => shiftDay(start, i - before));
  }, [year, mon, month?.monday]);

  const hours = Object.values(month?.days ?? {}).reduce((s, d) => s + d.hours, 0);
  const weekdays = month?.monday === false ? [6, 0, 1, 2, 3, 4, 5] : [0, 1, 2, 3, 4, 5, 6];
  const holiday = holidayName(date);

  return (
    <>
      <header className="row between">
        <div className="row">
          <button className="btn sq" aria-label="Předchozí měsíc" onClick={() => goMonth(-1)}><Icon name="vlevo" size={18} /></button>
          <h1 className="cd" style={{ minWidth: 300, textAlign: 'center' }}>{monthLabel(year, mon)}</h1>
          <button className="btn sq" aria-label="Další měsíc" onClick={() => goMonth(1)}><Icon name="vpravo" size={18} /></button>
          {date.slice(0, 7) !== today.slice(0, 7) && <button className="btn" onClick={() => onDate(today)}>Dnes</button>}
        </div>
        <div className="row" role="group" aria-label="Osoba" style={{ gap: 8 }}>
          {profiles.map((p) => (
            <button key={p.id} className={`chip ${p.id === profile.id ? 'on' : ''}`} onClick={() => onProfile(p.id)}>{p.name}</button>
          ))}
        </div>
      </header>

      <section className="cards">
        <Stat value={formatHodiny(hours)} label="odpracováno" tone="yellow" />
        <Stat value={`${Math.round(month?.km ?? 0)} km`} label="najeto" />
        <Stat value={formatKc(month?.unbilledKc ?? 0)} label="nevyfakturováno" title="Všechny zakázky dohromady, ne jen tento měsíc" />
        <Stat value={invoicesLabel(month?.overdue ?? 0)} label="po splatnosti" alert={(month?.overdue ?? 0) > 0} />
      </section>

      <section className="columns">
        <div className="panel" style={{ flex: '3 1 0', minWidth: 0, padding: 16 }}>
          <div className="grid7 weekdays">{weekdays.map((i) => <span key={i}>{weekdayShort(i)}</span>)}</div>
          <div className="grid7">
            {cells.map((iso) => {
              const inMonth = iso.slice(5, 7) === date.slice(5, 7);
              const d = inMonth ? month?.days[iso] : undefined;
              const text = label(d);
              const cls = ['cell', !inMonth && 'out', text && 'full', iso === today && 'today', inMonth && holidayName(iso) && 'holiday', iso === date && 'sel'].filter(Boolean).join(' ');
              return (
                <button key={iso} className={cls} tabIndex={-1} title={holidayName(iso) ?? undefined} aria-label={`${formatDayLong(iso)} ${text}`} aria-pressed={iso === date} onClick={() => onDate(iso)} onDoubleClick={onOpenDay}>
                  <span className="d">{Number(iso.slice(8))}</span>
                  <span className="cd h">{text}</span>
                </button>
              );
            })}
          </div>
        </div>

        <aside className="panel stack" style={{ flex: '1 1 0', minWidth: 300, gap: 14 }}>
          <div className="row between" style={{ alignItems: 'baseline' }}>
            <h2 className="cd">{formatDayLong(date).replace(/ \d{4}$/, '')}</h2>
            <span className="cd yellow" style={{ fontWeight: 700, fontSize: 22 }}>{day && day.hours > 0 ? formatHodiny(day.hours) : ''}</span>
          </div>
          <div className="muted" style={{ fontSize: 14 }}>
            {[profile.name, day && day.km > 0 ? `${Math.round(day.km)} km` : null, holiday].filter(Boolean).join(' · ')}
          </div>
          {day && day.records.length === 0 && <div className="muted">Žádný zápis práce.</div>}
          <ol className="list">
            {day?.records.map((r) => (
              <li key={r.id}>
                <span>
                  <b>{r.placeName ?? r.categoryName}</b>
                  <span className="muted small">
                    {[r.from && r.to ? `${r.from} – ${r.to}` : null, r.placeName ? r.categoryName : null, r.workerName].filter(Boolean).join(' · ')}
                  </span>
                </span>
                <span className="cd" style={{ fontWeight: 700, fontSize: 20, whiteSpace: 'nowrap' }}>{formatQuantity(r.quantity, r.unit)}</span>
              </li>
            ))}
          </ol>
          {day?.note && <div className="small muted" style={{ whiteSpace: 'pre-wrap' }}>{day.note}</div>}
          <button className="btn" onClick={onOpenDay}>Otevřít den</button>
        </aside>
      </section>
    </>
  );
}
