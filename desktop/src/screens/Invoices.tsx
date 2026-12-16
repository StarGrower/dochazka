// Faktury: seznam s filtry a výběrem, hromadné uložení PDF, upozornění na
// faktury po splatnosti a kdo faktury vystavuje.

import { useCallback, useEffect, useState } from 'react';

import { formatKc, todayIso } from '../../../packages/core/format';
import { czDate } from '../../../packages/core/invoiceCalc';
import { clientsOf, daysOverdue, invoicesLabel, matchesFilter, monthLabel, monthsOf, overdueLabel, type InvoiceFilter } from '../../../packages/core/invoiceFilter';
import { kcInvoice } from '../../../packages/core/invoiceReport';
import { listInvoices, setInvoicePaid, suggestInvoiceNumber } from '../../../packages/core/invoices';
import { getIssuer, takeOverIssuing, type IssuerRole } from '../../../packages/core/issuer';
import type { Invoice } from '../../../packages/core/types';
import { ask } from '../dialog';
import { Select, type Option } from '../fields';
import { invoicePdfs, storeMissingPdfs, zipOf } from '../invoicePdf';
import { pickFolder, writeFile } from '../platform';
import { Saved } from '../PdfPreview';
import { saveAs } from '../printing';
import { message, Stat } from '../ui';
import type { Unsaved } from './Day';
import Clients from './Clients';
import InvoiceEdit from './InvoiceEdit';
import InvoiceReminder from './InvoiceReminder';

const FILTERS: [InvoiceFilter, string][] = [['all', 'Vše'], ['draft', 'Koncepty'], ['issued', 'Vystavené'], ['overdue', 'Po splatnosti'], ['paid', 'Zaplacené'], ['cancelled', 'Zrušené']];

// id = uložená faktura, orderId = nová ze zakázky, nic = nová bez zakázky
export type InvoiceView = { kind: 'list' | 'clients' } | { kind: 'edit'; id?: number; orderId?: number };

export function InvoiceBadge({ invoice, today }: { invoice: Invoice; today: string }) {
  const late = daysOverdue(invoice, today);
  if (late > 0) return <span className="badge late">Po splatnosti · {overdueLabel(late).replace(' po splatnosti', '')}</span>;
  if (invoice.status === 'draft') return <span className="badge draft">Koncept</span>;
  if (invoice.status === 'cancelled') return <span className="badge draft">Zrušená</span>;
  if (invoice.status === 'paid') return <span className="badge paid">Zaplacená{invoice.paidAt ? ` ${new Date(invoice.paidAt).getDate()}. ${new Date(invoice.paidAt).getMonth() + 1}.` : ''}</span>;
  return <span className="badge">Vystavená</span>;
}

interface Props {
  view: InvoiceView;
  onView(v: InvoiceView): void;
  onUnsaved(u: Unsaved | null): void;
  onSend(): void;
  onError(e: unknown): void;
}

export default function Invoices({ view, onView, onUnsaved, onSend, onError }: Props) {
  const [items, setItems] = useState<Invoice[] | null>(null);
  const [issuer, setIssuer] = useState<IssuerRole>('me');
  const [filter, setFilter] = useState<InvoiceFilter>('all');
  const [month, setMonth] = useState<string | null>(null);
  const [client, setClient] = useState<string | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set()); // zůstává i po změně filtru
  const [asZip, setAsZip] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [reminding, setReminding] = useState<Invoice | null>(null);

  const load = useCallback(async () => {
    setItems(await listInvoices());
    setIssuer((await getIssuer()).role);
  }, []);
  useEffect(() => {
    if (view.kind === 'list') load().then(storeMissingPdfs).catch(onError);
  }, [view, load, onError]);

  if (view.kind === 'clients') return <Clients onBack={() => onView({ kind: 'list' })} onError={onError} />;
  if (view.kind === 'edit') return <InvoiceEdit key={`${view.id}-${view.orderId}`} id={view.id} orderId={view.orderId} onBack={() => onView({ kind: 'list' })} onUnsaved={onUnsaved} onError={onError} />;
  if (!items) return null;

  const today = todayIso();
  const visible = items.filter((i) => matchesFilter(i, { status: filter, month, client }, today));
  const late = items.filter((i) => daysOverdue(i, today) > 0);
  const unpaid = items.filter((i) => i.status === 'issued');
  const chosen = items.filter((i) => selected.has(i.id as number));
  const sum = (list: Invoice[]) => list.reduce((s, i) => s + i.totalKc, 0);
  const allOn = visible.length > 0 && visible.every((i) => selected.has(i.id as number));
  const toggle = (ids: number[], on: boolean) =>
    setSelected((old) => {
      const next = new Set(old);
      for (const id of ids) if (on) next.add(id); else next.delete(id);
      return next;
    });

  const saveChosen = async () => {
    setSaved(null);
    setProblem(null);
    try {
      const folder = asZip ? null : await pickFolder();
      if (!asZip && !folder) return;
      const { files, failed } = await invoicePdfs(chosen, (n) => setProgress(`Připravuji ${n} z ${chosen.length}…`));
      if (files.length > 0 && folder) {
        const sep = folder.includes('\\') ? '\\' : '/';
        const paths: string[] = [];
        for (const f of files) paths.push(await writeFile(`${folder}${folder.endsWith(sep) ? '' : sep}${f.name}`, f.bytes));
        setSaved(paths[0]);
      } else if (files.length > 0) {
        setSaved(await saveAs(`Faktury_${today}.zip`, () => zipOf(files)));
      }
      if (failed.length > 0) setProblem(`Nepovedlo se:\n${failed.join('\n')}`);
    } catch (e) {
      setProblem(message(e));
    } finally {
      setProgress(null);
    }
  };

  const takeOver = async () => {
    const next = await suggestInvoiceNumber(today);
    const yes = await ask({
      title: 'Vystavovat faktury tady?',
      text: `Použij jen když telefon nefunguje nebo předání ještě nenačetl. Další faktura by měla číslo ${next}. Jestli telefon vystavil novější, kterou počítač nezná, měly by dvě faktury stejné číslo.\n\nBěžně roli předává telefon: Nastavení → Přenos do počítače → Předat počítači.`,
      yes: 'Převzít vystavování',
    });
    if (yes) await takeOverIssuing();
    await load();
  };

  return (
    <>
      <header className="row between">
        <h1 className="cd">Faktury</h1>
        <div className="row"><button className="btn" onClick={() => onView({ kind: 'clients' })}>ARES · Odběratelé</button><button className="btn p" onClick={() => onView({ kind: 'edit' })}>+ Nová faktura</button></div>
      </header>
      {issuer !== 'me' && (
        <div className="notice row between">
          <span style={{ flex: '1 1 400px' }}>{issuer === 'offered' ? 'Vystavování je předané telefonu, ale ještě to nepotvrdil.' : 'Faktury teď vystavuje telefon. Tady jde psát koncepty a poslat je zpátky.'}</span>
          <button className="btn" onClick={() => takeOver().catch(onError)}>Vystavovat tady</button>
        </div>
      )}
      <section className="cards three">
        <Stat value={formatKc(sum(unpaid))} label="nezaplaceno" tone="yellow" />
        <Stat value={formatKc(sum(late))} label="po splatnosti" alert={late.length > 0} />
        <Stat value={String(items.filter((i) => i.status === 'draft').length)} label="koncepty" />
      </section>
      <div className="row" style={{ gap: 8 }}>
        {FILTERS.map(([k, text]) => <button key={k} className={`chip ${filter === k ? 'on' : ''}`} aria-pressed={filter === k} onClick={() => setFilter(k)}>{text}{k === 'overdue' && late.length > 0 ? ` (${late.length})` : ''}</button>)}
        <label className="f" style={{ marginLeft: 8 }}>Měsíc <Select label="Měsíc" value={month ?? ''} options={[['', 'Všechny'], ...monthsOf(items).map((m): Option => [m, monthLabel(m)])]} onChange={(v) => setMonth(v || null)} /></label>
        <label className="f">Odběratel <Select label="Odběratel" value={client ?? ''} options={[['', 'Všichni'], ...clientsOf(items).map((c): Option => [c, c])]} onChange={(v) => setClient(v || null)} /></label>
      </div>
      {chosen.length > 0 && (
        <div className="picked">
          <b>Vybráno {invoicesLabel(chosen.length)} · {kcInvoice(sum(chosen))}</b>
          <div className="row" style={{ gap: 8 }}>
            <label className="row" style={{ gap: 8, fontWeight: 600, fontSize: 14 }}><input type="checkbox" checked={asZip} onChange={(e) => setAsZip(e.target.checked)} />Jako jeden ZIP</label>
            <button className="btn" disabled={progress !== null} onClick={saveChosen}>{progress ?? (asZip ? 'Uložit ZIP…' : 'Uložit PDF do složky…')}</button>
            <button className="btn" onClick={() => setSelected(new Set())}>Zrušit výběr</button>
          </div>
        </div>
      )}
      {saved && <Saved path={saved} onError={onError} />}
      {problem && <div className="notice bad" role="alert" style={{ whiteSpace: 'pre-line' }}>{problem}</div>}
      {visible.length === 0 ? <div className="muted">{items.length === 0 ? 'Zatím žádná faktura.' : 'V tomhle výběru nic není.'}</div> : (
        <table className="table">
          <thead><tr><th style={{ width: 40 }}><input type="checkbox" className="check" aria-label="Vybrat vše" checked={allOn} onChange={() => toggle(visible.map((i) => i.id as number), !allOn)} /></th><th>Číslo</th><th>Odběratel</th><th>Vystaveno</th><th>Splatnost</th><th className="r">Částka</th><th>Stav</th></tr></thead>
          <tbody>
            {visible.map((i) => {
              const id = i.id as number;
              const draft = i.status === 'draft';
              return (
                <tr key={id} className={selected.has(id) ? 'sel' : ''} onClick={() => onView({ kind: 'edit', id })}>
                  <td onClick={(e) => e.stopPropagation()}><input type="checkbox" className="check" aria-label={`Vybrat ${draft ? 'koncept' : `fakturu ${i.number}`}`} checked={selected.has(id)} onChange={(e) => toggle([id], e.target.checked)} /></td>
                  <td><button className="cellbtn">{draft ? 'Koncept' : i.number}</button></td>
                  <td>{i.client?.name ?? <span className="muted">bez odběratele</span>}{i.orderName && <div className="muted small">{i.orderName}</div>}</td>
                  <td className="soft">{draft ? '' : czDate(i.issueDate)}</td>
                  <td className="soft">{draft ? '' : czDate(i.dueDate)}</td>
                  <td className="r cd big">{kcInvoice(i.totalKc)}</td>
                  <td><InvoiceBadge invoice={i} today={today} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {late.map((i) => (
        <div key={i.id} className="notice bad row between">
          <span style={{ flex: '1 1 300px' }}>Faktura <b>{i.number}</b> je {overdueLabel(daysOverdue(i, today))}.</span>
          <div className="row"><button className="btn" onClick={() => setReminding(i)}>Poslat upomínku</button><button className="btn" onClick={() => setInvoicePaid(i, true).then(load).catch(onError)}>Označit jako zaplacenou</button></div>
        </div>
      ))}
      {issuer === 'me' && <div className="muted small">Faktury vystavuje tento počítač. <button className="link" onClick={onSend}>Předat telefonu</button></div>}
      {reminding && <InvoiceReminder invoice={reminding} onClose={() => setReminding(null)} onError={onError} />}
    </>
  );
}
