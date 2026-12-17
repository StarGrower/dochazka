// Drobnosti společné pro obrazovky: ikony a logo z předlohy, texty.

import { useLayoutEffect, useRef, type ReactNode } from 'react';

const PATHS: Record<string, ReactNode> = {
  prehled: <><rect x="3" y="4" width="18" height="17" rx="2" /><path d="M3 9h18M8 2v4M16 2v4" /></>,
  dny: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  zakazky: <path d="M3 21h18M5 21V8l7-5 7 5v13M9 21v-6h6v6" />,
  faktury: <><path d="M6 2h9l5 5v15H6z" /><path d="M14 2v6h6M9 13h8M9 17h8" /></>,
  vykazy: <path d="M4 20V10M10 20V4M16 20v-8M22 20H2" />,
  stroje: <><circle cx="7" cy="17" r="3" /><circle cx="17" cy="17" r="3" /><path d="M10 17h4M4 14V7h9l3 5h4v5" /></>,
  lide: <><circle cx="9" cy="8" r="4" /><path d="M2 21a7 7 0 0 1 14 0M17 4a4 4 0 0 1 0 8M22 21a6 6 0 0 0-4-5.6" /></>,
  zmeny: <path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2" />,
  nacist: <path d="M12 3v12M7 10l5 5 5-5M5 21h14" />,
  poslat: <path d="M12 15V3M7 8l5-5 5 5M5 21h14" />,
  vlevo: <path d="M15 18l-6-6 6-6" />,
  vpravo: <path d="M9 18l6-6-6-6" />,
  ok: <path d="M5 12l5 5 9-10" />,
  zamek: <><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></>,
  nastaveni: <path d="M4 6h9M17 6h3M15 4v4M4 12h3M11 12h9M9 10v4M4 18h9M17 18h3M15 16v4" />,
  prijmy: <><rect x="2" y="6" width="20" height="12" rx="2" /><circle cx="12" cy="12" r="3" /><path d="M6 10v4M18 10v4" /></>,
  telefon: <><rect x="5" y="2" width="14" height="20" rx="3" /><path d="M10 18h4" /></>,
};

export const Icon = ({ name, size = 20 }: { name: keyof typeof PATHS; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0 }}>
    {PATHS[name]}
  </svg>
);

export const Logo = () => (
  <svg viewBox="0 0 400 100" width="170" height="43" role="img" aria-label="Docházka" style={{ overflow: 'visible', marginLeft: 6 }}>
    <g transform="rotate(-12 30 50)"><rect x="12" y="20" width="10" height="60" rx="5" fill="#F2B705" /><path d="M23 22a28 28 0 0 1 0 56z" fill="#F2B705" /></g>
    <circle cx="72" cy="52" r="25" fill="#0E0E0C" stroke="#0E0E0C" strokeWidth="12" />
    <circle cx="72" cy="52" r="25" fill="none" stroke="#F2B705" strokeWidth="10" />
    <path d="M72 39v13h10" fill="none" stroke="#F3F1EA" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
    <text x="106" y="81" fill="#F3F1EA" fontFamily="Barlow Condensed, sans-serif" fontWeight="800" fontSize="86">CHÁZKA</text>
  </svg>
);

export const Stat = ({ value, label, tone = '', alert = false, title }: { value: string; label: string; tone?: string; alert?: boolean; title?: string }) => (
  <div className={`card ${alert ? 'alert' : ''}`} title={title}>
    <div className={`cd num ${tone}`}>{value}</div>
    <div className="label">{label}</div>
  </div>
);

export const hhmm = (ms: number | string) => new Date(ms).toLocaleTimeString('cs-CZ', { hour: 'numeric', minute: '2-digit' });

// "dnes 14:52", "včera 8:05", "12. 10. 2026 14:52"
export function whenText(iso: string): string {
  const d = new Date(iso);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const ago = Math.round((day(new Date()) - day(d)) / 86400000);
  const date = ago === 0 ? 'dnes' : ago === 1 ? 'včera' : d.toLocaleDateString('cs-CZ');
  return `${date} ${hhmm(iso)}`;
}

export const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

// "2026-10-06" o `days` dní jinam (přes poledne, ať nevadí změna času)
export function shiftDay(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export const isLocked = () => document.querySelector('.lock') !== null;

// Šipky, Enter a Esc nesmí zabrat, když se píše nebo je appka zamčená.
export const isTyping = (e: KeyboardEvent) => isLocked() || e.ctrlKey || e.altKey || e.metaKey || (e.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName));

// --- návrat na stejné místo ---

// Co v detailu dne zvýraznit, když se tam jde z položky zakázky.
export interface DayFocus {
  date: string;
  recordId?: number;
  tripId?: number;
}

const main = () => document.querySelector('.main');
export const mainScroll = () => main()?.scrollTop ?? 0;

// Po prvním načtení obrazovky ji odroluje tam, kde byla.
export function useKeepScroll(ready: boolean, top: number): void {
  const done = useRef(false);
  useLayoutEffect(() => {
    if (!ready || done.current) return;
    done.current = true;
    main()?.scrollTo(0, top);
  }, [ready, top]);
}
