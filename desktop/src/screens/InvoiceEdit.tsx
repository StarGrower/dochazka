// Faktura: koncept, vystavení, oprava (nová verze), zaplacení, zrušení,
// historie a upomínky. Pravidla a otázky stejné jako v telefonu
// (app/invoice/edit.tsx), výpočty a zápisy v jádru.

import { useCallback, useEffect, useRef, useState } from 'react';

import { getSettings, updateSettings } from '../../../packages/core/db';
import { todayIso, toIsoDate } from '../../../packages/core/format';
import { addDaysIso, czDate, daysBetweenIso, formatDecimal, hoursMismatch, invoiceTotal, missingExtras, purchasesSplit, switchPurchases, issueDateQuestion, issueDates, isValidInvoiceNumber, itemTotal } from '../../../packages/core/invoiceCalc';
import { invoiceFileName, versionLabel } from '../../../packages/core/invoiceFiles';
import { daysOverdue } from '../../../packages/core/invoiceFilter';
import { hasWorkLog, invoiceHtml, kcInvoice } from '../../../packages/core/invoiceReport';
import {
  cancelInvoice, clientParty, correctInvoice, correctionRemainder, deleteDraft, ensureFirstVersion, findDraftForOrder, getInvoice, getVersionInvoice, invoiceNumberTaken, issueInvoice,
  listInvoiceReminders, listInvoiceVersions, newInvoice, openDraft, prepareIssue, saveInvoice, setInvoicePaid, startCorrection, suggestInvoiceNumber,
} from '../../../packages/core/invoices';
import { getIssuer } from '../../../packages/core/issuer';
import { listClients, saveClient } from '../../../packages/core/orders';
import { A4_NO_MARGINS } from '../../../packages/core/pdfPage';
import { INVOICE_UNITS, type Client, type DayOrder, type Invoice, type InvoiceItem, type InvoicePayment, type InvoiceRemainder, type InvoiceReminder as Reminder, type InvoiceVersion, type RemainderMode } from '../../../packages/core/types';
import ClientForm from '../ClientForm';
import { ask, choose, Modal } from '../dialog';
import { NumberField, Select, type Option } from '../fields';
import { renderInvoice, storeMissingPdfs, versionPdf } from '../invoicePdf';
import PdfPreview, { DayOrderPick, Toggle } from '../PdfPreview';
import { invoiceFontsCss } from '../printing';
import { Icon, message } from '../ui';
import type { Unsaved } from './Day';
import InvoiceReminder from './InvoiceReminder';
import { InvoiceBadge } from './Invoices';

// Rozepsané číslo může být prázdné nebo nesmysl (null), do faktury jde až platné.
type Row = Omit<InvoiceItem, 'quantity' | 'unitPriceKc'> & { quantity: number | null; unitPriceKc: number | null };
const toItem = (r: Row): InvoiceItem => ({ ...r, quantity: r.quantity ?? 0, unitPriceKc: r.unitPriceKc ?? 0 });
const EMPTY: Row = { name: '', description: '', quantity: 1, unit: 'ks', unitPriceKc: 0 };
const DUE = [7, 14, 30];
const NEW_CLIENT = { name: '', address: '', ico: '', dic: '', note: '' };

interface Preview {
  doc: Invoice;
  version: InvoiceVersion | null;
  withNotes: boolean;
  dayOrder: DayOrder;
  fonts: string;
  storedWorkLog: boolean; // s jakou přílohou je verze uložená
}

interface Props {
  id?: number;
  orderId?: number;
  onBack(): void;
  onUnsaved(u: Unsaved | null): void;
  onError(e: unknown): void;
}

export default function InvoiceEdit({ id, orderId, onBack, onUnsaved, onError }: Props) {
  const [inv, setInv] = useState<Invoice | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [original, setOriginal] = useState<Invoice | null>(null); // opravuje se vystavená faktura
  const [changed, setChanged] = useState(false);
  const [clients, setClients] = useState<Client[]>([]);
  const [newClient, setNewClient] = useState<typeof NEW_CLIENT | null>(null);
  const [versions, setVersions] = useState<InvoiceVersion[]>([]);
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [canIssue, setCanIssue] = useState(true);
  const [taken, setTaken] = useState(false); // ručně zadané číslo už existuje
  const [preview, setPreview] = useState<Preview | null>(null);
  const [reminding, setReminding] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const show = useCallback(async (next: Invoice) => {
    setInv(next);
    setRows(next.items);
    setNewClient(null);
    setChanged(false);
    if (next.id === null) return;
    setVersions(await listInvoiceVersions(next.id));
    setReminders(await listInvoiceReminders(next.id));
  }, []);

  useEffect(() => {
    (async () => {
      setCanIssue((await getIssuer()).role === 'me');
      setClients(await listClients());
      const saved = id ?? (orderId !== undefined ? await findDraftForOrder(orderId) : null);
      let loaded = saved !== null && saved !== undefined ? await getInvoice(saved) : await newInvoice(orderId ?? null);
      if (!loaded) throw new Error('Faktura nenalezena.');
      if (loaded.id !== null) loaded = await openDraft(loaded);
      await ensureFirstVersion(loaded);
      await show(loaded);
    })().catch(onError);
  }, [id, orderId, show, onError]);

  const manual = inv?.status === 'draft' && inv.numberManual ? inv.number : null;
  const ownId = inv?.id ?? null;
  useEffect(() => {
    setTaken(false);
    if (manual === null || !isValidInvoiceNumber(manual)) return;
    let live = true;
    invoiceNumberTaken(manual, ownId).then((t) => live && setTaken(t)).catch(onError);
    return () => {
      live = false;
    };
  }, [manual, ownId, onError]);

  const correcting = original !== null;
  const draft = inv?.status === 'draft';
  const editable = draft || correcting;

  // Hlídač odchodu volá vždy poslední verzi ukládání.
  const saveRef = useRef(async () => true);
  useEffect(() => {
    onUnsaved(changed ? { save: () => saveRef.current() } : null);
    return () => onUnsaved(null);
  }, [changed, onUnsaved]);

  if (!inv) return null;

  const items = rows.map(toItem);
  const total = editable ? invoiceTotal(items) : inv.totalKc;
  const dueDate = addDaysIso(inv.issueDate, inv.dueDays);
  const fromOrder = inv.orderId !== null;
  const noAccount = inv.payment === 'transfer' && !inv.supplier.iban;
  const numberOk = isValidInvoiceNumber(inv.number);
  const mismatch = fromOrder ? hoursMismatch(items, inv.workLog, inv.carries, inv.workExtras) : null;
  // Nákupy a položky zakázky: rozepsání a co na faktuře chybí.
  const purchases = draft && fromOrder ? (inv.workExtras?.purchases ?? []) : [];
  const split = purchasesSplit(items, purchases);
  const missing = draft && fromOrder ? missingExtras(items, inv.workExtras) : [];
  const typedClient = newClient?.name.trim() ? { name: newClient.name.trim(), address: newClient.address.trim(), ico: newClient.ico.trim(), dic: newClient.dic.trim() } : null;
  const current = (): Invoice => ({ ...inv, items, dueDate, totalKc: total, client: typedClient ?? inv.client });
  const late = daysOverdue(inv, todayIso());

  const update = (patch: Partial<Invoice>) => {
    setInv({ ...inv, ...patch });
    setChanged(true);
    setNotice(null);
    setProblem(null);
  };
  const changeRows = (next: Row[]) => {
    setRows(next);
    setChanged(true);
    setNotice(null);
    setProblem(null);
  };
  const changeRow = (at: number, patch: Partial<Row>) => changeRows(rows.map((r, i) => (i === at ? { ...r, ...patch } : r)));

  const run = async <T,>(task: () => Promise<T>): Promise<T | null> => {
    setBusy(true);
    setProblem(null);
    setNotice(null);
    try {
      return await task();
    } catch (e) {
      setProblem(message(e));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const invalid = (forIssue: boolean): string | null => {
    if (!numberOk) return 'Číslo faktury (variabilní symbol) smí mít jen číslice, nejvýš 10.';
    if (taken) return `Faktura č. ${inv.number} už byla vystavená (i zrušená čísla se znovu nepoužívají). Zvol jiné.`;
    if (rows.some((r) => r.quantity === null || r.unitPriceKc === null)) return 'Množství a cena musí být číslo, např. 6,5.';
    if (!inv.issueDate) return 'Zadej datum vystavení.';
    if (!(inv.dueDays >= 0)) return 'Splatnost nesmí být před datem vystavení.';
    if (forIssue && !(typedClient ?? inv.client)?.name.trim()) return 'Vyber odběratele faktury.';
    if (forIssue && !items.some((i) => i.name.trim())) return 'Faktura nemá žádnou položku.';
    return null;
  };
  const check = (forIssue: boolean): boolean => {
    const p = invalid(forIssue);
    setProblem(p);
    return p === null;
  };

  // Nový odběratel se s fakturou uloží i do seznamu.
  const withClient = async (): Promise<Invoice> => {
    if (!typedClient) return current();
    const clientId = await saveClient({ ...typedClient, note: '' });
    setClients(await listClients());
    setNewClient(null);
    const next = { ...current(), clientId };
    setInv(next);
    return next;
  };

  const saveDraft = async (): Promise<boolean> => {
    if (!check(false)) return false;
    const done = await run(async () => {
      const doc = await withClient();
      const savedId = await saveInvoice(doc);
      await show({ ...doc, id: savedId });
      setNotice('Koncept je uložený. Číslo se přidělí až při vystavení.');
      return true;
    });
    return done === true;
  };

  // Datum vystavení není dnešek: aktualizovat / nechat; null = zpět.
  const askIssueDate = async (): Promise<ReturnType<typeof issueDates> | null> => {
    const question = issueDateQuestion(inv.issueDate, todayIso());
    if (!question) return issueDates(inv.issueDate, inv.dueDays);
    const answer = await choose({ title: 'Datum vystavení', text: question, options: [['dnes', 'Aktualizovat na dnešek'], ['nechat', 'Ponechat původní data']], no: 'Zpět' });
    return answer === null ? null : issueDates(answer === 'dnes' ? todayIso() : inv.issueDate, inv.dueDays);
  };

  // Fakturuje se míň hodin, než je odpracováno; undefined = zpět.
  const askRemainder = async (remainder: Omit<InvoiceRemainder, 'mode'> | null, doc: Invoice): Promise<RemainderMode | null | undefined> => {
    if (!remainder) return null;
    const billed = hoursMismatch(doc.items, doc.workLog, doc.carries, doc.workExtras)?.itemHours ?? 0;
    const answer = await choose({
      title: 'Co se zbytkem hodin?',
      text: `Odpracováno ${formatDecimal(remainder.hours + billed)} h, fakturuješ ${formatDecimal(billed)} h. Zbývá ${formatDecimal(remainder.hours)} h.`,
      options: [['carry', 'Nechat k fakturaci později'], ['writeoff', 'Odepsat (sleva)']], no: 'Zpět',
    });
    return answer === null ? undefined : (answer as RemainderMode);
  };

  const openPreview = async (doc: Invoice, version: InvoiceVersion | null) => {
    setPreview({ doc, version, withNotes: false, dayOrder: (await getSettings()).invoiceDayOrder, fonts: await invoiceFontsCss(), storedWorkLog: doc.withWorkLog });
  };

  const afterSave = async (done: Invoice, text: string) => {
    setOriginal(null);
    await show(done);
    setNotice(text);
    void storeMissingPdfs();
    await openPreview(done, (await listInvoiceVersions(done.id as number)).pop() ?? null);
  };

  const issue = async () => {
    if (!check(true)) return;
    setPreview(null);
    const dates = await askIssueDate();
    if (!dates) return;
    const prepared = await run(() => prepareIssue({ ...current(), ...dates }));
    if (!prepared) return;
    const { invoice: ready, remainder } = prepared;
    const mode = await askRemainder(remainder, ready);
    if (mode === undefined) return;
    const text = [
      'Potom půjde změnit jen přes „Opravit fakturu“ (uloží se nová verze).',
      fromOrder && 'Práce, jízdy, nákupy a položky ze zakázky se odečtou z „Nevyfakturováno“.',
      missing.length > 0 && `Na faktuře chybí: ${missing.map((m) => m.name).join(', ')}. Přesto se to označí jako vyfakturované.`,
      mode === 'carry' && remainder && `Zbytek ${formatDecimal(remainder.hours)} h zůstane k fakturaci později.`,
      mode === 'writeoff' && remainder && `Zbytek ${formatDecimal(remainder.hours)} h se odepíše (sleva).`,
      noAccount && 'Chybí číslo účtu, faktura bude bez QR Platby.',
    ].filter(Boolean).join('\n\n');
    if (!(await ask({ title: `Vystavit fakturu č. ${ready.number} na ${kcInvoice(invoiceTotal(ready.items))}?`, text, yes: 'Vystavit' }))) return;
    await run(async () => {
      const done = await issueInvoice({ ...(await withClient()), ...dates }, mode);
      await afterSave(done, `Faktura č. ${done.number} je vystavená.`);
    });
  };

  const correct = async () => {
    if (inv.status === 'paid' && !(await ask({ title: 'Faktura je označená jako zaplacená', text: 'Opravdu ji upravit?', yes: 'Upravit' }))) return;
    await run(async () => {
      const next = await startCorrection(inv);
      setOriginal(inv);
      await show(next);
    });
  };
  const saveCorrection = async (): Promise<boolean> => {
    if (!check(true)) return false;
    const dates = await askIssueDate();
    if (!dates) return false;
    const doc = { ...current(), ...dates };
    const left = await run(() => correctionRemainder(doc));
    if (!left) return false;
    const mode = await askRemainder(left.ask ? left.remainder : null, doc);
    if (mode === undefined) return false;
    const done = await run(async () => {
      const saved = await correctInvoice({ ...(await withClient()), ...dates }, mode);
      await afterSave(saved, `Oprava faktury č. ${saved.number} je uložená jako nová verze.`);
      return true;
    });
    return done === true;
  };
  saveRef.current = correcting ? saveCorrection : saveDraft;

  const discard = async () => {
    if (!original || (changed && !(await ask({ title: 'Zahodit změny?', text: 'Faktura zůstane, jak byla.', yes: 'Zahodit', no: 'Pokračovat v opravě' })))) return;
    setOriginal(null);
    await show(original);
  };

  const remove = async () => {
    if (draft) {
      if (!(await ask({ title: 'Smazat koncept?', yes: 'Smazat' }))) return;
      await run(async () => {
        await deleteDraft(inv);
        setChanged(false);
        onBack();
      });
      return;
    }
    const text = `Faktura zůstane v seznamu jako zrušená, její číslo se už nepoužije.${fromOrder ? '\n\nPráce ze zakázky bude zase nevyfakturovaná.' : ''}`;
    if (!(await ask({ title: `Zrušit fakturu č. ${inv.number}?`, text, yes: 'Zrušit fakturu', no: 'Nechat' }))) return;
    await run(async () => {
      await cancelInvoice(inv);
      await show((await getInvoice(inv.id as number)) ?? inv);
    });
  };

  const title = draft ? (inv.id === null ? 'Nová faktura' : 'Koncept faktury') : `${correcting ? 'Oprava faktury' : 'Faktura'} ${inv.number}`;
  const units = (u: string): Option[] => [...((INVOICE_UNITS as readonly string[]).includes(u) ? [] : [u]), ...INVOICE_UNITS].map((x) => [x, x]);
  const pdfHtml = (p: Preview, mode: 'print' | 'preview') => invoiceHtml(p.doc, { mode, fontsCss: p.fonts, withNotes: p.withNotes, dayOrder: p.dayOrder });

  return (
    <>
      <header className="row between">
        <div className="row">
          <button className="btn sq" aria-label="Zpět na faktury" onClick={onBack}><Icon name="vlevo" size={18} /></button>
          <div>
            <h1 className="cd" style={{ fontSize: 40 }}>{title}</h1>
            <div className="muted" style={{ fontSize: 14, marginTop: 4 }}>{fromOrder ? `Ze zakázky ${inv.orderName ?? ''}` : 'Bez zakázky'}</div>
          </div>
          {!draft && !correcting && <InvoiceBadge invoice={inv} today={todayIso()} />}
        </div>
        <div className="row">
          <button className="btn" disabled={busy} onClick={() => openPreview(current(), editable ? null : versions[versions.length - 1] ?? null).catch(onError)}>{editable ? 'Náhled' : 'PDF a tisk'}</button>
          {draft && <button className="btn" disabled={busy} onClick={() => void saveDraft()}>Uložit koncept</button>}
          {draft && <button className="btn p" disabled={busy || !canIssue} onClick={issue}>Vystavit fakturu</button>}
          {correcting && <button className="btn" disabled={busy} onClick={discard}>Zahodit změny</button>}
          {correcting && <button className="btn p" disabled={busy} onClick={() => void saveCorrection()}>Uložit opravu</button>}
          {!editable && (inv.status === 'issued' || inv.status === 'paid') && (
            <>
              {canIssue && <button className="btn" disabled={busy} onClick={correct}>Opravit fakturu</button>}
              {late > 0 && <button className="btn" onClick={() => setReminding(true)}>Poslat upomínku</button>}
              <button className={`btn ${inv.status === 'issued' ? 'p' : ''}`} disabled={busy} onClick={() => run(async () => { await setInvoicePaid(inv, inv.status !== 'paid'); await show((await getInvoice(inv.id as number)) ?? inv); })}>{inv.status === 'paid' ? 'Označit nezaplaceno' : 'Označit zaplaceno'}</button>
            </>
          )}
        </div>
      </header>
      {problem && <div className="notice bad" role="alert">{problem}</div>}
      {notice && <div className="notice good" role="status">{notice}</div>}
      {!canIssue && draft && <div className="notice">Faktury teď vystavuje telefon. Ulož koncept a pošli ho tam, nebo to změň v seznamu faktur.</div>}
      {inv.status === 'cancelled' && <div className="notice">Faktura je zrušená, její číslo se už nepoužije. V PDF má nápis ZRUŠENO.</div>}
      {correcting && <div className="notice">Uložením vznikne nová verze, původní zůstane v historii. Tvoje údaje a číslo účtu se berou ze současného nastavení.</div>}
      {inv.remainder && <div className="notice">Zbytek {formatDecimal(inv.remainder.hours)} h: {inv.remainder.mode === 'carry' ? 'ponechán k fakturaci později' : 'odepsán (sleva)'}.</div>}

      <section className="columns">
        <div className="stack" style={{ flex: 1, minWidth: 0, gap: 20 }}>
          <div className="panel">
            <h2 className="cd">Co se fakturuje</h2>
            <table className="lines items">
              <thead><tr className="muted small"><td>Položka a popis</td><td>Množství</td><td>Jednotka</td><td>Kč/jedn.</td><td className="r">Celkem</td>{editable && <td />}</tr></thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i}>
                    {editable ? (
                      <>
                        <td>
                          <input className="input" aria-label="Název položky" placeholder="Název položky" value={r.name} onChange={(e) => changeRow(i, { name: e.target.value })} />
                          <input className="input sub" aria-label="Popis položky" placeholder="Popis (nepovinné)" value={r.description} onChange={(e) => changeRow(i, { description: e.target.value })} />
                        </td>
                        <td className="f"><NumberField signed label="Množství" value={r.quantity} onChange={(quantity) => changeRow(i, { quantity })} /></td>
                        <td><span className="f"><Select label="Jednotka" value={r.unit} options={units(r.unit)} onChange={(unit) => changeRow(i, { unit })} /></span></td>
                        <td><span className="f"><NumberField signed className="num price" label="Cena za jednotku v Kč" value={r.unitPriceKc} onChange={(unitPriceKc) => changeRow(i, { unitPriceKc })} /></span></td>
                      </>
                    ) : (
                      <><td>{r.name || '—'}{r.description && <div className="muted small">{r.description}</div>}</td><td>{formatDecimal(r.quantity ?? 0)}</td><td>{r.unit}</td><td>{kcInvoice(r.unitPriceKc ?? 0)}</td></>
                    )}
                    <td className="r"><b>{kcInvoice(itemTotal(toItem(r)))}</b></td>
                    {editable && <td className="r"><button className="link red" aria-label="Smazat položku" onClick={() => changeRows(rows.filter((_, x) => x !== i))}>Smazat</button></td>}
                  </tr>
                ))}
                {rows.length === 0 && <tr><td className="muted" colSpan={6}>Zatím žádná položka.</td></tr>}
              </tbody>
            </table>
            {editable && <button className="link" onClick={() => changeRows([...rows, { ...EMPTY }])}>+ Přidat položku</button>}
            {purchases.length > 0 && (split !== null
              ? <div style={{ marginTop: 10 }}><Toggle label="Rozepsat nákupy" hint={split ? 'Každý nákup je samostatná položka' : 'Nákupy jsou jedna položka „Materiál a nákupy“'} value={split} onChange={(on) => {
                const next = switchPurchases(items, purchases, on);
                if (next) changeRows(next);
                updateSettings({ invoicePurchasesSplit: on }).catch(onError);
              }} /></div>
              : missing.length === 0 && <p className="muted small">Nákupy máš v položkách upravené, přepnout na rozepsané už nejde.</p>)}
            {missing.length > 0 && <p className="small yellow">V zakázce je navíc: {missing.map((m) => `${m.name} (${kcInvoice(itemTotal(m))})`).join(', ')}. Vystavením se to označí jako vyfakturované. <button className="link" style={{ padding: 0 }} onClick={() => changeRows([...rows, ...missing])}>Doplnit do položek</button></p>}
            {mismatch && <p className="small yellow">Ve zakázce je odpracováno {formatDecimal(mismatch.workHours)} h, na faktuře {formatDecimal(mismatch.itemHours)} h. Výpis prací ukazuje skutečné hodiny.</p>}
            <div className="row between" style={{ marginTop: 14 }}><b>Celkem</b><span className="cd yellow" style={{ fontWeight: 800, fontSize: 38 }}>{kcInvoice(total)}</span></div>
          </div>

          {(versions.length > 0 || reminders.length > 0) && !correcting && (
            <div className="panel">
              <h2 className="cd">Historie</h2>
              <table className="lines"><tbody>
                {reminders.map((r) => (
                  <tr key={`u${r.id}`}><td>Upomínka odeslána {czDate(toIsoDate(new Date(r.sentAt)))}<details><summary className="muted small">Text</summary><p className="small" style={{ whiteSpace: 'pre-line' }}>{r.text}</p></details></td><td /><td /></tr>
                ))}
                {[...versions].reverse().map((v, i) => (
                  <tr key={v.id}>
                    <td>{versionLabel(v)}{versions.length > 1 && <span className="muted small"> · {i === 0 ? 'platná' : 'nahrazená'}</span>}</td>
                    <td className="r"><b>{kcInvoice(v.totalKc)}</b></td>
                    <td className="r"><button className="link" onClick={() => getVersionInvoice(v.id).then((doc) => doc && openPreview(doc, v)).catch(onError)}>PDF</button></td>
                  </tr>
                ))}
              </tbody></table>
            </div>
          )}
        </div>

        <div className="stack" style={{ flex: '0 0 420px', minWidth: 0, gap: 20 }}>
          <div className="panel stack">
            <h2 className="cd">Odběratel</h2>
            {editable && (
              <span className="f"><Select label="Odběratel" value={newClient ? 'novy' : String(inv.clientId ?? '')} options={[['', 'Vyber odběratele'], ...clients.map((c): Option => [String(c.id), c.name]), ['novy', '+ Nový odběratel…']]} onChange={(v) => {
                if (v === 'novy') return setNewClient(NEW_CLIENT);
                setNewClient(null);
                const c = clients.find((x) => String(x.id) === v);
                update({ clientId: c?.id ?? null, client: c ? clientParty(c) : null });
              }} /></span>
            )}
            {!newClient && inv.client && <div className="soft">{!editable && <b>{inv.client.name}<br /></b>}{[inv.client.address, inv.client.ico && `IČO ${inv.client.ico}`, inv.client.dic && `DIČ ${inv.client.dic}`].filter(Boolean).join(' · ')}</div>}
            {newClient?.name && <div className="soft">{[newClient.name, newClient.ico && `IČO ${newClient.ico}`].filter(Boolean).join(' · ')}</div>}
          </div>
          <div className="panel stack">
            <h2 className="cd">Údaje faktury</h2>
            <div className="form">
              <label>Číslo / VS</label>
              <span className="f">
                <input style={{ width: 130 }} inputMode="numeric" maxLength={10} aria-label="Číslo faktury" disabled={!draft} value={inv.number} onChange={(e) => update({ number: e.target.value.trim(), numberManual: true })} />
                {draft && inv.numberManual && <button className="link" onClick={() => suggestInvoiceNumber(inv.issueDate).then((number) => update({ number, numberManual: false })).catch(onError)}>Vrátit z řady</button>}
              </span>
              {draft && <><span /><span className={`small ${!numberOk || taken ? 'red' : 'muted'}`}>{!numberOk ? 'Jen číslice, nejvýš 10.' : taken ? 'Faktura s tímto číslem už existuje.' : inv.numberManual ? 'Vlastní číslo.' : 'Přidělí se při vystavení, další volné z řady.'}</span></>}
              <label>Vystaveno</label>
              <span className="f"><input type="date" style={{ width: 150 }} aria-label="Datum vystavení" disabled={!editable} value={inv.issueDate} onChange={(e) => e.target.value && update({ issueDate: e.target.value })} /></span>
              <label>Splatnost</label>
              <span className="f row" style={{ gap: 8 }}>
                <input type="date" style={{ width: 150 }} aria-label="Datum splatnosti" disabled={!editable} min={inv.issueDate} value={dueDate} onChange={(e) => e.target.value && update({ dueDays: daysBetweenIso(inv.issueDate, e.target.value) })} />
                <span>{inv.dueDays} dní</span>
              </span>
              {editable && <><span /><span className="row" style={{ gap: 8 }}>{DUE.map((n) => <button key={n} className={`chip ${inv.dueDays === n ? 'on' : ''}`} onClick={() => update({ dueDays: n })}>{n} dní</button>)}</span></>}
              <label>Úhrada</label>
              <span className="f"><Select label="Forma úhrady" disabled={!editable} value={inv.payment} options={[['transfer', 'Převodem'], ['cash', 'Hotově']]} onChange={(v) => update({ payment: v as InvoicePayment })} /></span>
            </div>
            <p className={`small ${noAccount ? 'red' : 'muted'}`}>{noAccount ? 'Chybí číslo účtu, faktura nebude mít QR Platbu. Doplň ho v telefonu: Nastavení → Moje údaje, a načti znovu.' : inv.payment === 'transfer' ? 'Na faktuře bude číslo účtu a QR Platba.' : 'Bez čísla účtu a QR kódu.'}</p>
            {fromOrder && <Toggle label="Přiložit výpis prací" hint={hasWorkLog(inv) ? 'Další strana s rozpisem po dnech' : 'Zakázka nemá nevyfakturovanou práci'} value={inv.withWorkLog && hasWorkLog(inv)} disabled={!editable || !hasWorkLog(inv)} onChange={(withWorkLog) => update({ withWorkLog })} />}
          </div>
          {!correcting && inv.id !== null && inv.status !== 'cancelled' && <button className="link red" style={{ alignSelf: 'flex-start' }} disabled={busy} onClick={remove}>{draft ? 'Smazat koncept' : 'Zrušit fakturu'}</button>}
        </div>
      </section>

      {newClient && (
        <NewClient value={newClient} onChange={(patch) => { setNewClient({ ...newClient, ...patch }); setChanged(true); }} onCancel={() => setNewClient(null)} />
      )}
      {preview && (
        <PdfPreview
          title={preview.doc.status === 'draft' ? 'Koncept faktury' : `Faktura ${preview.doc.number}${preview.version && versions.length > 1 ? ` · verze ${preview.version.version}` : ''}`}
          html={pdfHtml(preview, 'print')} screenHtml={pdfHtml(preview, 'preview')} page={A4_NO_MARGINS} fileName={invoiceFileName(preview.doc)}
          pdf={() => (preview.version && !preview.withNotes && preview.doc.withWorkLog === preview.storedWorkLog ? versionPdf(preview.version.id, preview.dayOrder) : renderInvoice(preview.doc, preview.withNotes, preview.dayOrder))}
          onClose={() => setPreview(null)}
          actions={preview.doc.status === 'draft' && canIssue ? <button className="btn p" onClick={issue}>Vystavit fakturu</button> : undefined}
        >
          {hasWorkLog(preview.doc) && (
            <>
              <Toggle label="Přiložit výpis prací" value={preview.doc.withWorkLog} onChange={(withWorkLog) => { setPreview({ ...preview, doc: { ...preview.doc, withWorkLog } }); if (editable) update({ withWorkLog }); }} />
              {preview.doc.withWorkLog && (preview.doc.workNotes?.length ?? 0) > 0 && <Toggle label="Zahrnout poznámky ke dnům" hint="Běžně vypnuté, faktura jde ven" value={preview.withNotes} onChange={(withNotes) => setPreview({ ...preview, withNotes })} />}
              {preview.doc.withWorkLog && <DayOrderPick value={preview.dayOrder} onChange={(dayOrder) => { setPreview({ ...preview, dayOrder }); updateSettings({ invoiceDayOrder: dayOrder }).catch(onError); }} />}
            </>
          )}
        </PdfPreview>
      )}
      {reminding && <InvoiceReminder invoice={inv} onClose={() => setReminding(false)} onSent={() => listInvoiceReminders(inv.id as number).then(setReminders).catch(onError)} onError={onError} />}
    </>
  );
}

// Údaje zůstanou rozepsané u faktury, do seznamu odběratelů jdou s jejím uložením.
function NewClient({ value, onChange, onCancel }: { value: typeof NEW_CLIENT; onChange(patch: Partial<typeof NEW_CLIENT>): void; onCancel(): void }) {
  const [open, setOpen] = useState(true);
  if (!open) return null;
  return (
    <Modal wide title="Nový odběratel" onClose={onCancel} actions={
      <>
        <button className="btn" onClick={onCancel}>Zrušit</button>
        <button className="btn p" disabled={!value.name.trim()} onClick={() => setOpen(false)}>Použít na faktuře</button>
      </>
    }>
      <ClientForm value={value} onChange={onChange} />
      <p className="muted small">S uložením faktury se přidá i do seznamu odběratelů.</p>
    </Modal>
  );
}
