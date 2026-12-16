// Okna přes obsah: formulář (Modal) a otázka ano/ne (ask).

import { useEffect, useId, useState, type ReactNode } from 'react';

export function Modal({ title, onClose, children, actions, wide = false }: { title: string; onClose(): void; children?: ReactNode; actions: ReactNode; wide?: boolean }) {
  const id = useId();
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [onClose]);
  return (
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby={id}>
      <div className={wide ? 'wide' : ''}>
        <h2 className="cd" id={id}>{title}</h2>
        {children}
        <div className="row" style={{ justifyContent: 'flex-end' }}>{actions}</div>
      </div>
    </div>
  );
}

export interface Question {
  title: string;
  text?: string;
  yes: string;
  no?: string;
}
let show: ((q: Question, answer: (yes: boolean) => void) => void) | null = null;

// true = potvrzeno
export const ask = (q: Question) => new Promise<boolean>((resolve) => (show ? show(q, resolve) : resolve(false)));

export function AskHost() {
  const [open, setOpen] = useState<{ q: Question; answer(yes: boolean): void } | null>(null);
  useEffect(() => {
    show = (q, answer) => setOpen({ q, answer });
    return () => {
      show = null;
    };
  }, []);
  if (!open) return null;
  const done = (yes: boolean) => {
    setOpen(null);
    open.answer(yes);
  };
  return (
    <Modal title={open.q.title} onClose={() => done(false)} actions={
      <>
        <button className="btn" autoFocus onClick={() => done(false)}>{open.q.no ?? 'Zrušit'}</button>
        <button className="btn p" onClick={() => done(true)}>{open.q.yes}</button>
      </>
    }>
      {open.q.text && <p style={{ whiteSpace: 'pre-line' }}>{open.q.text}</p>}
    </Modal>
  );
}
