// Podpis myší, perem nebo prstem; tvar ve viewBoxu 0 0 300 100 jako v telefonu.

import { useRef, useState, type PointerEvent } from 'react';

export default function SignaturePad({ value, onChange }: { value: string | null; onChange(path: string | null): void }) {
  const [line, setLine] = useState(''); // právě kreslený tah
  const current = useRef('');
  const at = (e: PointerEvent<SVGSVGElement>) => {
    const b = e.currentTarget.getBoundingClientRect();
    return `${(((e.clientX - b.left) / b.width) * 300).toFixed(1)} ${(((e.clientY - b.top) / b.height) * 100).toFixed(1)}`;
  };
  const draw = (path: string) => {
    current.current = path;
    setLine(path);
  };
  const end = () => {
    if (!current.current) return;
    onChange([value, current.current].filter(Boolean).join(' '));
    draw('');
  };
  return (
    <div className="stack" style={{ alignItems: 'flex-start' }}>
      <svg
        className="sign" viewBox="0 0 300 100" role="img" aria-label="Pole pro podpis"
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); draw(`M${at(e)} L${at(e)}`); }}
        onPointerMove={(e) => { if (current.current) draw(`${current.current} L${at(e)}`); }}
        onPointerUp={end} onPointerCancel={end}
      >
        <path d={`${value ?? ''} ${line}`} fill="none" stroke="#131311" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <button className="link" disabled={!value} onClick={() => onChange(null)}>Smazat podpis</button>
    </div>
  );
}
