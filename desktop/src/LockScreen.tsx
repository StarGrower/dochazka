// Zamčená appka a ověření člověka (heslo, záchranný kód, Windows Hello).

import { useEffect, useRef, useState } from 'react';

import { checkSecret, type LockConfig, type UnlockedBy } from './lock';
import { helloVerify } from './platform';
import { Icon, Logo, message } from './ui';

const FREE_TRIES = 5;
const WAIT_SECONDS = 30;
// Platí pro celou appku, ne pro jedno okno s dotazem.
let wrong = 0;
let waitUntil = 0;

export function Unlock({ config, auto = false, label = 'Odemknout', onDone }: { config: LockConfig; auto?: boolean; label?: string; onDone(how: UnlockedBy): void }) {
  const [text, setText] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [left, setLeft] = useState(0); // kolik sekund čekat po špatných pokusech
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const tick = () => setLeft(Math.max(0, Math.ceil((waitUntil - Date.now()) / 1000)));
    tick();
    const timer = setInterval(tick, 500);
    return () => clearInterval(timer);
  }, []);

  const withHello = async () => {
    setBusy(true);
    setProblem(null);
    try {
      if (await helloVerify()) return onDone('hello');
    } catch (e) {
      setProblem(message(e));
    }
    setBusy(false);
    input.current?.focus();
  };
  const asked = useRef(false);
  useEffect(() => {
    if (!auto || !config.hello || asked.current) return;
    asked.current = true;
    void withHello();
  });

  const withPassword = async () => {
    setBusy(true);
    setProblem(null);
    const how = await checkSecret(config, text).catch((e) => (setProblem(message(e)), null));
    if (how) {
      wrong = 0;
      return onDone(how);
    }
    wrong += 1;
    if (wrong % FREE_TRIES === 0) {
      waitUntil = Date.now() + WAIT_SECONDS * 1000;
      setLeft(WAIT_SECONDS);
    }
    setProblem((p) => p ?? 'Heslo nesouhlasí.');
    setText('');
    setBusy(false);
    setTimeout(() => input.current?.focus());
  };

  return (
    <form className="stack" style={{ gap: 14 }} onSubmit={(e) => { e.preventDefault(); if (text && !busy && left === 0) void withPassword(); }}>
      <input ref={input} className="input" type="password" autoFocus aria-label="Heslo k zámku" placeholder="Heslo" value={text} disabled={busy || left > 0} onChange={(e) => setText(e.target.value)} />
      {(problem || left > 0) && <p className="red" role="alert">{problem} {left > 0 && `Další pokus za ${left} s.`}</p>}
      <button type="submit" className="btn p" disabled={!text || busy || left > 0}>{label}</button>
      {config.hello && <button type="button" className="btn" disabled={busy} onClick={withHello}>Windows Hello</button>}
      <p className="muted small">Zapomenuté heslo: zadej místo něj záchranný kód.</p>
    </form>
  );
}

// `auto` = nabídnout Windows Hello hned (po spuštění, ne po nečinnosti).
export const LockScreen = ({ config, auto, note, onUnlock }: { config: LockConfig; auto: boolean; note: string | null; onUnlock(how: UnlockedBy): void }) => (
  <div className="lock" role="dialog" aria-modal="true" aria-label="Appka je zamčená">
    <div>
      <div className="row between"><Logo /><span className="yellow"><Icon name="zamek" size={30} /></span></div>
      {note && <div className="notice" role="status">{note}</div>}
      <Unlock config={config} auto={auto} onDone={onUnlock} />
    </div>
  </div>
);
