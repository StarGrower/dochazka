// Přidání nepřiřazené práce do zakázky: zápisy, přejezdy a výdaje smazaných
// zakázek. Vyfakturované se nenabízejí.

import { useEffect, useState } from 'react';

import { listPlaces } from '../../../packages/core/db';
import { formatKc, formatNumberCs, formatQuantity, todayIso, toIsoDate } from '../../../packages/core/format';
import { EXPENSE_LABEL } from '../../../packages/core/orderReport';
import { customItemKc, customItemQuantity } from '../../../packages/core/orderStats';
import { assignToOrder, getOrder, listOrphanExpenses, listOrphanItems, listPeople, listUnassignedRecords, listUnassignedTrips } from '../../../packages/core/orders';
import type { Order } from '../../../packages/core/types';
import { ask } from '../dialog';
import { Select, type Option } from '../fields';
import { Icon } from '../ui';

interface Item {
  key: string;
  date: string;
  kind: 'Práce' | 'Přejezd' | 'Výdaj' | 'Položka';
  text: string;
  place: string;
  places: string[]; // pro filtr
  person: string;
  value: string;
  manualNone: boolean;
}
const cz = (iso: string) => `${Number(iso.slice(8, 10))}. ${Number(iso.slice(5, 7))}. ${iso.slice(0, 4)}`;

export default function OrderAssign({ orderId, onDone, onError }: { orderId: number; onDone(): void; onError(e: unknown): void }) {
  const [order, setOrder] = useState<Order | null>(null);
  const [items, setItems] = useState<Item[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [kind, setKind] = useState('');
  const [period, setPeriod] = useState('');
  const [place, setPlace] = useState('');
  const [person, setPerson] = useState('');

  useEffect(() => {
    (async () => {
      const [o, records, trips, expenses, custom, places, people] = await Promise.all([getOrder(orderId), listUnassignedRecords(), listUnassignedTrips(), listOrphanExpenses(), listOrphanItems(), listPlaces(true), listPeople(true)]);
      const placeName = (id: number | null) => (id === null ? 'bez místa' : places.find((p) => p.id === id)?.name ?? 'smazané místo');
      const personName = (id: number) => people.find((p) => p.id === id)?.name ?? '?';
      setOrder(o);
      if (o && (o.dateFrom || o.dateTo)) setPeriod('zakazka');
      setItems([
        ...records.map((r): Item => ({ key: `r${r.id}`, date: r.date, kind: 'Práce', text: `${r.categoryName} ${formatQuantity(r.quantity, r.unit)}${r.manualNone ? ' (ručně bez zakázky)' : ''}`, place: placeName(r.placeId), places: [placeName(r.placeId)], person: personName(r.workerId), value: formatKc(r.amountKc), manualNone: r.manualNone })),
        ...trips.map((t): Item => ({ key: `t${t.id}`, date: toIsoDate(new Date(t.startAt)), kind: 'Přejezd', text: `${formatNumberCs(Math.round(t.km * 10) / 10)} km`, place: `${t.fromText || placeName(t.fromPlaceId)} → ${t.toText || placeName(t.toPlaceId)}`, places: [placeName(t.fromPlaceId), placeName(t.toPlaceId)], person: personName(t.driverId) + (t.isPrivate ? ' · zatím soukromá' : ''), value: '', manualNone: false })),
        ...expenses.map((e): Item => ({ key: `e${e.id}`, date: e.date, kind: 'Výdaj', text: `${EXPENSE_LABEL[e.category]} ${e.description}`, place: `ze smazané zakázky ${e.orderName}`, places: [], person: '', value: formatKc(e.amountKc), manualNone: false })),
        ...custom.map((i): Item => ({ key: `p${i.id}`, date: i.date ?? '', kind: 'Položka', text: `${i.description} ${customItemQuantity(i)}`, place: `ze smazané zakázky ${i.orderName}`, places: [], person: '', value: formatKc(customItemKc(i)), manualNone: false })),
      ].sort((a, b) => b.date.localeCompare(a.date)));
    })().catch(onError);
  }, [orderId, onError]);

  if (!order || !items) return null;
  const month = (shift: number) => {
    const [y, m] = todayIso().split('-').map(Number);
    return toIsoDate(new Date(y, m - 1 + shift, 1)).slice(0, 7);
  };
  const inPeriod = (d: string) =>
    period === 'zakazka' ? !d || (d >= (order.dateFrom ?? '') && d <= (order.dateTo ?? '9999')) : period === 'tento' ? d.startsWith(month(0)) : period === 'minuly' ? d.startsWith(month(-1)) : true;
  const visible = items.filter((i) => (!kind || i.kind === kind) && inPeriod(i.date) && (!place || i.places.includes(place)) && (!person || i.person === person));
  const all = visible.length > 0 && visible.every((i) => selected.has(i.key));
  const options = (values: string[], any: string): Option[] => [['', any], ...[...new Set(values)].filter(Boolean).sort((a, b) => a.localeCompare(b, 'cs')).map((v): Option => [v, v])];
  const toggle = (keys: string[], on: boolean) => setSelected((s) => {
    const n = new Set(s);
    for (const k of keys) if (on) n.add(k); else n.delete(k);
    return n;
  });

  const assign = async () => {
    const chosen = items.filter((i) => selected.has(i.key));
    const manual = chosen.filter((i) => i.manualNone).length;
    if (manual > 0 && !(await ask({ title: 'Přiřadit i ručně vyřazené?', text: `Vybrané položky s ručně nastaveným „bez zakázky“: ${manual}.`, yes: 'Přiřadit' }))) return;
    const ids = (p: string) => chosen.filter((i) => i.key.startsWith(p)).map((i) => Number(i.key.slice(1)));
    await assignToOrder(orderId, { recordIds: ids('r'), tripIds: ids('t'), expenseIds: ids('e'), itemIds: ids('p') });
    onDone();
  };

  return (
    <>
      <header className="row between">
        <div className="row">
          <button className="btn sq" aria-label="Zpět na zakázku" onClick={onDone}><Icon name="vlevo" size={18} /></button>
          <div><h1 className="cd" style={{ fontSize: 40 }}>Nepřiřazená práce</h1><div className="muted" style={{ fontSize: 14, marginTop: 4 }}>Do zakázky {order.name}</div></div>
        </div>
        <button className="btn p" disabled={selected.size === 0} onClick={() => assign().catch(onError)}>Přiřadit k zakázce ({selected.size})</button>
      </header>
      <div className="row">
        <label className="f">Co <Select label="Co" value={kind} options={options(items.map((i) => i.kind), 'Vše')} onChange={setKind} /></label>
        <label className="f">Období <Select label="Období" value={period} options={[...(order.dateFrom || order.dateTo ? [['zakazka', 'Období zakázky'] as Option] : []), ['tento', 'Tento měsíc'], ['minuly', 'Minulý měsíc'], ['', 'Vše']]} onChange={setPeriod} /></label>
        <label className="f">Místo <Select label="Místo" value={place} options={options(items.flatMap((i) => i.places), 'Všechna')} onChange={setPlace} /></label>
        <label className="f">Pracovník <Select label="Pracovník" value={person} options={options(items.map((i) => i.person), 'Všichni')} onChange={setPerson} /></label>
      </div>
      {visible.length === 0 ? <div className="muted">V tomhle výběru není nic nepřiřazeného.</div> : (
        <table className="table">
          <thead><tr>
            <th style={{ width: 44 }}><input type="checkbox" className="check" aria-label="Vybrat vše v seznamu" checked={all} onChange={(e) => toggle(visible.map((i) => i.key), e.target.checked)} /></th>
            <th>Datum</th><th>Co</th><th>Popis</th><th>Místo</th><th>Pracovník</th><th className="r">Částka</th>
          </tr></thead>
          <tbody>
            {visible.map((i) => (
              <tr key={i.key} onClick={() => toggle([i.key], !selected.has(i.key))}>
                <td><input type="checkbox" className="check" aria-label={`Vybrat ${i.kind} ${cz(i.date)}`} checked={selected.has(i.key)} onClick={(e) => e.stopPropagation()} onChange={(e) => toggle([i.key], e.target.checked)} /></td>
                <td>{i.date && cz(i.date)}</td><td className="soft">{i.kind}</td><td><b>{i.text}</b></td><td className="soft">{i.place}</td><td className="soft">{i.person}</td><td className="r">{i.value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
