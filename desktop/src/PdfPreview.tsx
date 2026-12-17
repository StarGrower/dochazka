// Náhled před uložením nebo tiskem: vlevo papír, vpravo volby.

import { useState, type ReactNode } from 'react';

import type { PdfPage } from '../../packages/core/pdfPage';
import type { DayOrder } from '../../packages/core/types';
import { Modal } from './dialog';
import { showFile } from './platform';
import { paperHtml, pdfBytes, saveAs } from './printing';
import { message } from './ui';

interface Props {
  title: string;
  html: string; // pro tisk a PDF
  screenHtml?: string; // když se náhled na displeji liší
  page: PdfPage;
  fileName: string;
  pdf?: () => Promise<Uint8Array>; // už uložené PDF (vystavená faktura)
  save?: () => Promise<string | null>; // jiné uložení než jeden soubor (složka, ZIP)
  children?: ReactNode; // volby
  actions?: ReactNode;
  onClose(): void;
}

// Tiskne se stejné HTML jako do PDF, ale přes systémové okno s tiskárnou.
async function printPaper(html: string, page: PdfPage): Promise<void> {
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;left:-10000px;width:900px;height:1200px';
  frame.srcdoc = paperHtml(html, page);
  await new Promise((done) => {
    frame.onload = done;
    document.body.append(frame);
  });
  await frame.contentDocument?.fonts.ready;
  const w = frame.contentWindow;
  if (!w) return;
  w.addEventListener('afterprint', () => setTimeout(() => frame.remove(), 1000));
  w.focus();
  w.print();
}

export default function PdfPreview({ title, html, screenHtml = html, page, fileName, pdf, save: saveOther, children, actions, onClose }: Props) {
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    await task().catch((e) => setError(message(e)));
    setBusy(false);
  };
  const save = async () => {
    const path = saveOther ? await saveOther() : await saveAs(fileName, pdf ?? (() => pdfBytes(html, page)));
    if (path) setSaved(path);
  };

  return (
    <Modal paper title={title} onClose={onClose} actions={
      <>
        <button className="btn" onClick={onClose}>Zavřít</button>
        <button className="btn" disabled={busy} onClick={() => run(() => printPaper(html, page))}>Vytisknout…</button>
        <button className={`btn ${actions ? '' : 'p'}`} disabled={busy} onClick={() => run(save)}>{busy ? 'Pracuji…' : 'Uložit PDF…'}</button>
        {actions}
      </>
    }>
      <div className="preview">
        <iframe title={title} sandbox="allow-same-origin" srcDoc={screenHtml} />
        <div className="stack" style={{ gap: 14 }}>
          {children}
          {error && <div className="notice bad" role="alert">{error}</div>}
          {saved && <Saved path={saved} onError={(e) => setError(message(e))} />}
        </div>
      </div>
    </Modal>
  );
}

export const Saved = ({ path, onError }: { path: string; onError(e: unknown): void }) => (
  <div className="notice good" role="status">
    <b>Uloženo</b>
    <div className="small soft" style={{ overflowWrap: 'anywhere' }}>{path}</div>
    <button className="link" onClick={() => showFile(path).catch(onError)}>Ukázat ve složce</button>
  </div>
);

export const Toggle = ({ label, hint, value, disabled, onChange }: { label: string; hint?: string; value: boolean; disabled?: boolean; onChange(v: boolean): void }) => (
  <label className="row" style={{ gap: 12, flexWrap: 'nowrap', opacity: disabled ? 0.5 : 1 }}>
    <input type="checkbox" className="check" checked={value} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    <span>{label}{hint && <span className="muted small"><br />{hint}</span>}</span>
  </label>
);

export const DayOrderPick = ({ value, onChange }: { value: DayOrder; onChange(v: DayOrder): void }) => (
  <div className="row" style={{ gap: 8 }} role="group" aria-label="Pořadí dnů">
    <button className={`chip ${value === 'asc' ? 'on' : ''}`} onClick={() => onChange('asc')}>Od nejstaršího</button>
    <button className={`chip ${value === 'desc' ? 'on' : ''}`} onClick={() => onChange('desc')}>Od nejnovějšího</button>
  </div>
);
