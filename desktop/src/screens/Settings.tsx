// Nastavení tohoto počítače: zámek appky.

import { useEffect, useState } from 'react';

import { Modal } from '../dialog';
import { createLock, IDLE_CHOICES, MIN_LOCK_PASSWORD, saveLock, type LockConfig } from '../lock';
import { Unlock } from '../LockScreen';
import { Toggle } from '../PdfPreview';
import { helloAvailable, helloVerify } from '../platform';
import { message } from '../ui';
import { normalizePassword } from '../../../packages/core/transferFormat';

interface Props {
  lock: LockConfig | null;
  renew: boolean; // odemčeno záchranným kódem, chce to nové heslo
  onLock(config: LockConfig | null): void;
  onRenewed(): void;
  onLockNow(): void;
}

export default function Settings({ lock, renew, onLock, onRenewed, onLockNow }: Props) {
  const [hello, setHello] = useState<boolean | null>(null); // umí ho tenhle počítač?
  const [useHello, setUseHello] = useState(true);
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [changing, setChanging] = useState(renew);
  const [verify, setVerify] = useState<'change' | 'off' | null>(null);
  const [fresh, setFresh] = useState<{ config: LockConfig; code: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    helloAvailable().then(setHello).catch(() => setHello(false));
  }, []);

  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    setProblem(null);
    setNotice(null);
    await task().catch((e) => setProblem(message(e)));
    setBusy(false);
  };
  const store = async (config: LockConfig | null) => {
    await saveLock(config);
    onLock(config);
  };

  const clean = normalizePassword(password);
  const short = clean.length < MIN_LOCK_PASSWORD;
  const hint = short ? (clean ? `Ještě ${MIN_LOCK_PASSWORD - clean.length} zn.` : null) : repeat && clean !== normalizePassword(repeat) ? 'Hesla se neshodují.' : null;
  const ready = !short && clean === normalizePassword(repeat);

  const prepare = () => run(async () => {
    const withHello = lock ? lock.hello : hello === true && useHello;
    // Hned vyzkoušet, ať se na nefunkční Hello nepřijde až u zamčené appky.
    if (!lock && withHello && !(await helloVerify())) return setProblem('Windows Hello nebylo potvrzené. Zkus to znovu, nebo ho odškrtni.');
    setFresh(await createLock(clean, { hello: withHello, minutes: lock?.minutes ?? 15 }));
  });
  const confirmCode = () => run(async () => {
    if (!fresh) return;
    await store(fresh.config);
    setNotice(lock ? 'Heslo je změněné.' : 'Zámek je zapnutý.');
    setFresh(null);
    setPassword('');
    setRepeat('');
    setChanging(false);
    onRenewed();
  });
  const toggleHello = (on: boolean) => run(async () => {
    if (!lock || (on && !(await helloVerify()))) return;
    await store({ ...lock, hello: on });
  });

  const form = (
    <form className="stack" style={{ gap: 14 }} onSubmit={(e) => { e.preventDefault(); if (ready && !busy) void prepare(); }}>
      <div className="form" style={{ gridTemplateColumns: '130px minmax(0, 340px)' }}>
        <label htmlFor="zamek-heslo">{lock ? 'Nové heslo' : 'Heslo'}</label>
        <input id="zamek-heslo" className="input" type="password" autoFocus={changing} value={password} onChange={(e) => setPassword(e.target.value)} />
        <label htmlFor="zamek-znovu">Heslo znovu</label>
        <input id="zamek-znovu" className="input" type="password" value={repeat} onChange={(e) => setRepeat(e.target.value)} />
      </div>
      <p className={hint ? 'red' : 'muted'}>{hint ?? `Nejmíň ${MIN_LOCK_PASSWORD} znaků.`}</p>
      {!lock && hello && <Toggle label="Otevírat i přes Windows Hello" hint="Obličej, otisk nebo PIN" value={useHello} onChange={setUseHello} />}
      {!lock && hello === false && <p className="muted small">Windows Hello na tomhle počítači není nastavené, zámek půjde otevřít heslem.</p>}
      <div className="row">
        <button type="submit" className="btn p" disabled={!ready || busy || hello === null}>{busy ? 'Chvilku…' : lock ? 'Změnit heslo' : 'Zapnout zámek'}</button>
        {lock && <button type="button" className="btn" onClick={() => { setChanging(false); setPassword(''); setRepeat(''); onRenewed(); }}>Zrušit</button>}
      </div>
    </form>
  );

  return (
    <>
      <h1 className="cd">Nastavení</h1>
      {problem && <div className="notice bad" role="alert">{problem}</div>}
      {notice && <div className="notice good" role="status">{notice}</div>}
      <section className="panel stack" style={{ gap: 18, maxWidth: 720 }}>
        <h2 className="cd">Zámek appky</h2>
        <p className="soft">Chrání před zvědavýma očima, když odejdeš od počítače. Data na disku nešifruje.</p>
        {!lock ? form : changing ? (
          <>
            {renew && <div className="notice">Odemčeno záchranným kódem. Nastav si nové heslo, dostaneš i nový kód.</div>}
            {form}
          </>
        ) : (
          <>
            <label className="row">
              <span style={{ width: 130 }}>Zamknout</span>
              <span className="f">
                <select aria-label="Kdy zamknout" value={lock.minutes} disabled={busy} onChange={(e) => { const minutes = Number(e.target.value); void run(() => store({ ...lock, minutes })); }}>
                  {IDLE_CHOICES.map((m) => <option key={m} value={m}>{m === 0 ? 'jen při spuštění' : m === 60 ? 'po hodině nečinnosti' : `po ${m} minutách nečinnosti`}</option>)}
                </select>
              </span>
            </label>
            {(hello || lock.hello) && <Toggle label="Otevírat i přes Windows Hello" hint="Obličej, otisk nebo PIN" value={lock.hello} disabled={busy} onChange={toggleHello} />}
            <div className="row">
              <button className="btn p" onClick={onLockNow}>Zamknout teď</button>
              <button className="btn" onClick={() => setVerify('change')}>Změnit heslo</button>
              <button className="btn" onClick={() => setVerify('off')}>Vypnout zámek</button>
            </div>
          </>
        )}
      </section>

      {verify && lock && (
        <Modal title={verify === 'off' ? 'Vypnout zámek?' : 'Nejdřív současné heslo'} onClose={() => setVerify(null)} actions={<button className="btn" onClick={() => setVerify(null)}>Zrušit</button>}>
          <Unlock config={lock} label={verify === 'off' ? 'Vypnout' : 'Pokračovat'} onDone={() => {
            setVerify(null);
            if (verify === 'change') setChanging(true);
            else void run(async () => { await store(null); setNotice('Zámek je vypnutý.'); });
          }} />
        </Modal>
      )}
      {fresh && (
        <Modal title="Záchranný kód" onClose={() => setFresh(null)} actions={
          <>
            <button className="btn" onClick={() => setFresh(null)}>Zrušit</button>
            <button className="btn p" disabled={busy} onClick={confirmCode}>Mám ho zapsaný</button>
          </>
        }>
          <p className="cd yellow" style={{ fontSize: 34, fontWeight: 700, userSelect: 'text' }}>{fresh.code}</p>
          <p>Když zapomeneš heslo, odemkne appku. Zapiš si ho mimo tenhle počítač, znovu už se neukáže.{lock && ' Předchozí kód přestane platit.'}</p>
        </Modal>
      )}
    </>
  );
}
