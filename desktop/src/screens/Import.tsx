// Načtení z telefonu (předloha 3): soubor, heslo, náhled, výběr u rozdílů.

import { useEffect, useRef, useState, type FormEvent } from 'react';

import { scopeText, TransferError, type TransferPackage } from '../../../packages/core/transferFormat';
import type { ConflictChoice } from '../../../packages/core/transferImport';
import type { ImportPlan } from '../../../packages/core/transferMerge';
import type { PreviewItem, PreviewSide } from '../../../packages/core/transferPreview';
import { cancel, confirm, forgetPasswords, openFile, prepare, unlock, unlockWithSaved, type OpenedFile, type Prepared } from '../importFlow';
import { pickPackage } from '../platform';
import { Icon, message, Stat, whenText } from '../ui';

type Step =
  | { at: 'pick' }
  | { at: 'working'; text: string }
  | { at: 'password'; file: OpenedFile }
  | { at: 'preview'; file: OpenedFile; prepared: Prepared };

// Obnova zálohy je v telefonu, tady by odkaz na Nastavení nikam nevedl.
const problem = (e: unknown) =>
  e instanceof TransferError && e.code === 'is_backup' ? 'Tohle je záloha, ne přenos z telefonu.' : message(e);

const ACTION: Record<string, string> = { add: 'nové', take: 'změna', delete: 'smazané' };

function Side({ item, side, who, value, choice, onChoose }: { item: PreviewItem; side: PreviewSide | null; who: string; value: ConflictChoice; choice: ConflictChoice; onChoose(c: ConflictChoice): void }) {
  return (
    <label className={`choice ${choice === value ? 'on' : ''}`}>
      <input type="radio" name={item.key} checked={choice === value} onChange={() => onChoose(value)} />
      <span>
        <span className="who">{who}</span>
        <b>{side ? side.headline : 'Smazané'}</b>
        {side?.details.map((d) => <span key={d} className="muted small" style={{ display: 'block' }}>{d}</span>)}
        {side?.updatedAt && <span className="muted small" style={{ display: 'block' }}>upraveno {whenText(side.updatedAt)}</span>}
      </span>
    </label>
  );
}

interface Props {
  path: string | null; // null = člověk teprve vybere
  position: string | null; // "Soubor 2 z 3"
  more: boolean; // ve frontě čekají další
  onPick(path: string): void;
  onDone(p: TransferPackage, plan: ImportPlan): void;
  onCancel(all: boolean): void;
}

export default function Import({ path, position, more, onPick, onDone, onCancel }: Props) {
  const [step, setStep] = useState<Step>({ at: 'pick' });
  const [error, setError] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [choices, setChoices] = useState<Record<string, ConflictChoice>>({});
  const started = useRef<string | null>(null);

  const preview = async (file: OpenedFile, pkg: TransferPackage) => {
    const prepared = await prepare(pkg);
    setChoices(Object.fromEntries(prepared.preview.conflicts.map((c) => [c.key, 'mine' as const])));
    setStep({ at: 'preview', file, prepared });
  };

  const open = async (file: string) => {
    setError(null);
    setStep({ at: 'working', text: 'Otevírám soubor…' });
    try {
      const opened = await openFile(file);
      const pkg = await unlockWithSaved(opened);
      if (pkg) await preview(opened, pkg);
      else setStep({ at: 'password', file: opened });
    } catch (e) {
      setError(problem(e));
      setStep({ at: 'pick' });
    }
  };

  useEffect(() => {
    if (!path || started.current === path) return;
    started.current = path;
    void open(path);
  });

  const pick = async () => {
    try {
      const file = await pickPackage();
      if (file) onPick(file);
    } catch (e) {
      setError(message(e));
    }
  };

  const submitPassword = async (e: FormEvent) => {
    e.preventDefault();
    if (step.at !== 'password') return;
    const { file } = step;
    setError(null);
    setStep({ at: 'working', text: 'Ověřuju heslo…' });
    try {
      const pkg = await unlock(file, password, remember);
      setPassword('');
      await preview(file, pkg);
    } catch (err) {
      setError(message(err));
      setStep(err instanceof TransferError && err.code === 'password' ? { at: 'password', file } : { at: 'pick' });
    }
  };

  const leave = async (all: boolean) => {
    if (step.at === 'preview') await cancel(step.prepared).catch((e) => setError(message(e)));
    onCancel(all);
  };
  const close = () => leave(false);
  const cancelLabel = more ? 'Přeskočit' : 'Zrušit';
  const cancelAll = more && <button className="btn" type="button" onClick={() => leave(true)}>Zrušit všechny</button>;

  const load = async () => {
    if (step.at !== 'preview') return;
    const { file, prepared } = step;
    setError(null);
    setStep({ at: 'working', text: 'Zálohuju a načítám…' });
    try {
      onDone(prepared.pkg, await confirm(prepared, choices));
    } catch (e) {
      setError(`Nic se nezměnilo. ${message(e)}`);
      setStep({ at: 'preview', file, prepared });
    }
  };

  const m = step.at === 'preview' ? step.prepared.pkg.manifest : null;
  const p = step.at === 'preview' ? step.prepared.preview : null;
  const roleText = p?.issuer === 'me' ? 'Telefon předává vystavování faktur tomuhle počítači.' : p?.issuer === 'other' ? 'Faktury bude dál vystavovat telefon, tady půjde psát jen koncepty.' : null;
  const nothing = p !== null && p.issuer === null && p.added + p.changed + p.deleted + p.conflicts.length === 0;

  return (
    <>
      <header className="stack" style={{ gap: 6 }}>
        <div className="row" style={{ gap: 16 }}><h1 className="cd">Načtení z telefonu</h1>{position && <span className="chip on" style={{ display: 'inline-flex', alignItems: 'center' }}>{position}</span>}</div>
        <p style={{ color: '#C9C5B9', fontSize: 16 }}>Nic se nepřepíše, dokud nepotvrdíš. Před načtením se udělá záloha.</p>
      </header>

      {error && <div className="notice bad" role="alert">{error}</div>}

      {step.at === 'working' && <div className="panel" role="status">{step.text}</div>}

      {step.at === 'pick' && (
        <div className="panel stack" style={{ gap: 16, alignItems: 'flex-start' }}>
          <p>V telefonu: <b>Nastavení → Přenos do počítače → Vytvořit balíček</b>. Soubor <b>.dprenos</b> si pošli do počítače (kabel, Soubory, e-mail) a přetáhni ho do okna, nebo ho vyber tady.</p>
          <div className="row">
            <button className="btn p" onClick={pick} autoFocus><Icon name="nacist" size={18} />Vybrat soubor…</button>
            <button className="btn" onClick={close}>{more ? 'Další soubor' : 'Zrušit'}</button>
            {cancelAll}
          </div>
        </div>
      )}

      {step.at === 'password' && (
        <form className="panel stack" style={{ gap: 16, alignItems: 'flex-start' }} onSubmit={submitPassword}>
          <b style={{ fontSize: 17 }}>{step.file.name}</b>
          <label className="stack" style={{ gap: 6 }}>
            <span className="muted small">Heslo pro přenos (stejné jako v telefonu)</span>
            <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
          </label>
          <label className="row" style={{ gap: 8 }}>
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} style={{ width: 18, height: 18, accentColor: '#F2B705' }} />
            Zapamatovat ve Správci přihlašovacích údajů Windows
          </label>
          <div className="row">
            <button className="btn p" disabled={!password.trim()}>Pokračovat</button>
            <button className="btn" type="button" onClick={close}>{cancelLabel}</button>
            {cancelAll}
          </div>
        </form>
      )}

      {step.at === 'preview' && m && p && (
        <>
          <div className="card row" style={{ gap: 16, borderRadius: 8 }}>
            <span className="yellow"><Icon name="telefon" size={40} /></span>
            <div style={{ flex: '1 1 320px' }}>
              <b style={{ fontSize: 17 }}>{step.file.name}</b>
              <div className="muted" style={{ fontSize: 14, marginTop: 2 }}>
                Od: {m.person.name} · vytvořeno {whenText(m.createdAt)} · {scopeText(m.scope)} · {m.noLocations ? 'bez poloh' : 's polohami'}
              </div>
            </div>
            <span className="green row" style={{ gap: 6, fontSize: 14, fontWeight: 600 }}><Icon name="ok" size={18} />Heslo v pořádku</span>
            <button className="btn" onClick={() => forgetPasswords().catch((e) => setError(message(e)))} title="Smaže uložená hesla pro přenos z tohoto počítače">Zapomenout heslo</button>
          </div>

          {step.prepared.isNew && <div className="notice"><b>{m.person.name}</b> na tomhle počítači ještě není. Načtením se založí, s vlastními daty odděleně od ostatních.</div>}

          {p.older ? (
            <div className="notice bad">Tenhle soubor je starší než poslední načtený, takže se z něj nic nenačte. Vytvoř v telefonu nový.</div>
          ) : (
            <>
              <section className="cards five">
                <Stat value={String(p.newDays)} label="nových dnů" tone="green" />
                <Stat value={String(p.changed)} label="změněné" />
                <Stat value={String(p.deleted)} label="smazané" />
                <Stat value={String(p.conflicts.length)} label="rozdíly" tone="yellow" />
                <Stat value={String(p.unchanged)} label="beze změny" tone="muted" />
              </section>

              {nothing && <div className="notice good">Všechno už tu je, v souboru není nic nového.</div>}

              {roleText && <div className="notice">{roleText}</div>}
              {p.duplicateNumbers.length > 0 && (
                <div className="notice bad">Pod číslem {p.duplicateNumbers.join(', ')} jsou dvě různé faktury, jedna z telefonu a jedna odsud. Nic se samo nepřečísluje: po načtení jednu zruš a vystav znovu s novým číslem.</div>
              )}

              {p.changes.length > 0 && (
                <details className="panel">
                  <summary>Co se načte (nové: {p.added}, změněné: {p.changed}, smazané: {p.deleted})</summary>
                  <table className="changes">
                    <tbody>
                      {p.changes.slice(0, 500).map((c) => (
                        <tr key={c.key}>
                          <td className={c.action === 'add' ? 'green' : c.action === 'delete' ? 'red' : 'yellow'}>{ACTION[c.action]}</td>
                          <td className="muted">{c.title}</td>
                          <td>
                            {c.action === 'take' && c.mine && c.theirs
                              ? c.mine.details.map((d, i) => <div key={d}><span className="muted">{d}</span> → {c.theirs!.details[i]?.replace(/^[^:]+: /, '')}</div>)
                              : (c.theirs ?? c.mine)?.headline}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {p.changes.length > 500 && <p className="muted small">…a dalších {p.changes.length - 500}.</p>}
                </details>
              )}

              {p.conflicts.length > 0 && (
                <>
                  <div className="row between">
                    <h2 className="cd">Rozdíly – vyber, která verze platí</h2>
                    <div className="row" style={{ gap: 8 }}>
                      {(['mine', 'theirs'] as const).map((c) => (
                        <button key={c} className="chip" onClick={() => setChoices(Object.fromEntries(p.conflicts.map((x) => [x.key, c])))}>{c === 'mine' ? 'Všude počítač' : 'Všude telefon'}</button>
                      ))}
                    </div>
                  </div>
                  {p.conflicts.map((c) => (
                    <div key={c.key} className="panel stack" style={{ gap: 12, padding: 16 }}>
                      <div className="row between"><b style={{ fontSize: 17 }}>{c.title}</b><span className="muted small">upraveno v počítači i v telefonu</span></div>
                      <div className="row" style={{ gap: 10, alignItems: 'stretch' }}>
                        <Side item={c} side={c.mine} who="V počítači" value="mine" choice={choices[c.key]} onChoose={(v) => setChoices({ ...choices, [c.key]: v })} />
                        <Side item={c} side={c.theirs} who="Z telefonu" value="theirs" choice={choices[c.key]} onChoose={(v) => setChoices({ ...choices, [c.key]: v })} />
                      </div>
                    </div>
                  ))}
                </>
              )}
            </>
          )}

          <div className="row between" style={{ borderTop: '1px solid #2C2C28', paddingTop: 18 }}>
            <span className="muted" style={{ fontSize: 14 }}>{p.conflicts.length > 0 ? 'Zbylé změny se načtou automaticky. ' : ''}Načtení jde vrátit obnovením zálohy.</span>
            <div className="row" style={{ gap: 10 }}>
              {cancelAll}
              <button className="btn" onClick={close}>{p.older || nothing ? (more ? 'Další soubor' : 'Zavřít') : cancelLabel}</button>
              {!p.older && !nothing && <button className="btn p" onClick={load}>Načíst změny</button>}
            </div>
          </div>
        </>
      )}
    </>
  );
}
