// Okna přes obsah: formulář (Modal) a otázka ano/ne (ask).

import { useEffect, useId, useState, type ReactNode } from 'react';

import { isLocked } from './ui';

export function Modal({ title, onClose, children, actions, wide = false, paper = false }: { title: string; onClose(): void; children?: ReactNode; actions: ReactNode; wide?: boolean; paper?: boolean }) {
  const id = useId();
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || isLocked()) return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [onClose]);
  return (
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby={id}>
      <div className={paper ? 'paper' : wide ? 'wide' : ''}>
        <h2 className="cd" id={id}>{title}</h2>
        {children}
        <div className="row" style={{ justifyContent: 'flex-end' }}>{actions}</div>
      </div>
    </div>
  );
}

interface Question {
  title: string;
  text?: string;
  options: [key: string, label: string][]; // první je doporučená
  no?: string;
}
let show: ((q: Question, answer: (key: string | null) => void) => void) | null = null;

// Vrátí klíč vybrané možnosti, null = zrušeno.
export const choose = (q: Question) => new Promise<string | null>((resolve) => (show ? show(q, resolve) : resolve(null)));
// true = potvrzeno
export const ask = async ({ yes, ...q }: { title: string; text?: string; yes: string; no?: string }) => (await choose({ ...q, options: [['ano', yes]] })) === 'ano';

export function AskHost() {
  const [open, setOpen] = useState<{ q: Question; answer(key: string | null): void } | null>(null);
  useEffect(() => {
    show = (q, answer) => setOpen({ q, answer });
    return () => {
      show = null;
    };
  }, []);
  if (!open) return null;
  const done = (key: string | null) => {
    setOpen(null);
    open.answer(key);
  };
  return (
    <Modal title={open.q.title} onClose={() => done(null)} actions={
      <>
        <button className="btn" autoFocus onClick={() => done(null)}>{open.q.no ?? 'Zrušit'}</button>
        {[...open.q.options].reverse().map(([key, label]) => <button key={key} className={`btn ${key === open.q.options[0][0] ? 'p' : ''}`} onClick={() => done(key)}>{label}</button>)}
      </>
    }>
      {open.q.text && <p style={{ whiteSpace: 'pre-line' }}>{open.q.text}</p>}
    </Modal>
  );
}
