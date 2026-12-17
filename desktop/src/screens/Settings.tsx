// Nastavení: zámek appky, zakázky a faktury, příležitostné příjmy.

import { useEffect, useState } from 'react';

import { getSettings, updateSettings } from '../../../packages/core/db';
import { NumberField } from '../fields';
import { saveLock, type LockConfig } from '../lock';
import LockPanel from '../LockPanel';
import { Toggle } from '../PdfPreview';
import { message } from '../ui';

interface Props {
  lock: LockConfig | null;
  renew: boolean; // odemčeno záchranným kódem, chce to nové heslo
  hasProfile: boolean;
  onLock(config: LockConfig | null): void;
  onRenewed(): void;
  onLockNow(): void;
  onSideIncome(on: boolean): void;
}

export default function Settings({ lock, renew, hasProfile, onLock, onRenewed, onLockNow, onSideIncome }: Props) {
  const [sideIncome, setSideIncome] = useState<boolean | null>(null);
  const [orders, setOrders] = useState<{ markup: number | null; split: boolean } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (hasProfile) getSettings().then((s) => {
      setSideIncome(s.sideIncomeEnabled);
      setOrders({ markup: s.purchaseMarkupPct, split: s.invoicePurchasesSplit });
    }).catch((e) => setProblem(message(e)));
  }, [hasProfile]);

  const toggle = async (on: boolean) => {
    try {
      await updateSettings({ sideIncomeEnabled: on });
      setSideIncome(on);
      onSideIncome(on);
    } catch (e) {
      setProblem(message(e));
    }
  };

  const saveOrders = (next: { markup: number | null; split: boolean }) => {
    setOrders(next);
    updateSettings({ purchaseMarkupPct: next.markup ?? 0, invoicePurchasesSplit: next.split }).catch((e) => setProblem(message(e)));
  };

  return (
    <>
      <h1 className="cd">Nastavení</h1>
      {problem && <div className="notice bad" role="alert">{problem}</div>}
      <LockPanel
        title="Zámek appky" text="Chrání před zvědavýma očima, když odejdeš od počítače. Data na disku nešifruje." never="jen při spuštění"
        lock={lock} renew={renew} onRenewed={onRenewed} onLockNow={onLockNow}
        onSave={async (config) => {
          await saveLock(config);
          onLock(config);
        }}
      />
      {orders && (
        <section className="panel stack" style={{ gap: 14, maxWidth: 720 }}>
          <h2 className="cd">Nákupy v zakázkách</h2>
          <p className="soft">Platí pro nové nákupy a faktury, dosavadní se nezmění.</p>
          <label className="f">Výchozí přirážka k nákupu <NumberField label="Výchozí přirážka k nákupu v procentech" value={orders.markup} onChange={(markup) => saveOrders({ ...orders, markup })} /> %</label>
          <Toggle label="Na faktuře rozepsat po nákupech" hint={orders.split ? 'Každý nákup je samostatná položka' : 'Všechny nákupy jsou jedna položka „Materiál a nákupy“'} value={orders.split} onChange={(split) => saveOrders({ ...orders, split })} />
        </section>
      )}
      {sideIncome !== null && (
        <section className="panel stack" style={{ gap: 14, maxWidth: 720 }}>
          <h2 className="cd">Příležitostné příjmy</h2>
          <p className="soft">Evidence stranou od živnosti, s vlastním zámkem. Vypnutím se jen skryje, záznamy zůstanou.</p>
          <Toggle label="Zobrazit v menu" value={sideIncome} onChange={(on) => void toggle(on)} />
        </section>
      )}
    </>
  );
}
