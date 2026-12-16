// Nová / upravit zakázku.

import { useCallback, useEffect, useState } from 'react';

import { todayIso } from '../../../packages/core/format';
import { deleteOrder, earlierWorkOnPlaces, getOrder, listClients, resolveEarlierWork, saveClient, saveOrder, workPlaces, type OrderFields } from '../../../packages/core/orders';
import type { Client, OrderPriceMode, OrderStatus, Place } from '../../../packages/core/types';
import ClientForm from '../ClientForm';
import { ask, Modal } from '../dialog';
import { NumberField, Select, type Option } from '../fields';
import { ORDER_STATUS } from './Orders';

const PRICE: [OrderPriceMode, string, string][] = [
  ['rates', 'Podle ceníku', 'K fakturaci podle sazeb uložených u zápisů a km.'],
  ['fixed', 'Pevná cena', 'K fakturaci pevná cena; rozpis podle ceníku jen pro kontrolu.'],
  ['budget', 'Rozpočet', 'K fakturaci podle ceníku, hlídá se čerpání a upozorní při 90 %.'],
];
const NEW_CLIENT = { name: '', ico: '', dic: '', address: '', note: '' };

export default function OrderEdit({ orderId, onClose, onSaved, onDeleted, onError }: { orderId: number | null; onClose(): void; onSaved(id: number): void; onDeleted(): void; onError(e: unknown): void }) {
  const [form, setForm] = useState<OrderFields | null>(null);
  const [before, setBefore] = useState<number[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [places, setPlaces] = useState<Place[]>([]);
  const [client, setClient] = useState<Omit<Client, 'id'> | null>(null); // zakládá se nový
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      setClients(await listClients());
      setPlaces(await workPlaces());
      const o = orderId ? await getOrder(orderId) : null;
      setBefore(o?.placeIds ?? []);
      setForm(o ?? { name: '', clientId: null, status: 'running', priceMode: 'rates', fixedPriceKc: null, budgetKc: null, dateFrom: todayIso(), dateTo: null, note: '', placeIds: [] });
    })().catch(onError);
  }, [orderId, onError]);
  const close = useCallback(() => onClose(), [onClose]);
  if (!form) return null;
  const set = (patch: Partial<OrderFields>) => setForm({ ...form, ...patch });
  const amount = form.priceMode === 'fixed' ? form.fixedPriceKc : form.budgetKc;

  const save = async () => {
    if (!form.name.trim()) return setProblem('Zadej název zakázky.');
    if (form.dateFrom && form.dateTo && form.dateTo < form.dateFrom) return setProblem('Konec období je před začátkem.');
    if (form.priceMode !== 'rates' && amount === null) return setProblem(form.priceMode === 'fixed' ? 'Zadej pevnou cenu.' : 'Zadej rozpočet.');
    setBusy(true);
    const clientId = client?.name.trim() ? await saveClient({ ...client, name: client.name.trim() }) : form.clientId;
    const id = await saveOrder(orderId, {
      ...form, clientId, name: form.name.trim(), note: form.note.trim(),
      fixedPriceKc: form.priceMode === 'fixed' ? amount : null, budgetKc: form.priceMode === 'budget' ? amount : null,
    });
    // Nově přidané místo: nabídnout dřívější práci, nic se nepřiřadí samo.
    const added = form.placeIds.filter((p) => !before.includes(p));
    const earlier = await earlierWorkOnPlaces(id, added);
    if (earlier.recordIds.length + earlier.tripIds.length > 0) {
      const parts = [earlier.recordIds.length && `zápisy: ${earlier.recordIds.length}`, earlier.tripIds.length && `přejezdy: ${earlier.tripIds.length}`].filter(Boolean);
      const yes = await ask({
        title: 'Přiřadit i dřívější práci?',
        text: `Na ${added.length > 1 ? 'přidaných místech' : 'přidaném místě'} už nějaká práce je (${parts.join(', ')}).${earlier.invoicedElsewhere ? ` Vyfakturované jinde (${earlier.invoicedElsewhere}) se nepřeřadí.` : ''}\n\nPoložky s ruční volbou jiné zakázky se nemění.`,
        yes: 'Přiřadit', no: 'Nechat bez zakázky',
      });
      await resolveEarlierWork(id, earlier, yes);
    }
    onSaved(id);
  };
  const remove = async () => {
    if (!orderId || !(await ask({ title: 'Smazat zakázku?', text: 'Zápisy zůstanou, jen přestanou patřit k zakázce. Vyfakturované zůstanou označené.', yes: 'Smazat' }))) return;
    await deleteOrder(orderId);
    onDeleted();
  };

  return (
    <Modal wide title={orderId ? 'Upravit zakázku' : 'Nová zakázka'} onClose={close} actions={
      <>
        {orderId && <button className="link red" style={{ marginRight: 'auto' }} onClick={() => remove().catch(onError)}>Smazat zakázku</button>}
        <button className="btn" onClick={close}>Zrušit</button>
        <button className="btn p" disabled={busy} onClick={() => save().catch((e) => { setBusy(false); onError(e); })}>Uložit</button>
      </>
    }>
      <div className="form">
        <label>Název</label>
        <input className="input" autoFocus aria-label="Název zakázky" value={form.name} onChange={(e) => set({ name: e.target.value })} />
        <label>Odběratel</label>
        <span className="f"><Select label="Odběratel" value={client ? 'novy' : String(form.clientId ?? '')} options={[['', 'Bez odběratele'], ...clients.map((c): Option => [String(c.id), c.name]), ['novy', '+ Nový odběratel…']]} onChange={(v) => {
          setClient(v === 'novy' ? NEW_CLIENT : null);
          if (v !== 'novy') set({ clientId: v ? Number(v) : null });
        }} /></span>
      </div>
      {client && <div className="card"><ClientForm value={client} onChange={(patch) => setClient((c) => c && { ...c, ...patch })} /></div>}
      <div className="form">
        <label>Místa</label>
        <div>
          <div className="row" style={{ gap: 8 }}>
            {places.map((p) => {
              const on = form.placeIds.includes(p.id);
              return <button key={p.id} className={`chip ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => set({ placeIds: on ? form.placeIds.filter((x) => x !== p.id) : [...form.placeIds, p.id] })}>{p.name}</button>;
            })}
          </div>
          <div className="muted small" style={{ marginTop: 6 }}>{places.length ? 'Zápisy a přejezdy na těchto místech v období zakázky se přiřadí samy.' : 'Žádná pracovní místa. Přidávají se v telefonu.'}</div>
        </div>
        <label>Období</label>
        <span className="f">
          <input type="date" style={{ width: 150 }} aria-label="Období od" value={form.dateFrom ?? ''} onChange={(e) => set({ dateFrom: e.target.value || null })} /> – <input type="date" style={{ width: 150 }} aria-label="Období do" value={form.dateTo ?? ''} onChange={(e) => set({ dateTo: e.target.value || null })} />
          {!form.dateTo && 'dosud'}
        </span>
        <label>Stav</label>
        <span className="f"><Select label="Stav" value={form.status} options={Object.entries(ORDER_STATUS) as Option[]} onChange={(v) => set({ status: v as OrderStatus })} /></span>
        <label>Cena</label>
        <div>
          <span className="f">
            <Select label="Cena" value={form.priceMode} options={PRICE.map(([k, t]): Option => [k, t])} onChange={(v) => set({ priceMode: v as OrderPriceMode })} />
            {form.priceMode !== 'rates' && <><NumberField className="num wide" label="Částka" value={amount} onChange={(v) => set(form.priceMode === 'fixed' ? { fixedPriceKc: v } : { budgetKc: v })} /> Kč</>}
          </span>
          <div className="muted small" style={{ marginTop: 6 }}>{PRICE.find(([k]) => k === form.priceMode)![2]}</div>
        </div>
        <label>Poznámka</label>
        <textarea className="area" rows={2} aria-label="Poznámka" value={form.note} onChange={(e) => set({ note: e.target.value })} />
      </div>
      {problem && <div className="small red" role="alert">{problem}</div>}
    </Modal>
  );
}
