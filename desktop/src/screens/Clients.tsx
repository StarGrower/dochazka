// Odběratelé: seznam, úprava, smazání (vystavené faktury mají svůj snímek).

import { useCallback, useEffect, useState } from 'react';

import { deleteClient, listClients, saveClient } from '../../../packages/core/orders';
import type { Client } from '../../../packages/core/types';
import ClientForm from '../ClientForm';
import { ask, Modal } from '../dialog';
import { Icon } from '../ui';

const EMPTY = { id: null as number | null, name: '', ico: '', dic: '', address: '', note: '' };

export default function Clients({ onBack, onError }: { onBack(): void; onError(e: unknown): void }) {
  const [items, setItems] = useState<Client[] | null>(null);
  const [edit, setEdit] = useState<typeof EMPTY | null>(null);
  const load = useCallback(() => listClients().then(setItems).catch(onError), [onError]);
  useEffect(() => void load(), [load]);
  const close = useCallback(() => setEdit(null), []);

  const save = async () => {
    if (!edit) return;
    await saveClient({ ...edit, name: edit.name.trim(), note: edit.note.trim() });
    setEdit(null);
    await load();
  };
  const remove = async () => {
    if (!edit?.id || !(await ask({ title: `Smazat odběratele ${edit.name}?`, text: 'Zakázky a vystavené faktury zůstanou.', yes: 'Smazat' }))) return;
    await deleteClient(edit.id);
    setEdit(null);
    await load();
  };

  return (
    <>
      <header className="row between">
        <div className="row"><button className="btn sq" aria-label="Zpět" onClick={onBack}><Icon name="vlevo" size={18} /></button><h1 className="cd">Odběratelé</h1></div>
        <button className="btn p" onClick={() => setEdit(EMPTY)}>+ Nový odběratel</button>
      </header>
      {items?.length === 0 && <div className="muted">Zatím žádný odběratel.</div>}
      {!!items?.length && (
        <table className="table">
          <thead><tr><th>Název</th><th>IČO</th><th>DIČ</th><th>Adresa</th></tr></thead>
          <tbody>
            {items.map((c) => (
              <tr key={c.id} onClick={() => setEdit(c)}>
                <td><button className="cellbtn">{c.name}</button></td><td>{c.ico}</td><td>{c.dic}</td><td className="muted">{c.address}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {edit && (
        <Modal wide title={edit.id ? 'Upravit odběratele' : 'Nový odběratel'} onClose={close} actions={
          <>
            {edit.id && <button className="link red" style={{ marginRight: 'auto' }} onClick={() => remove().catch(onError)}>Smazat odběratele</button>}
            <button className="btn" onClick={close}>Zrušit</button>
            <button className="btn p" disabled={!edit.name.trim()} onClick={() => save().catch(onError)}>Uložit</button>
          </>
        }>
          <ClientForm value={edit} onChange={(patch) => setEdit((e) => e && { ...e, ...patch })} />
          <div className="form"><label>Poznámka</label><input className="input" aria-label="Poznámka" value={edit.note} onChange={(e) => setEdit({ ...edit, note: e.target.value })} /></div>
        </Modal>
      )}
    </>
  );
}
