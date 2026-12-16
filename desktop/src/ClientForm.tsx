// Údaje odběratele s doplněním z ARES (registr firem). Na internet se sahá
// jen po kliknutí na „Doplnit“ nebo „Najít“ a posílá se jen IČO / název.

import { useRef, useState } from 'react';

import { ARES_MIN_CHARS, aresByIco, aresChanges, AresError, aresSearch, type AresSearch, type AresSubject } from '../../packages/core/ares';
import type { InvoiceParty } from '../../packages/core/types';
import { ask } from './dialog';

export default function ClientForm({ value, onChange }: { value: InvoiceParty; onChange(patch: Partial<InvoiceParty>): void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [found, setFound] = useState<AresSearch | null>(null);
  const latest = useRef(value);
  latest.current = value;

  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    setProblem(null);
    try {
      await task();
    } catch (e) {
      setProblem(e instanceof AresError ? e.message : 'ARES se nepodařilo načíst. Údaje jde vyplnit ručně.');
    }
    setBusy(false);
  };
  // Název z hledání je jen rozepsaný, přepíše se bez ptaní.
  const apply = async (subject: AresSubject, nameTyped: boolean) => {
    const { patch, overwritten } = aresChanges(nameTyped ? { ...latest.current, name: '' } : latest.current, subject);
    setFound(null);
    if (Object.keys(patch).length === 0) return setProblem('V ARES je totéž, co máš vyplněné.');
    if (overwritten.length > 0 && !(await ask({ title: 'Přepsat vyplněné údaje?', text: overwritten.join('\n\n'), yes: 'Přepsat', no: 'Nechat moje' }))) return;
    onChange(patch);
  };

  return (
    <div className="form">
      <label>Název nebo jméno</label>
      <div className="row" style={{ gap: 8 }}>
        <input className="input" style={{ flex: 1 }} aria-label="Název nebo jméno" value={value.name} onChange={(e) => onChange({ name: e.target.value })} />
        <button className="btn" disabled={busy || value.name.trim().length < ARES_MIN_CHARS} onClick={() => run(async () => setFound(await aresSearch(value.name, '')))}>Najít v ARES</button>
      </div>
      {found && (
        <ul className="pick">
          {found.items.map((s) => (
            <li key={s.ico}><button onClick={() => void apply(s, true)}><b>{s.name}</b><span className="muted small">{[s.ico, s.address].filter(Boolean).join(' · ')}</span></button></li>
          ))}
          {found.items.length === 0 && <li className="muted">Nic se nenašlo.</li>}
        </ul>
      )}
      <label>IČO</label>
      <div className="row" style={{ gap: 8 }}>
        <input className="input" style={{ width: 180, minWidth: 0 }} inputMode="numeric" aria-label="IČO" value={value.ico} onChange={(e) => onChange({ ico: e.target.value })} />
        <button className="btn" disabled={busy || !value.ico.trim()} onClick={() => run(async () => apply(await aresByIco(latest.current.ico), false))}>Doplnit z ARES</button>
        {busy && <span className="muted small">Hledám…</span>}
      </div>
      <label>DIČ</label>
      <input className="input" style={{ width: 180, minWidth: 0 }} aria-label="DIČ" value={value.dic} onChange={(e) => onChange({ dic: e.target.value })} />
      <label>Adresa</label>
      <textarea className="area" rows={2} aria-label="Adresa" value={value.address} onChange={(e) => onChange({ address: e.target.value })} />
      {problem && <><span /><span className="small red">{problem}</span></>}
    </div>
  );
}
