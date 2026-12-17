// Okno „Přidat práci“ v zakázce: ruční záznam bez místa a polohy.
// Pravidla a cena: packages/core/orderWork.ts.

import { useState, type ReactNode } from 'react';

import { todayIso } from '../../packages/core/format';
import { hoursFromTimes, orderWorkDraft, saveOrderWork, type OrderWorkDraft } from '../../packages/core/orderWork';
import { ME_ID, type AppSettings, type DayWorkRecordWithCategory, type Person, type WorkCategory } from '../../packages/core/types';
import { Modal } from './dialog';
import { NumberField, Select, type Option } from './fields';
import { message } from './ui';

interface Props {
  orderId: number;
  original: DayWorkRecordWithCategory | null; // null = nová práce
  categories: WorkCategory[]; // i smazané
  people: Person[];
  settings: AppSettings;
  tabs?: ReactNode; // výběr druhu záznamu (OrderEntry.tsx)
  onClose(): void;
  onSaved(warning: string | null): void;
}

export default function OrderWorkForm({ orderId, original, categories, people, settings, tabs, onClose, onSaved }: Props) {
  const [d, setDraft] = useState<OrderWorkDraft>(() => (original ? orderWorkDraft(original) : { date: todayIso(), categoryId: null, workerId: ME_ID, timeFrom: '', timeTo: '', hours: null, note: '' }));
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const set = (patch: Partial<OrderWorkDraft>) => setDraft((x) => ({ ...x, ...patch }));
  const setTimes = (patch: { timeFrom?: string; timeTo?: string }) => {
    const next = { ...d, ...patch };
    set({ ...patch, hours: hoursFromTimes(next.timeFrom, next.timeTo, settings) ?? d.hours });
  };
  const work: Option[] = [...(d.categoryId === null ? [['', 'Vyber…'] as Option] : []), ...categories.filter((c) => !c.isDeleted || c.id === d.categoryId).map((c): Option => [String(c.id), c.name])];

  const save = async () => {
    setSaving(true);
    setProblem(null);
    try {
      onSaved(await saveOrderWork(orderId, original, d));
    } catch (e) {
      setProblem(message(e));
      setSaving(false);
    }
  };

  return (
    <Modal title={original ? 'Upravit práci' : 'Přidat práci'} onClose={onClose} actions={
      <>
        <button className="btn" onClick={onClose}>Zrušit</button>
        <button className="btn p" disabled={saving} onClick={() => void save()}>Uložit práci</button>
      </>
    }>
      {tabs}
      <p className="muted small">Ruční záznam bez místa a polohy. Vyplň čas od–do, nebo jen počet hodin.</p>
      <div className="form">
        <label>Datum</label><span className="f"><input type="date" style={{ width: 150 }} aria-label="Datum" value={d.date} onChange={(e) => set({ date: e.target.value })} /></span>
        <label>Práce / stroj</label><span className="f"><Select label="Práce nebo stroj" value={d.categoryId === null ? '' : String(d.categoryId)} options={work} onChange={(v) => set({ categoryId: v === '' ? null : Number(v) })} /></span>
        <label>Čas</label>
        <span className="f">
          <input type="time" aria-label="Čas od" value={d.timeFrom} onChange={(e) => setTimes({ timeFrom: e.target.value })} /> –{' '}
          <input type="time" aria-label="Čas do" value={d.timeTo} onChange={(e) => setTimes({ timeTo: e.target.value })} />
        </span>
        <label>Hodiny</label><span className="f"><NumberField label="Počet hodin" value={d.hours} onChange={(hours) => set({ hours })} /> h</span>
        <label>Kdo</label><span className="f"><Select label="Kdo práci dělal" value={String(d.workerId)} options={people.map((p): Option => [String(p.id), p.isMe ? 'Já' : p.name])} onChange={(v) => set({ workerId: Number(v) })} /></span>
        <label>Poznámka</label><input className="input" style={{ minWidth: 0 }} aria-label="Poznámka" value={d.note} onChange={(e) => set({ note: e.target.value })} />
      </div>
      {problem && <div className="notice bad" role="alert">{problem}</div>}
    </Modal>
  );
}
