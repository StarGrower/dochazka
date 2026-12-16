// Okno appky: postranní menu podle předlohy a přepínání obrazovek.

import { useCallback, useEffect, useState } from 'react';

import '../../packages/core/machines'; // napojí náklady na naftu do zakázek
import { monthLabel, todayIso } from '../../packages/core/format';
import { lastImport, type ImportLog } from '../../packages/core/transferImport';
import { undoLastImport } from './importFlow';
import { onOpenPackage, openedPackage } from './platform';
import { activate, activeProfile, getPreference, listProfiles, openShared, setPreference, type Profile } from './profiles';
import Day from './screens/Day';
import Import from './screens/Import';
import Overview from './screens/Overview';
import { Icon, Logo, message, whenText } from './ui';

type Screen = 'overview' | 'day' | 'import';

const LATER = ['zakazky', 'faktury', 'vykazy', 'stroje', 'lide'] as const;
const LATER_LABEL = { zakazky: 'Zakázky', faktury: 'Faktury', vykazy: 'Výkazy', stroje: 'Stroje', lide: 'Lidé' };

export default function App() {
  const [ready, setReady] = useState(false);
  const [screen, setScreen] = useState<Screen>('overview');
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const [last, setLast] = useState<ImportLog | null>(null);
  const [date, setDate] = useState(todayIso);
  const [path, setPath] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0); // po načtení / vrácení překreslit

  const onError = useCallback((e: unknown) => setError(message(e)), []);

  const refresh = useCallback(async () => {
    setProfiles(await listProfiles());
    const id = activeProfile();
    setCurrent(id);
    setLast(id ? await lastImport() : null);
    setVersion((v) => v + 1);
  }, []);

  const openPackage = useCallback((file: string) => {
    setNotice(null);
    setPath(file);
    setScreen('import');
  }, []);

  useEffect(() => {
    (async () => {
      await openShared();
      const list = await listProfiles();
      const wanted = await getPreference('osoba');
      const first = list.find((p) => p.id === wanted) ?? list[0];
      if (first) await activate(first.id);
      await refresh();
      const file = await openedPackage();
      if (file) openPackage(file);
    })()
      .catch(onError)
      .finally(() => setReady(true));
    const off = onOpenPackage(openPackage);
    return () => {
      void off.then((f) => f());
    };
  }, [refresh, openPackage, onError]);

  const switchProfile = async (id: string) => {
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
  const go = (s: Screen) => {
    setNotice(null);
    setScreen(s);
  };
  // Během načítání se nejde proklikat jinam, náhled má otevřenou databázi osoby z balíčku.
  const locked = screen === 'import';

  return (
    <div className="app">
      <aside className="side">
        <Logo />
        <nav className="nav">
          <button className={screen === 'overview' ? 'on' : ''} disabled={locked} onClick={() => go('overview')}><Icon name="prehled" />Přehled</button>
          <button className={screen === 'day' ? 'on' : ''} disabled={locked || !profile} onClick={() => go('day')}><Icon name="dny" />Dny a docházka</button>
          {LATER.map((k) => <button key={k} disabled title="Přibude v další etapě"><Icon name={k} />{LATER_LABEL[k]}</button>)}
        </nav>
        <div className="bottom">
          <button className="btn p" disabled={locked || !ready} onClick={() => { setPath(null); go('import'); }}><Icon name="nacist" size={18} />Načíst z telefonu</button>
          <button className="btn" disabled title="Přibude v další etapě"><Icon name="poslat" size={18} />Poslat do telefonu</button>
          <div className="muted small" style={{ padding: '4px 6px' }}>{last ? `Poslední přenos: ${whenText(last.importedAt)}` : 'Zatím bez přenosu'}</div>
          {last?.backupPath && <button className="btn" disabled={locked} onClick={() => setAsking(true)}>Vrátit poslední načtení</button>}
        </div>
      </aside>

      <main className="main" key={`${version}-${screen}`}>
        {error && <div className="notice bad row between" role="alert"><span>{error}</span><button className="btn" onClick={() => setError(null)}>Zavřít</button></div>}
        {notice && <div className="notice good" role="status">{notice}</div>}
        {screen === 'import' ? (
          <Import
            path={path}
            onCancel={() => { void refresh().catch(onError); setScreen('overview'); }}
            onDone={(p, plan) => {
              const c = plan.counts;
              // Ukázat měsíc, ze kterého data jsou (nejnovější zápis).
              const newest = (p.records.day_work_records ?? []).map((r) => String(r.data.date)).filter((d) => d <= todayIso()).sort().pop();
              if (newest) setDate(newest);
              setNotice(`Načteno. Nové: ${c.add}, změněné: ${c.take}, smazané: ${c.delete}${c.conflict ? `, vybrané rozdíly: ${c.conflict}` : ''}.${newest ? ` Zobrazen je ${monthLabel(Number(newest.slice(0, 4)), Number(newest.slice(5, 7))).toLowerCase()}.` : ''}`);
              setPreference('osoba', p.manifest.person.uuid).then(refresh).catch(onError);
              setScreen('overview');
            }}
          />
        ) : !ready ? null : !profile ? (
          <div className="empty">
            <h1 className="cd">Zatím tu nic není</h1>
            <p style={{ color: '#C9C5B9', fontSize: 16 }}>V telefonu vytvoř balíček (Nastavení → Přenos do počítače) a načti ho tady. Data zůstanou jen v tomhle počítači.</p>
            <button className="btn p" onClick={() => { setPath(null); go('import'); }}><Icon name="nacist" size={18} />Načíst z telefonu</button>
          </div>
        ) : screen === 'day' ? (
          <Day date={date} profile={profile} onDate={setDate} onBack={() => go('overview')} onError={onError} />
        ) : (
          <Overview date={date} profile={profile} profiles={profiles} onDate={setDate} onOpenDay={() => go('day')} onProfile={(id) => switchProfile(id).catch(onError)} onError={onError} />
        )}
      </main>

      {asking && last && (
        <div className="modal" role="dialog" aria-modal="true" aria-labelledby="vratit">
          <div>
            <h2 className="cd" id="vratit">Vrátit poslední načtení?</h2>
            <p>Data ({profile?.name}) se vrátí do stavu před načtením {whenText(last.importedAt)}. Z telefonu je můžeš kdykoli načíst znovu.</p>
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button className="btn" onClick={() => setAsking(false)} disabled={busy} autoFocus>Nechat</button>
              <button className="btn p" onClick={undo} disabled={busy}>{busy ? 'Vracím…' : 'Vrátit načtení'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
