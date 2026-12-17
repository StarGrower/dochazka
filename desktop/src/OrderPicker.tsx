// Výběr zakázek do výkazu: filtr odběratele a stavu, zaškrtávání, Vybrat vše.
// Vybrané zůstávají i po změně filtru (proto je u nich počet).

import { useState } from 'react';

import { filterOrders, orderFilterChoices, toggleAll, type OrderFilter } from '../../packages/core/ordersReport';
import type { Order, OrderStatus } from '../../packages/core/types';
import { Select } from './fields';
import { ORDER_STATUS, StatusBadge } from './screens/Orders';

export default function OrderPicker({ orders, selected, onChange }: { orders: Order[]; selected: number[]; onChange(next: number[]): void }) {
  const [filter, setFilter] = useState<OrderFilter>({ clientId: null, status: null });
  if (orders.length === 0) return <div className="muted">Zatím nemáš žádnou zakázku.</div>;
  const { clients, statuses } = orderFilterChoices(orders);
  const visible = filterOrders(orders, filter);
  const allOn = visible.length > 0 && visible.every((o) => selected.includes(o.id));
  const toggle = (id: number) => onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);

  return (
    <>
      <div className="row">
        <span className="f">Odběratel <Select label="Odběratel" value={String(filter.clientId ?? '')} options={[['', 'Všichni'], ...clients.map((c): [string, string] => [String(c.id), c.name])]} onChange={(v) => setFilter({ ...filter, clientId: v ? Number(v) : null })} /></span>
        <span className="f">Stav <Select label="Stav" value={filter.status ?? ''} options={[['', 'Všechny'], ...statuses.map((s): [string, string] => [s, ORDER_STATUS[s]])]} onChange={(v) => setFilter({ ...filter, status: (v || null) as OrderStatus | null })} /></span>
        <span className="muted small">Vybráno {selected.length}</span>
        <button className="link" disabled={visible.length === 0} onClick={() => onChange(toggleAll(selected, visible, !allOn))}>{allOn ? 'Zrušit výběr' : 'Vybrat vše'}</button>
      </div>
      {visible.length === 0 ? <div className="muted">V tomhle výběru nic není.</div> : (
        <div style={{ maxHeight: 420, overflowY: 'auto' }}>
          <table className="table">
            <tbody>
              {visible.map((o) => (
                <tr key={o.id} className={selected.includes(o.id) ? 'sel' : ''} onClick={() => toggle(o.id)}>
                  <td style={{ width: 36 }}><input type="checkbox" className="check" aria-label={o.name} checked={selected.includes(o.id)} onClick={(e) => e.stopPropagation()} onChange={() => toggle(o.id)} /></td>
                  <td><b>{o.name}</b></td>
                  <td className="soft">{o.clientName ?? ''}</td>
                  <td><StatusBadge status={o.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
