// Upomínka: text ze šablony ke zkopírování a přílohy do složky. Zprávu
// posílá člověk sám, do historie faktury se zapíše až po potvrzení.

import { useEffect, useState } from 'react';

import { getSettings } from '../../../packages/core/db';
import { invoiceFileName } from '../../../packages/core/invoiceFiles';
import { reminderText } from '../../../packages/core/invoiceReminderText';
import { addInvoiceReminder } from '../../../packages/core/invoices';
import { qrPng } from '../../../packages/core/qrPng';
import { invoiceSpayd } from '../../../packages/core/spayd';
import type { Invoice } from '../../../packages/core/types';
import { Modal } from '../dialog';
import { currentInvoicePdf } from '../invoicePdf';
import { Saved } from '../PdfPreview';
import { saveAs } from '../printing';
import { message } from '../ui';

export default function InvoiceReminder({ invoice, onClose, onSent, onError }: { invoice: Invoice; onClose(): void; onSent?(): void; onError(e: unknown): void }) {
  const [text, setText] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [withPdf, setWithPdf] = useState(false);
  const [withQr, setWithQr] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const spayd = invoiceSpayd(invoice);

  useEffect(() => {
    getSettings().then((s) => setText(reminderText(s.invoiceReminderTemplate, invoice))).catch(onError);
  }, [invoice, onError]);
  if (text === null) return null;

  const attempt = (task: () => Promise<void>) => () => {
    setProblem(null);
    task().catch((e) => setProblem(message(e)));
  };
  const save = (name: string, content: () => Uint8Array | Promise<Uint8Array>, done: (v: boolean) => void) => attempt(async () => {
    const path = await saveAs(name, content);
    if (!path) return;
    setSaved(path);
    done(true);
  });

  return (
    <Modal wide title={`Upomínka k faktuře ${invoice.number}`} onClose={onClose} actions={
      <>
        <button className="btn" onClick={onClose}>Zavřít</button>
        <button className="btn" disabled={!text.trim()} onClick={attempt(async () => {
          await addInvoiceReminder(invoice.id as number, text.trim(), withPdf, withQr);
          onSent?.();
          onClose();
        })}>Zapsat jako odeslanou</button>
        <button className="btn p" disabled={!text.trim()} onClick={attempt(async () => {
          await navigator.clipboard.writeText(text.trim());
          setCopied(true);
        })}>{copied ? 'Zkopírováno' : 'Zkopírovat text'}</button>
      </>
    }>
      <textarea className="area" rows={9} aria-label="Text upomínky" value={text} onChange={(e) => { setText(e.target.value); setCopied(false); }} />
      <div className="row">
        <button className="btn" onClick={save(invoiceFileName(invoice), () => currentInvoicePdf(invoice.id as number), setWithPdf)}>Uložit PDF faktury…</button>
        <button className="btn" disabled={!spayd} title={spayd ? '' : 'Faktura nemá číslo účtu nebo je hotově'} onClick={save(`QR_platba_${invoice.number}.png`, () => qrPng(spayd ?? ''), setWithQr)}>Uložit QR platbu…</button>
      </div>
      <p className="muted small">Text vlož do e-mailu nebo zprávy a přílohy přidej ze složky. Až upomínku pošleš, zapiš ji, ať je v historii faktury. Výchozí text se mění v telefonu: Nastavení → Moje údaje.</p>
      {saved && <Saved path={saved} onError={(e) => setProblem(message(e))} />}
      {problem && <div className="small red" role="alert">{problem}</div>}
    </Modal>
  );
}
