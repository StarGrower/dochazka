// Poslat do telefonu: zašifrovaný balíček se vším, co je na počítači, a
// volitelně předání vystavování faktur.

import { useEffect, useState } from 'react';

import { safeFileName, todayIso } from '../../../packages/core/format';
import { getSettings } from '../../../packages/core/db';
import { getIssuer, type IssuerState } from '../../../packages/core/issuer';
import { buildPackage, confirmHandOver } from '../../../packages/core/transferData';
import { MIN_PASSWORD_LENGTH, normalizePassword, packToZip, summaryText } from '../../../packages/core/transferFormat';
import { seal } from '../crypto';
import { rememberPassword, savedPasswords } from '../importFlow';
import { pickSave, showFile, writeFile } from '../platform';
import type { Profile } from '../profiles';
import { Icon, message } from '../ui';

// Bez znaků, které se pletou (l/1, o/0).
function suggest(): string {
  const letters = 'abcdefghjkmnpqrstuvwxyz23456789';
  const random = crypto.getRandomValues(new Uint32Array(16));
  return [0, 4, 8, 12].map((i) => [...random.slice(i, i + 4)].map((n) => letters[n % letters.length]).join('')).join('-');
}

export default function Send({ profile, onDone }: { profile: Profile; onDone(): void }) {
  const [saved, setSaved] = useState<string | null | undefined>(undefined); // undefined = ještě se čte
  const [issuer, setIssuer] = useState<IssuerState | null>(null);
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [visible, setVisible] = useState(false);
  const [handOver, setHandOver] = useState(false);
  const [hasIncomes, setHasIncomes] = useState(false); // sekce je zapnutá
  const [sideIncomes, setSideIncomes] = useState(false); // vždy znovu vypnuté
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ path: string; text: string; handOver: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    savedPasswords().then((list) => setSaved(list[0] ?? null)).catch((e) => setError(message(e)));
    getSettings().then((s) => setHasIncomes(s.sideIncomeEnabled)).catch((e) => setError(message(e)));
    getIssuer().then(setIssuer).catch((e) => setError(message(e)));
  }, []);

  const clean = normalizePassword(password);
  const problem = saved ? null : clean.length < MIN_PASSWORD_LENGTH ? (clean ? `Ještě ${MIN_PASSWORD_LENGTH - clean.length} zn.` : '') : clean !== normalizePassword(repeat) ? (repeat ? 'Hesla se neshodují.' : '') : null;

  const send = async () => {
    setError(null);
    setBusy(true);
    try {
      const path = await pickSave(`Dochazka_${safeFileName(profile.name) || 'Ja'}_${todayIso()}_z-pocitace.dprenos`);
      if (path) {
        const pack = await buildPackage({ scope: { kind: 'all' }, noLocations: false, handOver, sideIncomes });
        await writeFile(path, await seal(packToZip(pack), saved ?? clean));
        await confirmHandOver(pack);
        if (!saved) await rememberPassword(clean);
        setDone({ path, text: summaryText(pack.manifest), handOver });
      }
    } catch (e) {
      setError(`Soubor se nevytvořil. ${message(e)}`);
    }
    setBusy(false);
  };

  return (
    <>
      <header className="stack" style={{ gap: 6 }}>
        <h1 className="cd">Poslat do telefonu</h1>
        <p style={{ color: '#C9C5B9', fontSize: 16 }}>Vytvoří zašifrovaný soubor se všemi daty ({profile.name}). V telefonu se před načtením ukáže, co se změní.</p>
      </header>
      {error && <div className="notice bad" role="alert">{error}</div>}

      {done ? (
        <div className="panel stack" style={{ gap: 14, alignItems: 'flex-start' }}>
          <b className="green row" style={{ gap: 8, fontSize: 17 }}><Icon name="ok" size={20} />Soubor je uložený</b>
          <div className="soft">{done.path}</div>
          <div className="muted small">{done.text}</div>
          <p><b>V telefonu:</b> pošli si soubor do telefonu (iCloud Drive, e-mail nebo kabel), klepni na něj v Souborech a zvol Docházka. Nebo Nastavení → Přenos do počítače → Načíst z počítače.</p>
          <p className="muted">Telefon musí mít nejnovější verzi appky, starší tenhle soubor odmítne.</p>
          {done.handOver && <div className="notice">Faktury teď tady vystavit nejde. Telefon začne vystavovat, až soubor načte.</div>}
          <div className="row">
            <button className="btn p" autoFocus onClick={() => showFile(done.path).catch((e) => setError(message(e)))}>Ukázat ve složce</button>
            <button className="btn" onClick={onDone}>Hotovo</button>
          </div>
        </div>
      ) : (
        <>
          <div className="panel stack" style={{ gap: 14 }}>
            <h2 className="cd">Heslo pro přenos</h2>
            {saved ? (
              <div className="row"><span className="green row" style={{ gap: 6 }}><Icon name="ok" size={18} />Použije se heslo uložené v tomhle počítači, stejné jako v telefonu.</span><button className="link" onClick={() => setSaved(null)}>Zadat jiné</button></div>
            ) : (
              <>
                <p className="muted">Zadej stejné heslo, jaké máš v telefonu pro přenos. Nejmíň {MIN_PASSWORD_LENGTH} znaků.</p>
                <div className="form" style={{ maxWidth: 520 }}>
                  <label>Heslo</label><input className="input" type={visible ? 'text' : 'password'} aria-label="Heslo" value={password} onChange={(e) => setPassword(e.target.value)} />
                  <label>Heslo znovu</label><input className="input" type={visible ? 'text' : 'password'} aria-label="Heslo znovu" value={repeat} onChange={(e) => setRepeat(e.target.value)} />
                </div>
                <div className="row">
                  <button className="btn" onClick={() => { const p = suggest(); setPassword(p); setRepeat(p); setVisible(true); }}>Vygenerovat</button>
                  <button className="btn" onClick={() => setVisible(!visible)}>{visible ? 'Skrýt' : 'Zobrazit'}</button>
                  {problem && <span className="small red">{problem}</span>}
                </div>
              </>
            )}
          </div>
          {issuer?.role === 'me' && (
            <label className="panel row" style={{ gap: 12, flexWrap: 'nowrap' }}>
              <input type="checkbox" className="check" checked={handOver} onChange={(e) => setHandOver(e.target.checked)} />
              <span><b>Předat vystavování faktur telefonu</b><br /><span className="muted small">Vystavuje vždy jen jedno zařízení, aby dvě faktury neměly stejné číslo. Počítač pak umí jen koncepty.</span></span>
            </label>
          )}
          {hasIncomes && (
            <label className="panel row" style={{ gap: 12, flexWrap: 'nowrap' }}>
              <input type="checkbox" className="check" checked={sideIncomes} onChange={(e) => setSideIncomes(e.target.checked)} />
              <span><b>Včetně příležitostných příjmů</b><br /><span className="muted small">Jen do tvého telefonu. Soubor pro někoho jiného s nimi nevytvářej.</span></span>
            </label>
          )}
          <div className="row"><button className="btn p" disabled={busy || saved === undefined || problem !== null} onClick={send}><Icon name="poslat" size={18} />{busy ? 'Vytvářím…' : 'Vytvořit soubor…'}</button></div>
        </>
      )}
    </>
  );
}
