// Výkaz pro šéfa: období (místa, pracovník) nebo vybrané zakázky a volby;
// PDF, tisk, Excel, CSV, u víc zakázek i složka nebo ZIP.
// Soukromá místa se nikdy nevypíšou, soukromé jízdy jen na přání (packages/core/report.ts).

import { useEffect, useState } from 'react';

import '../mapImage';
import { getSettings, listPlaces, updateSettings } from '../../../packages/core/db';
import { toIsoDate } from '../../../packages/core/format';
import { listOrders, listPeople } from '../../../packages/core/orders';
import { collectOrdersReport, ordersFileNames, ordersReportHtml, ordersReportXlsx, splitOrders, withOptions, type OrdersReport } from '../../../packages/core/ordersReport';
import { A4_REPORT } from '../../../packages/core/pdfPage';
import { collectReport, reportCsv, reportHtml, reportXlsx, type ReportData, type ReportOptions } from '../../../packages/core/report';
import { omittedText } from '../../../packages/core/tripKind';
import type { AppSettings, DayOrder, Order, Person, Place } from '../../../packages/core/types';
import { zipOf, type NamedFile } from '../invoicePdf';
import OrderPicker from '../OrderPicker';
import PdfPreview, { DayOrderPick, Saved, Toggle } from '../PdfPreview';
import { pdfBytes, saveAllTo, saveAs } from '../printing';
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

type Preview = { html: string } & ({ data: ReportData; orders?: undefined } | { orders: OrdersReport; data?: undefined });
type Output = 'one' | 'folder' | 'zip';

// orderId: otevřeno z detailu zakázky, rovnou s ní vybranou.
export default function Reports({ orderId, onError }: { orderId?: number | null; onError(e: unknown): void }) {
  const [mode, setMode] = useState<'period' | 'orders'>(orderId ? 'orders' : 'period');
  const [orders, setOrders] = useState<Order[]>([]);
  const [picked, setPicked] = useState<number[]>(orderId ? [orderId] : []);
  const [output, setOutput] = useState<Output>('one');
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
  const [preview, setPreview] = useState<Preview | null>(null);

  useEffect(() => {
    getSettings().then(setSettings).catch(onError);
    listPlaces().then((p) => setPlaces(p.filter((x) => !x.isPrivate && !x.isHome))).catch(onError);
    listPeople().then(setPeople).catch(onError);
    listOrders().then(setOrders).catch(onError);
  }, [onError]);
  if (!settings) return null;

  const valid = dates.from !== '' && dates.to !== '' && dates.from <= dates.to;
  const name = `Vykaz-${dates.from}-az-${dates.to}`;

  // Zakázky jdou za sebou tak, jak jsou v seznamu.
  const chosen = orders.filter((o) => picked.includes(o.id)).map((o) => o.id);
  const separate = output !== 'one' && chosen.length > 1;
  const saveOrders = async (report: OrdersReport, format: 'pdf' | 'xlsx') => {
    const list = separate ? splitOrders(report) : [report];
    const names = ordersFileNames(list);
    const content = async (r: OrdersReport) => (format === 'xlsx' ? ordersReportXlsx(r) : pdfBytes(await ordersReportHtml(r, settings), A4_REPORT));
    const all = async () => {
      const files: NamedFile[] = [];
      for (const [i, r] of list.entries()) files.push({ name: `${names[i]}.${format}`, bytes: await content(r) });
      return files;
    };
    if (!separate) return saveAs(`${names[0]}.${format}`, () => content(report));
    if (output === 'zip') return saveAs(`Zakazky-${toIsoDate(new Date())}.zip`, async () => zipOf(await all()));
    return saveAllTo(all);
  };
  const makeOrders = async (format: 'pdf' | 'xlsx') => {
    setBusy(true);
    setEmpty(false);
    setSaved(null);
    try {
      const report = await collectOrdersReport(chosen, { ...options, dayOrder: settings.reportDayOrder, signatureSvgPath: signing ? signature : null });
      if (format === 'pdf') setPreview({ orders: report, html: await ordersReportHtml(report, settings) });
      else setSaved(await saveOrders(report, 'xlsx'));
    } catch (e) {
      onError(e);
    }
    setBusy(false);
  };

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
    try {
      if (preview.orders) {
        const now = preview.orders;
        const report = change.hidePrivateTrips !== undefined ? await collectOrdersReport(now.parts.map((p) => p.order.id), { ...now.options, ...change }) : withOptions(now, change);
        setPreview({ orders: report, html: await ordersReportHtml(report, settings) });
        return;
      }
      const next = { ...preview.data.options, ...change };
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
  const omitted = preview && omittedText((preview.orders ?? preview.data).omitted);
  const ready = mode === 'orders' ? chosen.length > 0 : valid;

  return (
    <>
      <header>
        <h1 className="cd">Výkaz pro šéfa</h1>
        <div className="muted" style={{ marginTop: 6 }}>Soukromá místa se ve výkazu nikdy nezobrazí.</div>
      </header>
      <section className="columns">
        <div className="panel stack" style={{ flex: 1, minWidth: 0, gap: 16 }}>
          <div className="row" style={{ gap: 8 }} role="group" aria-label="Výkaz podle">
            <button className={`chip ${mode === 'period' ? 'on' : ''}`} aria-pressed={mode === 'period'} onClick={() => setMode('period')}>Období</button>
            <button className={`chip ${mode === 'orders' ? 'on' : ''}`} aria-pressed={mode === 'orders'} onClick={() => setMode('orders')}>Zakázky</button>
          </div>
          {mode === 'orders' && (
            <>
              <h2 className="cd">Zakázky</h2>
              <OrderPicker orders={orders} selected={chosen} onChange={setPicked} />
              {chosen.length > 1 && (
                <>
                  <h2 className="cd">Výstup</h2>
                  <div className="row" style={{ gap: 8 }}>
                    {([['one', 'Jeden soubor'], ['folder', 'Soubor pro každou, do složky'], ['zip', 'Soubor pro každou, v ZIPu']] as const).map(([key, label]) => <button key={key} className={`chip ${output === key ? 'on' : ''}`} aria-pressed={output === key} onClick={() => setOutput(key)}>{label}</button>)}
                  </div>
                  {output === 'one' && <div className="muted small">V PDF začíná každá zakázka na nové stránce, na konci je souhrn. V Excelu má každá svůj list.</div>}
                </>
              )}
            </>
          )}
          {mode === 'period' && (
            <>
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
        <button className="btn p" disabled={busy || !ready} onClick={() => (mode === 'orders' ? makeOrders('pdf') : make('pdf'))}>{busy ? 'Připravuji…' : 'Náhled, PDF a tisk'}</button>
        <button className="btn" disabled={busy || !ready} onClick={() => (mode === 'orders' ? makeOrders('xlsx') : make('xlsx'))}>Uložit Excel…</button>
        {mode === 'period' && <button className="btn" disabled={busy || !valid} onClick={() => make('csv')}>Uložit CSV…</button>}
      </div>

      {preview && (
        <PdfPreview title={preview.orders ? 'Výkaz zakázek' : 'Výkaz pro šéfa'} html={preview.html} page={A4_REPORT} fileName={preview.orders ? `${ordersFileNames([preview.orders])[0]}.pdf` : `${name}.pdf`} save={preview.orders && separate ? () => saveOrders(preview.orders!, 'pdf') : undefined} onClose={() => setPreview(null)}>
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
