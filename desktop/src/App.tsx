// Okno appky: postranní menu podle předlohy a přepínání obrazovek.

import { useCallback, useEffect, useRef, useState } from 'react';

import '../../packages/core/machines'; // napojí náklady na naftu do zakázek
import { countOwnChanges } from '../../packages/core/changeLog';
import { getSettings } from '../../packages/core/db';
import { monthLabel, todayIso } from '../../packages/core/format';
import { lastImport, type ImportLog } from '../../packages/core/transferImport';
import { undoLastImport } from './importFlow';
import { closeWindow, onCloseRequested, onFilesDragged, onFilesOpened, openedFiles } from './platform';
import { loadLock, watchIdle, type LockConfig } from './lock';
import { LockScreen } from './LockScreen';
import { activate, activeProfile, getPreference, listProfiles, openShared, setPreference, type Profile } from './profiles';
import Changes from './screens/Changes';
import Day, { type Unsaved } from './screens/Day';
import Import from './screens/Import';
import Invoices, { type InvoiceView } from './screens/Invoices';
import Orders, { type OrderView } from './screens/Orders';
import Overview from './screens/Overview';
import Reports from './screens/Reports';
import Send from './screens/Send';
import Settings from './screens/Settings';
import SideIncomes from './screens/SideIncomes';
import { AskHost } from './dialog';
import { type DayFocus, Icon, isLocked, Logo, message, whenText } from './ui';

type Screen = 'overview' | 'day' | 'changes' | 'orders' | 'invoices' | 'reports' | 'income' | 'import' | 'send' | 'settings';
interface Waiting {
  id: number; // tentýž soubor může přijít dvakrát
  path: string;
}

const refuse = (path: string) =>
  /\.dprenos$/i.test(path) ? null : /\.dochazka$/i.test(path) ? 'Tohle je záloha, ne přenos z telefonu.' : 'Tento soubor appka neumí načíst.';

const LATER = ['stroje', 'lide'] as const;
const LATER_LABEL = { stroje: 'Stroje', lide: 'Lidé' };

export default function App() {
  const [ready, setReady] = useState(false);
  const [screen, setScreen] = useState<Screen>('overview');
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const [last, setLast] = useState<ImportLog | null>(null);
  const [date, setDate] = useState(todayIso);
  const [files, setFiles] = useState<Waiting[]>([]); // fronta k načtení, první je na obrazovce
  const [batch, setBatch] = useState(0); // kolik jich v téhle dávce bylo celkem
  const [dragging, setDragging] = useState(false);
  const lastFile = useRef(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [lost, setLost] = useState(0); // kolik úprav by vrácení zahodilo
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0); // po načtení / vrácení překreslit
  const unsaved = useRef<Unsaved | null>(null); // rozdělané úpravy dne nebo faktury
  const [orderView, setOrderView] = useState<OrderView>({ kind: 'list' });
  const [invoiceView, setInvoiceView] = useState<InvoiceView>({ kind: 'list' });
  const [reportOrder, setReportOrder] = useState<number | null>(null); // výkaz otevřený ze zakázky
  const [dayFrom, setDayFrom] = useState<{ focus: DayFocus | null } | null>(null); // den otevřený ze zakázky
  const [leaving, setLeaving] = useState<{ go(): void } | null>(null);
  const [lock, setLock] = useState<LockConfig | null>(null); // null = zámek vypnutý
  const [closed, setClosed] = useState<'start' | 'idle' | null>(null); // zamčeno
  const [closedNote, setClosedNote] = useState<string | null>(null);
  const [renew, setRenew] = useState(false); // odemčeno záchranným kódem
  const [sideIncome, setSideIncome] = useState(false); // příležitostné příjmy zapnuté

  const onError = useCallback((e: unknown) => setError(message(e)), []);

  const refresh = useCallback(async () => {
    setProfiles(await listProfiles());
    const id = activeProfile();
    setCurrent(id);
    setLast(id ? await lastImport() : null);
    setSideIncome(id ? (await getSettings()).sideIncomeEnabled : false);
    setVersion((v) => v + 1);
  }, []);

  // Odchod z rozdělaného dne se nejdřív zeptá.
  const onUnsaved = useCallback((u: Unsaved | null) => {
    unsaved.current = u;
  }, []);
  const leave = useCallback((go: () => void) => (unsaved.current ? setLeaving({ go }) : go()), []);
  useEffect(() => onCloseRequested(() => {
    if (!unsaved.current) return true;
    if (isLocked()) setClosedNote('Appka má neuložené úpravy. Odemkni ji, ulož je a pak ji zavři.');
    else setLeaving({ go: closeWindow });
    return false;
  }), []);

  const lockNow = useCallback(() => {
    setClosedNote(null);
    setClosed('idle');
  }, []);
  useEffect(() => (lock && lock.minutes > 0 && !closed ? watchIdle(lock.minutes, lockNow) : undefined), [lock, closed, lockNow]);

  // Přetažení, dvojklik i tlačítko končí tady. Soubory jdou jeden po druhém.
  const addFiles = useCallback((paths: string[]) => {
    const good = paths.filter((p) => refuse(p) === null).map((path) => ({ id: ++lastFile.current, path }));
    const bad = paths.filter((p) => refuse(p) !== null);
    setError(bad.length === 0 ? null : bad.map((p) => (paths.length > 1 ? `${p.split(/[\\/]/).pop()}: ` : '') + refuse(p)).join('\n'));
    if (good.length === 0) return;
    setAsking(false);
    setNotice(null);
    setFiles((f) => [...f, ...good]);
    setBatch((n) => n + good.length);
  }, []);

  const takeOpened = useCallback(() => {
    openedFiles().then((p) => p.length > 0 && addFiles(p)).catch(onError);
  }, [addFiles, onError]);

  // Až když je appka připravená a nic se zrovna nevrací ze zálohy.
  useEffect(() => {
    if (files.length > 0 && ready && !busy) leave(() => setScreen('import'));
  }, [files, ready, busy, leave]);

  useEffect(() => {
    (async () => {
      await openShared();
      const saved = await loadLock();
      setLock(saved);
      if (saved) setClosed('start');
      const list = await listProfiles();
      const wanted = await getPreference('osoba');
      const first = list.find((p) => p.id === wanted) ?? list[0];
      if (first) await activate(first.id);
      await refresh();
      takeOpened();
    })()
      .catch(onError)
      .finally(() => setReady(true));
    const off = [onFilesOpened(takeOpened), onFilesDragged(setDragging)];
    return () => off.forEach((o) => void o.then((f) => f()));
  }, [refresh, takeOpened, onError]);

  // Další soubor ve frontě, nebo zpátky na přehled.
  const nextFile = (all = false) => {
    if (!all && files.length > 1) return setFiles(files.slice(1));
    setFiles([]);
    setBatch(0);
    setScreen('overview');
  };

  const switchProfile = async (id: string) => {
    setOrderView({ kind: 'list' });
    setInvoiceView({ kind: 'list' });
    await activate(id);
    await setPreference('osoba', id);
    await refresh();
  };

  const undo = async () => {
    setBusy(true);
    try {
      await undoLastImport();
      setNotice('Načtení je vrácené, data jsou jako před ním.');
    } catch (e) {
      setError(`Vrácení se nepovedlo. ${message(e)}`);
    }
    await refresh().catch(onError);
    setBusy(false);
    setAsking(false);
    setScreen('overview');
  };

  const profile = profiles.find((p) => p.id === current) ?? null;
  const go = (s: Screen) => leave(() => {
    setNotice(null);
    setDayFrom(null);
    setScreen(s);
  });
  // Během načítání se nejde proklikat jinam, náhled má otevřenou databázi osoby z balíčku.
  const locked = screen === 'import';

  return (
    <>
    <div className={`app ${closed ? 'hidden' : ''}`} inert={closed !== null}>
      <aside className="side">
        <Logo />
        <nav className="nav">
          <button className={screen === 'overview' ? 'on' : ''} disabled={locked} onClick={() => go('overview')}><Icon name="prehled" />Přehled</button>
          <button className={screen === 'day' ? 'on' : ''} disabled={locked || !profile} onClick={() => go('day')}><Icon name="dny" />Dny a docházka</button>
          <button className={screen === 'orders' ? 'on' : ''} disabled={locked || !profile} onClick={() => { go('orders'); setOrderView({ kind: 'list' }); }}><Icon name="zakazky" />Zakázky</button>
          <button className={screen === 'invoices' ? 'on' : ''} disabled={locked || !profile} onClick={() => leave(() => { setNotice(null); setScreen('invoices'); setInvoiceView({ kind: 'list' }); })}><Icon name="faktury" />Faktury</button>
          <button className={screen === 'reports' ? 'on' : ''} disabled={locked || !profile} onClick={() => { setReportOrder(null); go('reports'); }}><Icon name="vykazy" />Výkazy</button>
          {sideIncome && <button className={screen === 'income' ? 'on' : ''} disabled={locked || !profile} onClick={() => go('income')}><Icon name="prijmy" />Příležitostné příjmy</button>}
          {LATER.map((k) => <button key={k} disabled title="Přibude v další etapě"><Icon name={k} />{LATER_LABEL[k]}</button>)}
          <button className={screen === 'changes' ? 'on' : ''} disabled={locked || !profile} onClick={() => go('changes')}><Icon name="zmeny" />Záznam změn</button>
          <button className={screen === 'settings' ? 'on' : ''} disabled={locked || !ready} onClick={() => go('settings')}><Icon name="nastaveni" />Nastavení</button>
        </nav>
        <div className="bottom">
          <button className="btn p" disabled={locked || !ready} onClick={() => go('import')}><Icon name="nacist" size={18} />Načíst z telefonu</button>
          <button className="btn" disabled={locked || !profile} onClick={() => go('send')}><Icon name="poslat" size={18} />Poslat do telefonu</button>
          <div className="muted small" style={{ padding: '4px 6px' }}>{last ? `Poslední přenos: ${whenText(last.importedAt)}` : 'Zatím bez přenosu'}</div>
          {lock && <button className="btn" onClick={lockNow}><Icon name="zamek" size={18} />Zamknout</button>}
          {last?.backupPath && <button className="btn" disabled={locked} onClick={() => leave(() => countOwnChanges(last.importedAt).then((n) => { setLost(n); setAsking(true); }).catch(onError))}>Vrátit poslední načtení</button>}
        </div>
      </aside>

      <main className="main" key={`${version}-${screen}`}>
        {error && <div className="notice bad row between" role="alert"><span style={{ whiteSpace: 'pre-line' }}>{error}</span><button className="btn" onClick={() => setError(null)}>Zavřít</button></div>}
        {notice && <div className="notice good" role="status" style={{ whiteSpace: 'pre-line' }}>{notice}</div>}
        {screen === 'import' ? (
          <Import
            key={files[0]?.id ?? 0}
            path={files[0]?.path ?? null}
            position={files.length > 0 && batch > 1 ? `Soubor ${batch - files.length + 1} z ${batch}` : null}
            more={files.length > 1}
            onPick={(p) => { setFiles((f) => f.slice(1)); setBatch((n) => Math.max(0, n - 1)); addFiles([p]); }}
            onCancel={(all) => { void refresh().catch(onError); nextFile(all); }}
            onDone={(p, plan) => {
              const c = plan.counts;
              // Ukázat měsíc, ze kterého data jsou (nejnovější zápis).
              const newest = (p.records.day_work_records ?? []).map((r) => String(r.data.date)).filter((d) => d <= todayIso()).sort().pop();
              if (newest) setDate(newest);
              const text = `${p.manifest.person.name}: načteno. Nové: ${c.add}, změněné: ${c.take}, smazané: ${c.delete}${c.conflict ? `, vybrané rozdíly: ${c.conflict}` : ''}.${newest ? ` Zobrazen je ${monthLabel(Number(newest.slice(0, 4)), Number(newest.slice(5, 7))).toLowerCase()}.` : ''}${p.manifest.sideIncomes && !sideIncome ? ' Přišly i příležitostné příjmy, zobrazíš je v Nastavení.' : ''}`;
              setNotice((n) => (n ? `${n}\n${text}` : text));
              setPreference('osoba', p.manifest.person.uuid).then(refresh).catch(onError);
              nextFile();
            }}
          />
        ) : !ready ? null : screen === 'settings' ? (
          <Settings lock={lock} renew={renew} hasProfile={profile !== null} onSideIncome={setSideIncome} onLock={setLock} onRenewed={() => setRenew(false)} onLockNow={lockNow} />
        ) : !profile ? (
          <div className="empty">
            <h1 className="cd">Zatím tu nic není</h1>
            <p style={{ color: '#C9C5B9', fontSize: 16 }}>V telefonu vytvoř balíček (Nastavení → Přenos do počítače) a načti ho tady. Data zůstanou jen v tomhle počítači.</p>
            <button className="btn p" onClick={() => go('import')}><Icon name="nacist" size={18} />Načíst z telefonu</button>
          </div>
        ) : screen === 'day' ? (
          <Day date={date} profile={profile} onDate={(d) => leave(() => setDate(d))} focus={dayFrom?.focus ?? null} backLabel={dayFrom ? 'Zpět do zakázky' : 'Zpět na přehled'} onBack={() => go(dayFrom ? 'orders' : 'overview')} onError={onError} onUnsaved={onUnsaved} />
        ) : screen === 'orders' ? (
          <Orders view={orderView} onView={setOrderView} onDay={(d, focus) => { setDate(d); go('day'); setDayFrom({ focus }); }} onInvoice={(orderId) => { setInvoiceView({ kind: 'edit', orderId }); go('invoices'); }} onReport={(orderId) => { setReportOrder(orderId); go('reports'); }} onError={onError} />
        ) : screen === 'invoices' ? (
          <Invoices view={invoiceView} onView={(v) => leave(() => setInvoiceView(v))} onUnsaved={onUnsaved} onSend={() => go('send')} onError={onError} />
        ) : screen === 'reports' ? (
          <Reports key={reportOrder ?? 0} orderId={reportOrder} onError={onError} />
        ) : screen === 'income' && sideIncome ? (
          <SideIncomes key={profile.id} profile={profile} onError={onError} />
        ) : screen === 'send' ? (
          <Send profile={profile} onDone={() => go('overview')} />
        ) : screen === 'changes' ? (
          <Changes onDay={(d) => { setDate(d); go('day'); }} onError={onError} />
        ) : (
          <Overview date={date} profile={profile} profiles={profiles} onDate={setDate} onOpenDay={() => go('day')} onProfile={(id) => switchProfile(id).catch(onError)} onError={onError} />
        )}
      </main>

      {dragging && (
        <div className="drop"><div className="cd"><Icon name="nacist" size={56} />Pusť soubor pro načtení z telefonu</div></div>
      )}

      <AskHost />
      {leaving && (
        <div className="modal" role="dialog" aria-modal="true" aria-labelledby="rozdelane">
          <div>
            <h2 className="cd" id="rozdelane">Máš neuložené úpravy</h2>
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button className="btn" autoFocus onClick={() => { setLeaving(null); setFiles([]); setBatch(0); }}>Zpět k úpravám</button>
              <button className="btn" onClick={() => { unsaved.current = null; setLeaving(null); leaving.go(); }}>Zahodit</button>
              <button className="btn p" onClick={async () => {
                const ok = await unsaved.current?.save() ?? true;
                setLeaving(null);
                if (ok) { unsaved.current = null; leaving.go(); }
                else { setFiles([]); setBatch(0); }
              }}>Uložit</button>
            </div>
          </div>
        </div>
      )}

      {asking && last && (
        <div className="modal" role="dialog" aria-modal="true" aria-labelledby="vratit">
          <div>
            <h2 className="cd" id="vratit">Vrátit poslední načtení?</h2>
            <p>Data ({profile?.name}) se vrátí do stavu před načtením {whenText(last.importedAt)}. Z telefonu je můžeš kdykoli načíst znovu.</p>
            {lost > 0 && <p className="red">Úpravy udělané od té doby na tomhle počítači se ztratí (záznamů: {lost}). Které to jsou, ukazuje Záznam změn.</p>}
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button className="btn" onClick={() => setAsking(false)} disabled={busy} autoFocus>Nechat</button>
              <button className="btn p" onClick={undo} disabled={busy}>{busy ? 'Vracím…' : 'Vrátit načtení'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
    {lock && closed && (
      <LockScreen config={lock} auto={closed === 'start'} note={closedNote} onUnlock={(how) => {
        setClosed(null);
        if (how !== 'code') return;
        setRenew(true);
        go('settings');
      }} />
    )}
    </>
  );
}
