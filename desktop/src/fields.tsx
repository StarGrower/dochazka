// Pole formulářů: číslo s čárkou a výběr ze seznamu.

import { useEffect, useState } from 'react';

import { formatNumberCs } from '../../packages/core/format';

const toText = (v: number | null) => (v === null ? '' : formatNumberCs(v).replace(/\s/g, ''));
const parse = (t: string, signed = false): number | null => {
  const clean = t.replace(/\s/g, '').replace(',', '.');
  return (signed ? /^-?(\d+\.?\d*|\.\d+)$/ : /^(\d+\.?\d*|\.\d+)$/).test(clean) ? Number(clean) : null;
};

// null = prázdné nebo nesmysl; text se srovná až po opuštění pole.
export function NumberField({ value, onChange, label, disabled, placeholder, signed, className = 'num' }: { value: number | null; onChange(v: number | null): void; label: string; disabled?: boolean; placeholder?: string; signed?: boolean; className?: string }) {
  const [text, setText] = useState(toText(value));
  useEffect(() => {
    setText((t) => (parse(t, signed) === value ? t : toText(value)));
  }, [value, signed]);
  return (
    <input
      className={className} inputMode="decimal" aria-label={label} value={text} disabled={disabled} placeholder={placeholder}
      onFocus={(e) => e.target.select()}
      onChange={(e) => {
        setText(e.target.value);
        onChange(parse(e.target.value, signed));
      }}
      onBlur={() => setText(toText(value))}
    />
  );
}

export type Option = [value: string, label: string];

export const Select = ({ value, options, onChange, label, disabled }: { value: string; options: Option[]; onChange(v: string): void; label: string; disabled?: boolean }) => (
  <select value={value} aria-label={label} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
    {options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
  </select>
);
