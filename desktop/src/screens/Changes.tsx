// Záznam změn za všechny dny, zakázky, faktury i nastavení.

import { useEffect, useState } from 'react';

import { listChanges, type ChangeEntry } from '../../../packages/core/changeLog';
import ChangeList from '../ChangeList';

const PAGE = 100;

export default function Changes({ onDay, onError }: { onDay(date: string): void; onError(e: unknown): void }) {
  const [items, setItems] = useState<ChangeEntry[] | null>(null);
  const [more, setMore] = useState(false);

  const load = async (offset: number) => {
    const next = await listChanges({ limit: PAGE, offset });
    setItems((old) => [...(offset > 0 ? old ?? [] : []), ...next]);
    setMore(next.length === PAGE);
  };
  useEffect(() => {
    load(0).catch(onError);
  }, [onError]);

  return (
    <>
      <header>
        <h1 className="cd">Záznam změn</h1>
        <div className="muted" style={{ marginTop: 6 }}>Co kdo upravil a jaká byla předchozí hodnota. Záznam nejde měnit ani mazat a přenáší se mezi telefonem a počítačem.</div>
      </header>
      {items?.length === 0 && <div className="muted">Zatím žádná změna. Zapisují se úpravy od téhle verze appky dál.</div>}
      {items && <ChangeList items={items} showDay onDay={onDay} />}
      {more && <div><button className="btn" onClick={() => load(items?.length ?? 0).catch(onError)}>Starší změny</button></div>}
    </>
  );
}
