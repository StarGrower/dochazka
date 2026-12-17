// Příležitostné příjmy: stranou od živnosti, s vlastním zámkem. Výpočty a
// doklad: packages/core/sideIncome.ts.

import { useCallback, useEffect, useState } from 'react';

import { updateSettings, getSettings } from '../../../packages/core/db';
import { A4_REPORT } from '../../../packages/core/pdfPage';
import { deleteSideIncome, getSideIncomeYear, incomeKc, LIMIT_HINT, newSideIncome, PAYMENT_LABEL, receiptFileName, receiptHtml, saveSideIncome, type SideIncome, type SideIncomeDraft, type SideIncomePayment, type SideIncomeYear } from '../../../packages/core/sideIncome';
import type { AppSettings } from '../../../packages/core/types';
import { ask, Modal } from '../dialog';
import { NumberField, Select, type Option } from '../fields';
import { loadLock, saveLock, sideIncomeLockKey, watchIdle, type LockConfig } from '../lock';
import LockPanel from '../LockPanel';
import { Unlock } from '../LockScreen';
import PdfPreview from '../PdfPreview';
import type { Profile } from '../profiles';
import { Icon, message } from '../ui';

const czDate = (iso: string) => `${Number(iso.slice(8, 10))}. ${Number(iso.slice(5, 7))}. ${iso.slice(0, 4)}`;

export default function SideIncomes({ profile, onError }: { profile: Profile; onError(e: unknown): void }) {
  const key = sideIncomeLockKey(profile.id);
  const [lock, setLock] = useState<LockConfig | null | undefined>(undefined); // undefined = ještě se čte
  const [open, setOpen] = useState(false);
  const [renew, setRenew] = useState(false);
  const [year, setYear] = useState(() => new Date().getFullYear());
  const [data, setData] = useState<SideIncomeYear | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  // Rozepsaný záznam přežije i zamčení po nečinnosti.
  const [form, setForm] = useState<{ id: number | null; draft: SideIncomeDraft } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<SideIncome | null>(null);

  useEffect(() => {
    loadLock(key).then((l) => {
      setLock(l);
      setOpen(l === null);
    }).catch(onError);
  }, [key, onError]);
  const close = useCallback(() => setOpen(false), []);
  useEffect(() => (open && lock && lock.minutes > 0 ? watchIdle(lock.minutes, close) : undefined), [open, lock, close]);

  const load = useCallback(async () => {
    setData(await getSideIncomeYear(year));
    setSettings(await getSettings());
  }, [year]);
  useEffect(() => {
    if (open) load().catch(onError);
  }, [open, load, onError]);

  if (lock === undefined) return null;
  if (!open && lock) {
    return (
      <>
        <h1 className="cd">Příležitostné příjmy</h1>
        <section className="panel stack" style={{ gap: 14, maxWidth: 420 }}>
          <b className="row" style={{ gap: 8 }}><Icon name="zamek" size={20} />Sekce je zamčená</b>
          <Unlock config={lock} auto onDone={(how) => {
            setRenew(how === 'code');
            setOpen(true);
          }} />
        </section>
      </>
    );
  }
  if (!data || !settings) return null;

  const set = (patch: Partial<SideIncomeDraft>) => setForm((f) => f && { ...f, draft: { ...f.draft, ...patch } });
  const edit = (i: SideIncome | null) => {
    setProblem(null);
    setForm(i ? { id: i.id, draft: i } : { id: null, draft: newSideIncome() });
  };
  const save = async () => {
    if (!form) return;
    try {
      await saveSideIncome(form.id, form.draft);
      const y = Number(form.draft.date.slice(0, 4));
      setForm(null);
      if (y === year) await load();
      else setYear(y);
    } catch (e) {
      setProblem(message(e));
    }
  };
  const remove = async (i: SideIncome) => {
    if (!(await ask({ title: 'Smazat příjem?', text: `${czDate(i.date)} · ${[i.payer, i.work].filter(Boolean).join(' · ')} · ${incomeKc(i.amountKc)}`, yes: 'Smazat' }))) return;
    await deleteSideIncome(i.id).then(load).catch(onError);
  };
  const { limit } = data;

  return (
    <>
      <div className="row between">
        <h1 className="cd">Příležitostné příjmy</h1>
        <div className="row">
          <span className="f"><Select label="Rok" value={String(year)} options={[...new Set([year, ...data.years])].sort((a, b) => b - a).map((y): Option => [String(y), String(y)])} onChange={(v) => setYear(Number(v))} /></span>
          <button className="btn p" onClick={() => edit(null)}>+ Přidat příjem</button>
        </div>
      </div>
      <p className="muted">Stranou od živnosti: nejsou ve výkazech, fakturách, zakázkách ani na přehledu.</p>

      <section className="panel stack" style={{ gap: 12 }}>
        <div className="cd num" style={{ fontSize: 30, fontWeight: 700 }}>{limit.text}</div>
        {settings.sideIncomeLimitKc > 0 && <div className="bar"><i className={limit.level === 'over' ? 'warn' : ''} style={{ width: `${Math.min(100, limit.pct)}%` }} /></div>}
        {limit.warning && <div className={`notice ${limit.level === 'over' ? 'bad' : ''}`} role="status">{limit.warning}</div>}
        <div className="row">
          <span className="muted small">Roční hranice</span>
          <span className="f"><NumberField label="Roční hranice" value={settings.sideIncomeLimitKc} onChange={(v) => {
            if (v === null) return;
            setSettings({ ...settings, sideIncomeLimitKc: v });
            updateSettings({ sideIncomeLimitKc: v }).then(load).catch(onError);
          }} /> Kč</span>
          <span className="muted small">{LIMIT_HINT}</span>
        </div>
      </section>

      {data.items.length === 0 ? <p className="muted">V roce {year} tu zatím nic není.</p> : (
        <table className="table">
          <thead><tr><th>Datum</th><th>Pro koho</th><th>Práce</th><th>Platba</th><th style={{ textAlign: 'right' }}>Částka</th><th /></tr></thead>
          <tbody>
            {data.items.map((i) => (
              <tr key={i.id} onClick={() => edit(i)}>
                <td className="num">{czDate(i.date)}</td>
                <td>{i.payer}</td>
                <td>{i.work}{i.note && <div className="muted small">{i.note}</div>}</td>
                <td>{PAYMENT_LABEL[i.payment]}</td>
                <td className="cd num big" style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{incomeKc(i.amountKc)}</td>
                <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
                  <button className="link" onClick={() => edit(i)}>Upravit</button>{' '}
                  <button className="link" onClick={() => setReceipt(i)}>Doklad</button>{' '}
                  <button className="link" onClick={() => void remove(i)}>Smazat</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <LockPanel
        title="Zámek příležitostných příjmů"
        text="Zvlášť od zámku appky. Ptá se při každém otevření téhle sekce. Data na disku nešifruje."
        never="jen při odchodu ze sekce"
        lock={lock} renew={renew}
        onSave={async (config) => {
          await saveLock(config, key);
          setLock(config);
        }}
        onRenewed={() => setRenew(false)} onLockNow={close}
      />

      {form && (
        <Modal title={form.id === null ? 'Přidat příjem' : 'Upravit příjem'} onClose={() => setForm(null)} actions={
          <>
            <button className="btn" onClick={() => setForm(null)}>Zrušit</button>
            <button className="btn p" onClick={() => void save()}>Uložit</button>
          </>
        }>
          <div className="form">
            <label>Datum</label><span className="f"><input type="date" style={{ width: 150 }} aria-label="Datum" value={form.draft.date} onChange={(e) => set({ date: e.target.value })} /></span>
            <label>Pro koho</label><input className="input" aria-label="Pro koho" value={form.draft.payer} onChange={(e) => set({ payer: e.target.value })} />
            <label>Popis práce</label><input className="input" aria-label="Popis práce" value={form.draft.work} onChange={(e) => set({ work: e.target.value })} />
            <label>Částka</label><span className="f"><NumberField label="Částka" value={form.draft.amountKc} onChange={(amountKc) => set({ amountKc })} /> Kč</span>
            <label>Platba</label><span className="f"><Select label="Platba" value={form.draft.payment} options={Object.entries(PAYMENT_LABEL)} onChange={(v) => set({ payment: v as SideIncomePayment })} /></span>
            <label>Poznámka</label><input className="input" aria-label="Poznámka" value={form.draft.note} onChange={(e) => set({ note: e.target.value })} />
          </div>
          {problem && <div className="notice bad" role="alert">{problem}</div>}
        </Modal>
      )}
      {receipt && <PdfPreview title="Příjmový doklad" html={receiptHtml(receipt, settings)} page={A4_REPORT} fileName={`${receiptFileName(receipt)}.pdf`} onClose={() => setReceipt(null)} />}
    </>
  );
}
