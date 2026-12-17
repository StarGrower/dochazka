// Rozklik položky zakázky: ze kterých zápisů, jízd, tankování nebo výdajů se
// řádek skládá. Výpočet i texty jsou z jádra (packages/core/orderItems.ts).

import { useCallback, useEffect, useState } from 'react';

import { getSettings, updateSettings } from '../../../packages/core/db';
import { sortDays } from '../../../packages/core/dayOrder';
import { formatDayLabel, formatKc, formatKcExact } from '../../../packages/core/format';
import { getPhotoBase64 } from '../../../packages/core/machines';
import { getOrderItem, isCostItem, itemSummary, itemTotals, kmMismatch, orderItemFileName, orderItemHtml, orderItemXlsx, rowAmount, rowQuantity, rowRate, tripKmText, type ItemRow, type ItemTrip, type OrderItem } from '../../../packages/core/orderItems';
import type { EntryKind } from '../../../packages/core/orderEntries';
import { NO_LOCATION_LABEL } from '../../../packages/core/orderWork';
import { listPeople } from '../../../packages/core/orders';
import { A4_REPORT } from '../../../packages/core/pdfPage';
import type { AppSettings, Person } from '../../../packages/core/types';
import { Modal } from '../dialog';
import OrderEntry from '../OrderEntry';
import PdfPreview, { DayOrderPick, Toggle } from '../PdfPreview';
import { saveAs } from '../printing';
import { Icon, useKeepScroll, type DayFocus } from '../ui';
import { WorkerChips } from './OrderDetail';

interface Props {
  orderId: number;
  item: string;
  worker: number | null;
  scroll: number;
  onWorker(id: number | null): void;
  onBack(): void;
  onDay(date: string, focus: DayFocus | null): void;
  onError(e: unknown): void;
}

export default function OrderItemView({ orderId, item, worker, scroll, onWorker, onBack, onDay, onError }: Props) {
  const [data, setData] = useState<OrderItem | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [exporting, setExporting] = useState(false);
  const [photo, setPhoto] = useState<string | null>(null);
  const [entry, setEntry] = useState<{ kind: EntryKind; id: number } | null>(null); // úprava ručního záznamu
  useKeepScroll(data !== null, scroll);

  const load = useCallback(async () => {
    const d = await getOrderItem(orderId, item, worker);
    if (!d) return onBack();
    setPeople(await listPeople());
    setData(d);
    // onBack se mění s každým překreslením okna, položka tím nová není
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId, item, worker]);
  useEffect(() => {
    load().catch(onError);
  }, [load, onError]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('.modal')) onBack();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  if (!data) return null;
  const { order } = data;
  const totals = itemTotals(data);
  const cost = isCostItem(item);
  const person = item.startsWith('clovek');
  const custom = item.startsWith('polozka');
  const tripLink = (t: ItemTrip) => t.manual ? <>{t.from} → {t.to}</> : <button className="link" style={{ padding: 0 }} title="Ukázat jízdu na mapě dne" onClick={(e) => { e.stopPropagation(); onDay(t.date, { date: t.date, tripId: t.id }); }}>{t.from} → {t.to}</button>;
  // Ruční jízda, nákup a položka se otevřou k úpravě, ostatní v detailu dne.
  const editKind = (r: ItemRow): EntryKind | null => (r.trip?.manual ? 'trip' : r.kind === 'expense' || r.kind === 'purchase' ? 'purchase' : r.kind === 'item' ? 'item' : null);
  const open = (r: ItemRow) => editKind(r) ? setEntry({ kind: editKind(r)!, id: r.id }) : onDay(r.date, r.kind === 'record' ? { date: r.date, recordId: r.id } : r.kind === 'trip' ? { date: r.date, tripId: r.id } : null);
  const what = (r: ItemRow) => {
    if (r.trip) return <>{tripLink(r.trip)}<div className="muted small">{[r.what, r.why, r.note].filter(Boolean).join(' · ')}</div></>;
    const mismatch = kmMismatch(r);
    return (
      <>
        {person ? <b>{r.what}</b> : r.kind === 'record' ? r.place : r.what}
        {(person || r.kind === 'purchase') && r.place && <div className="muted small">{r.place}</div>}
        {r.noLocation && <div className="muted small">{NO_LOCATION_LABEL}</div>}
        {r.note && <div className="muted small" style={{ whiteSpace: 'pre-line' }}>{r.note}</div>}
        {r.trips.map((t) => <div key={t.id} className="small" style={{ marginTop: 4 }}>{tripLink(t)} <span className="muted">{t.time} · {tripKmText(t)}</span></div>)}
        {r.unit === 'km' && <div className="muted small">{r.trips.length > 0 ? 'Km těchto jízd jsou zapsané v práci, účtují se tady.' : 'Km zapsané ručně, bez jízdy.'}</div>}
        {mismatch && <div className="small yellow">{mismatch}</div>}
        {r.photoId !== null && <button className="link small" style={{ padding: 0 }} onClick={(e) => {
          e.stopPropagation();
          getPhotoBase64(r.photoId!).then((p) => (p ? setPhoto(p) : Promise.reject(new Error('Fotka účtenky v tomhle počítači není.')))).catch(onError);
        }}>Ukázat účtenku</button>}
      </>
    );
  };

  return (
    <>
      <header className="row between">
        <div className="row" style={{ flexWrap: 'nowrap' }}>
          <button className="btn sq" aria-label="Zpět do zakázky" onClick={onBack}><Icon name="vlevo" size={18} /></button>
          <div>
            <div className="muted small">{order.name}</div>
            <h1 className="cd" style={{ fontSize: 40 }}>{data.color && <i className="sw" style={{ background: data.color, width: 18, height: 18 }} />}{data.name}</h1>
          </div>
        </div>
        {data.rows.length > 0 && <button className="btn" onClick={() => setExporting(true)}>Export této položky</button>}
      </header>
      <WorkerChips people={people} worker={worker} onWorker={onWorker} />

      <div className="panel stack">
        <div className="yellow" style={{ fontWeight: 700, fontSize: 24 }}>{itemSummary(data)}</div>
        {data.calc.map((c) => <div key={c} className="soft">{c}</div>)}
        {data.hint && <div className="muted small">{data.hint}</div>}
      </div>

      {data.rows.length === 0 ? <div className="muted">{worker === null ? 'Žádné záznamy.' : 'Vybraná osoba tu nic nemá.'}</div> : (
        <table className="table">
          <thead><tr><th>Den</th><th>Kdo</th><th>{item === 'km' ? 'Odkud → kam' : cost || person || custom || item === 'nakupy' ? 'Co' : 'Místo'}</th>{!cost && <><th className="r">Množství</th><th className="r">{item === 'nakupy' ? 'Doklad' : 'Sazba'}</th></>}<th className="r">Částka</th></tr></thead>
          <tbody>
            {sortDays(data.rows, 'desc').map((r) => (
              <tr key={r.key} onClick={() => open(r)} title={editKind(r) ? 'Upravit' : 'Otevřít den'}>
                <td style={{ whiteSpace: 'nowrap' }}><button className="cellbtn">{r.date ? formatDayLabel(r.date) : 'bez data'}</button>{r.time && <div className="muted small">{r.time}</div>}</td>
                <td>{r.who}</td>
                <td>{what(r)}</td>
                {!cost && <><td className="r">{r.trip ? tripKmText(r.trip) : rowQuantity(r)}</td><td className="r soft">{rowRate(r)}</td></>}
                <td className="r"><b>{rowAmount(r)}</b>{r.invoiced && <div className="muted small">vyfakturováno</div>}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr><td colSpan={3}><b>{item === 'palivo' ? 'Tankování stroje celkem' : 'Celkem'}</b></td>{!cost && <><td className="r"><b>{totals.quantity}</b></td><td /></>}<td className="r yellow"><b>{formatKcExact(totals.amountKc)}</b></td></tr>
          </tfoot>
        </table>
      )}
      {item === 'palivo' && data.rows.length > 0 && <div className="muted small">Z toho na tuhle zakázku připadá {formatKc(-data.totalKc)}.</div>}

      {entry && <OrderEntry orderId={orderId} kind={entry.kind} id={entry.id} onClose={() => setEntry(null)} onError={onError} onSaved={() => { setEntry(null); load().catch(onError); }} />}
      {photo && <Modal title="Účtenka" onClose={() => setPhoto(null)} actions={<button className="btn" onClick={() => setPhoto(null)}>Zavřít</button>}><img alt="Účtenka" src={`data:image/jpeg;base64,${photo}`} style={{ maxWidth: '100%', maxHeight: '65vh', objectFit: 'contain' }} /></Modal>}
      {exporting && <ItemExport data={data} onClose={() => setExporting(false)} onError={onError} />}
    </>
  );
}

function ItemExport({ data, onClose, onError }: { data: OrderItem; onClose(): void; onError(e: unknown): void }) {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [withPrices, setPrices] = useState(true);
  const [withNotes, setNotes] = useState(false);
  useEffect(() => {
    getSettings().then(setSettings).catch(onError);
  }, [onError]);
  if (!settings) return null;
  const cost = isCostItem(data.item);
  const options = { withPrices, withNotes, dayOrder: settings.reportDayOrder };
  const name = orderItemFileName(data);
  return (
    <PdfPreview title={`Rozpis: ${data.name}`} html={orderItemHtml(data, settings, options)} page={A4_REPORT} fileName={`${name}.pdf`} onClose={onClose}>
      {cost ? <p className="muted small">Náklady zakázky. Jen pro tebe.</p> : (
        <>
          <Toggle label="S cenami" value={withPrices} onChange={setPrices} />
          <Toggle label="S poznámkami" value={withNotes} onChange={setNotes} />
        </>
      )}
      <DayOrderPick value={settings.reportDayOrder} onChange={(next) => {
        setSettings({ ...settings, reportDayOrder: next });
        updateSettings({ reportDayOrder: next }).catch(onError);
      }} />
      <button className="btn" onClick={() => saveAs(`${name}.xlsx`, () => orderItemXlsx(data, options)).catch(onError)}>Uložit Excel…</button>
      <p className="muted small">Soukromá místa se v souboru jménem nevypíšou.</p>
    </PdfPreview>
  );
}
