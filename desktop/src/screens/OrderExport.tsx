// Přehled zakázky na papír: pro odběratele (bez nákladů), nebo interní.

import { useEffect, useState } from 'react';

import { getSettings, updateSettings } from '../../../packages/core/db';
import { safeFileName } from '../../../packages/core/format';
import { orderReportHtml, orderReportXlsx, type OrderReportKind } from '../../../packages/core/orderReport';
import { listClients, type OrderDetail } from '../../../packages/core/orders';
import { A4_REPORT } from '../../../packages/core/pdfPage';
import type { AppSettings, Client, DayOrder } from '../../../packages/core/types';
import PdfPreview, { DayOrderPick, Toggle } from '../PdfPreview';
import { saveAs } from '../printing';

export default function OrderExport({ detail, workerName, onClose, onError }: { detail: OrderDetail; workerName: string | null; onClose(): void; onError(e: unknown): void }) {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [client, setClient] = useState<Client | null>(null);
  const [kind, setKind] = useState<OrderReportKind>('client');
  const [notes, setNotes] = useState(true);
  const { order } = detail;

  useEffect(() => {
    (async () => {
      setClient((await listClients()).find((c) => c.id === order.clientId) ?? null);
      setSettings(await getSettings());
    })().catch(onError);
  }, [order.clientId, onError]);
  if (!settings) return null;

  const internal = kind === 'internal';
  const withNotes = internal && notes;
  const dayOrder = settings.reportDayOrder;
  const base = `Zakazka-${safeFileName(order.name)}-${internal ? 'interni' : 'pro-odberatele'}`;
  const changeOrder = (next: DayOrder) => {
    setSettings({ ...settings, reportDayOrder: next });
    updateSettings({ reportDayOrder: next }).catch(onError);
  };

  return (
    <PdfPreview title="Přehled zakázky" html={orderReportHtml(detail, kind, settings, client, workerName, withNotes, dayOrder)} page={A4_REPORT} fileName={`${base}.pdf`} onClose={onClose}>
      <div className="row" style={{ gap: 8 }} role="group" aria-label="Pro koho">
        <button className={`chip ${internal ? '' : 'on'}`} onClick={() => setKind('client')}>Pro odběratele</button>
        <button className={`chip ${internal ? 'on' : ''}`} onClick={() => setKind('internal')}>Interní</button>
      </div>
      <p className="muted small">{internal ? 'S náklady, výsledkem, lidmi a dny. Jen pro tebe.' : 'Bez nákladů a výsledku.'}</p>
      {internal && <Toggle label="Zahrnout poznámky ke dnům" value={notes} onChange={setNotes} />}
      {internal && <DayOrderPick value={dayOrder} onChange={changeOrder} />}
      <button className="btn" onClick={() => saveAs(`${base}.xlsx`, () => orderReportXlsx(detail, kind, withNotes, dayOrder)).catch(onError)}>Uložit Excel…</button>
    </PdfPreview>
  );
}
