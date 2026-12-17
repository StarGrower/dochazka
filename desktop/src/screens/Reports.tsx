// Výkaz pro šéfa: období, místa, pracovník a volby; PDF, tisk, Excel, CSV.
// Soukromá místa se nikdy nevypíšou, soukromé jízdy jen na přání (packages/core/report.ts).

import { useEffect, useState } from 'react';

import '../mapImage';
import { getSettings, listPlaces, updateSettings } from '../../../packages/core/db';
import { toIsoDate } from '../../../packages/core/format';
import { listPeople } from '../../../packages/core/orders';
import { A4_REPORT } from '../../../packages/core/pdfPage';
import { collectReport, reportCsv, reportHtml, reportXlsx, type ReportData, type ReportOptions } from '../../../packages/core/report';
import { omittedText } from '../../../packages/core/tripKind';
import type { AppSettings, DayOrder, Person, Place } from '../../../packages/core/types';
import PdfPreview, { DayOrderPick, Saved, Toggle } from '../PdfPreview';
import { saveAs } from '../printing';
import SignaturePad from '../SignaturePad';

const PERIODS = [['thisWeek', 'Tento týden'], ['lastWeek', 'Minulý týden'], ['thisMonth', 'Tento měsíc'], ['lastMonth', 'Minulý měsíc'], ['custom', 'Vlastní']] as const;
type Period = (typeof PERIODS)[number][0];

function range(p: Period): { from: string; to: string } {
  const now = new Date();
  const [y, m, d] = [now.getFullYear(), now.getMonth(), now.getDate()];
  if (p === 'thisMonth' || p === 'lastMonth') {
    const month = p === 'lastMonth' ? m - 1 : m;
    return { from: toIsoDate(new Date(y, month, 1)), to: toIsoDate(new Date(y, month + 1, 0)) };
  }
  const monday = d - ((now.getDay() + 6) % 7) - (p === 'lastWeek' ? 7 : 0);
  return { from: toIsoDate(new Date(y, m, monday)), to: toIsoDate(new Date(y, m, monday + 6)) };
}

type Options = Pick<ReportOptions, 'withPrices' | 'withMap' | 'detailed' | 'withNotes' | 'hidePrivateTrips'>;

export default function Reports({ onError }: { onError(e: unknown): void }) {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [places, setPlaces] = useState<Place[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [period, setPeriod] = useState<Period>('lastMonth');
  const [dates, setDates] = useState(() => range('lastMonth'));
  const [placeIds, setPlaceIds] = useState<number[]>([]); // prázdné = všechna
  const [worker, setWorker] = useState<number | null>(null);
  // Výkaz jde ven - poznámky ke dnům jen na výslovné zapnutí.
  const [options, setOptions] = useState<Options>({ withPrices: true, withMap: false, detailed: false, withNotes: false, hidePrivateTrips: true });
  const [signing, setSigning] = useState(false);
  const [signature, setSignature] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [empty, setEmpty] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ data: ReportData; html: string } | null>(null);

  useEffect(() => {
    getSettings().then(setSettings).catch(onError);
    listPlaces().then((p) => setPlaces(p.filter((x) => !x.isPrivate && !x.isHome))).catch(onError);
    listPeople().then(setPeople).catch(onError);
  }, [onError]);
  if (!settings) return null;

  const valid = dates.from !== '' && dates.to !== '' && dates.from <= dates.to;
  const name = `Vykaz-${dates.from}-az-${dates.to}`;

  const make = async (format: 'pdf' | 'xlsx' | 'csv') => {
    setBusy(true);
    setEmpty(false);
    setSaved(null);
    try {
      const data = await collectReport({
        ...dates, ...options, placeIds: placeIds.length > 0 ? placeIds : null, workerId: worker,
        dayOrder: settings.reportDayOrder, signatureSvgPath: signing ? signature : null,
      });
      if (data.days.length === 0) setEmpty(true);
      else if (format === 'pdf') setPreview({ data, html: await reportHtml(data, settings) });
      else setSaved(await saveAs(`${name}.${format}`, () => (format === 'csv' ? new TextEncoder().encode(reportCsv(data)) : reportXlsx(data))));
    } catch (e) {
      onError(e);
    }
    setBusy(false);
  };

  // Pořadí dnů si appka pamatuje, stejně jako v telefonu.
  const changeOrder = (dayOrder: DayOrder) => {
    setSettings({ ...settings, reportDayOrder: dayOrder });
    updateSettings({ reportDayOrder: dayOrder }).catch(onError);
  };
  // Volba v náhledu platí i pro obrazovku (a tedy i pro Excel).
  const redo = async (change: Partial<ReportOptions>) => {
    if (!preview) return;
    const next = { ...preview.data.options, ...change };
    try {
      // Jiné jízdy = jiná data, ostatní volby mění jen vzhled.
      const data = change.hidePrivateTrips !== undefined ? await collectReport(next) : { ...preview.data, options: next };
      setPreview({ data, html: await reportHtml(data, settings) });
    } catch (e) {
      onError(e);
    }
  };
  const change = (c: Partial<Options>) => {
    setOptions({ ...options, ...c });
    void redo(c);
  };
  const setDate = (d: Partial<typeof dates>) => {
    setPeriod('custom');
    setDates({ ...dates, ...d });
  };

  const prices = <Toggle label="S cenami" hint="Sazby, příplatky a částky" value={options.withPrices} onChange={(withPrices) => change({ withPrices })} />;
  const notes = <Toggle label="Zahrnout poznámky ke dnům" hint="Výkaz jde ven, proto jsou běžně vypnuté" value={options.withNotes ?? false} onChange={(withNotes) => change({ withNotes })} />;

  const noPrivate = <Toggle label="Bez soukromých jízd" hint="Vynechá jejich km i trasy" value={options.hidePrivateTrips ?? true} onChange={(hidePrivateTrips) => change({ hidePrivateTrips })} />;
  const omitted = preview && omittedText(preview.data.omitted);

  return (
    <>
      <header>
        <h1 className="cd">Výkaz pro šéfa</h1>
        <div className="muted" style={{ marginTop: 6 }}>Soukromá místa se ve výkazu nikdy nezobrazí. Přehled jedné zakázky vytvoříš v jejím detailu.</div>
      </header>
      <section className="columns">
        <div className="panel stack" style={{ flex: 1, minWidth: 0, gap: 16 }}>
          <h2 className="cd">Období</h2>
          <div className="row" style={{ gap: 8 }}>
            {PERIODS.map(([key, label]) => <button key={key} className={`chip ${period === key ? 'on' : ''}`} onClick={() => { setPeriod(key); if (key !== 'custom') setDates(range(key)); }}>{label}</button>)}
          </div>
          <div className="row f">
            <input type="date" aria-label="Od" value={dates.from} onChange={(e) => setDate({ from: e.target.value })} />–
            <input type="date" aria-label="Do" value={dates.to} onChange={(e) => setDate({ to: e.target.value })} />
            {!valid && <span className="red small">Začátek musí být před koncem.</span>}
          </div>
          {places.length > 0 && (
            <>
              <h2 className="cd">Místa</h2>
              <div className="row" style={{ gap: 8 }}>
                <button className={`chip ${placeIds.length === 0 ? 'on' : ''}`} onClick={() => setPlaceIds([])}>Všechna</button>
                {places.map((p) => <button key={p.id} className={`chip ${placeIds.includes(p.id) ? 'on' : ''}`} onClick={() => setPlaceIds((l) => (l.includes(p.id) ? l.filter((x) => x !== p.id) : [...l, p.id]))}>{p.orderLabel ? `${p.name} · ${p.orderLabel}` : p.name}</button>)}
              </div>
            </>
          )}
          {people.length > 1 && (
            <>
              <h2 className="cd">Pracovník</h2>
              <div className="row" style={{ gap: 8 }}>
                {[{ id: null as number | null, name: 'Všichni' }, ...people].map((p) => <button key={p.id ?? 'vse'} className={`chip ${worker === p.id ? 'on' : ''}`} onClick={() => setWorker(p.id)}>{p.name}</button>)}
              </div>
            </>
          )}
        </div>
        <div className="panel stack" style={{ flex: '0 0 380px', gap: 16 }}>
          <h2 className="cd">Volby</h2>
          {prices}
          <Toggle label="Podrobně" hint="Pobyty s časy a přejezdy, jinak souhrn po dnech" value={options.detailed} onChange={(detailed) => change({ detailed })} />
          <Toggle label="S mapou tras" hint="Jen v PDF, podklad z OpenStreetMap" value={options.withMap} onChange={(withMap) => change({ withMap })} />
          {notes}
          {noPrivate}
          <Toggle label="Podpis na konci" value={signing} onChange={setSigning} />
          {signing && <SignaturePad value={signature} onChange={setSignature} />}
          <DayOrderPick value={settings.reportDayOrder} onChange={changeOrder} />
        </div>
      </section>
      {empty && <div className="notice">V tomhle období nejsou žádné zápisy ani pobyty.</div>}
      {saved && <Saved path={saved} onError={onError} />}
      <div className="row">
        <button className="btn p" disabled={busy || !valid} onClick={() => make('pdf')}>{busy ? 'Připravuji…' : 'Náhled, PDF a tisk'}</button>
        <button className="btn" disabled={busy || !valid} onClick={() => make('xlsx')}>Uložit Excel…</button>
        <button className="btn" disabled={busy || !valid} onClick={() => make('csv')}>Uložit CSV…</button>
      </div>

      {preview && (
        <PdfPreview title="Výkaz pro šéfa" html={preview.html} page={A4_REPORT} fileName={`${name}.pdf`} onClose={() => setPreview(null)}>
          {prices}
          {notes}
          {noPrivate}
          {omitted && <div className="notice" role="status">{omitted}</div>}
          <DayOrderPick value={settings.reportDayOrder} onChange={(dayOrder) => { changeOrder(dayOrder); void redo({ dayOrder }); }} />
        </PdfPreview>
      )}
    </>
  );
}
