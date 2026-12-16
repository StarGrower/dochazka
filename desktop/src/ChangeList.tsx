// Seznam ze záznamu změn: kdo, kdy, co a předchozí hodnota.

import type { ChangeEntry } from '../../packages/core/changeLog';
import { formatDayLong } from '../../packages/core/format';
import { whenText } from './ui';

const ACTION = { insert: 'přidáno', update: 'změněno', delete: 'smazáno' };

export default function ChangeList({ items, showDay = false, onDay }: { items: ChangeEntry[]; showDay?: boolean; onDay?(date: string): void }) {
  return (
    <ul className="log">
      {items.map((c) => (
        <li key={c.id}>
          <span className="row between" style={{ gap: 8 }}>
            <b>{[c.kind, c.title].filter(Boolean).join(' · ')} – {ACTION[c.action]}</b>
            <span className="muted small">{whenText(c.at)} · {c.who}</span>
          </span>
          {showDay && c.day && (
            <span><button className="link" style={{ padding: 0 }} onClick={() => onDay?.(c.day!)}>{formatDayLong(c.day)}</button></span>
          )}
          {c.lines.length > 0 && (
            <span>
              {c.lines.map((l, i) => (
                <span key={l.label + i}>
                  {i > 0 && ' · '}
                  {l.label && <span className="muted">{l.label}: </span>}
                  {c.action === 'update' ? <><s>{l.before ?? 'prázdné'}</s> → {l.after ?? 'prázdné'}</> : c.action === 'delete' ? l.before : l.after}
                </span>
              ))}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}
