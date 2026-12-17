// Zakázky: seznam se součty a filtry. Detail, úprava a přiřazování práce
// jsou ve vedlejších souborech, výpočty v jádru (stejné jako v telefonu).

import { useEffect, useMemo, useState } from 'react';

import { formatKc } from '../../../packages/core/format';
import { BUDGET_WARN_PCT } from '../../../packages/core/orderStats';
import { listOrderSummaries, type OrderSummary } from '../../../packages/core/orders';
import type { OrderStatus } from '../../../packages/core/types';
import { Select } from '../fields';
import { Stat } from '../ui';
import Clients from './Clients';
import OrderAssign from './OrderAssign';
import OrderDetailView from './OrderDetail';
import OrderEdit from './OrderEdit';

export const ORDER_STATUS: Record<OrderStatus, string> = { preparing: 'Připravuje se', running: 'Běží', done: 'Dokončeno – k fakturaci', invoiced: 'Vyfakturováno', paid: 'Zaplaceno' };
export const StatusBadge = ({ status }: { status: OrderStatus }) => <span className={`badge ${status}`}>{ORDER_STATUS[status]}</span>;

const FILTERS = [['all', 'Vše'], ['running', 'Běží'], ['billing', 'K fakturaci'], ['finished', 'Hotové']] as const;
type Filter = (typeof FILTERS)[number][0];
type Sort = 'unbilled' | 'name' | 'newest';

function match(i: OrderSummary, filter: Filter): boolean {
  const st = i.order.status;
  if (filter === 'running') return st === 'running' || st === 'preparing';
  if (filter === 'billing') return i.unbilledKc > 0.5 && st !== 'paid';
  if (filter === 'finished') return st === 'invoiced' || st === 'paid';
  return true;
}

export type OrderView = { kind: 'list' | 'clients' } | { kind: 'detail' | 'assign'; id: number };

export default function Orders({ view, onView, onDay, onInvoice, onReport, onError }: { view: OrderView; onView(v: OrderView): void; onDay(date: string): void; onInvoice(orderId: number): void; onReport(orderId: number): void; onError(e: unknown): void }) {
  const [items, setItems] = useState<OrderSummary[] | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [sort, setSort] = useState<Sort>('unbilled');
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (view.kind === 'list') listOrderSummaries().then(setItems).catch(onError);
  }, [view, onError]);

  const visible = useMemo(
    () => (items ?? []).filter((i) => match(i, filter)).sort((a, b) => (sort === 'name' ? a.order.name.localeCompare(b.order.name, 'cs') : sort === 'newest' ? b.order.createdAt.localeCompare(a.order.createdAt) : b.unbilledKc - a.unbilledKc)),
    [items, filter, sort]
  );

  if (view.kind === 'clients') return <Clients onBack={() => onView({ kind: 'list' })} onError={onError} />;
  if (view.kind === 'assign') return <OrderAssign orderId={view.id} onDone={() => onView({ kind: 'detail', id: view.id })} onError={onError} />;
  if (view.kind === 'detail') {
    return <OrderDetailView orderId={view.id} onBack={() => onView({ kind: 'list' })} onAssign={() => onView({ kind: 'assign', id: view.id })} onDay={onDay} onInvoice={() => onInvoice(view.id)} onReport={() => onReport(view.id)} onError={onError} />;
  }
  const sum = (f: (i: OrderSummary) => number) => (items ?? []).reduce((s, i) => s + f(i), 0);
  return (
    <>
      <header className="row between">
        <h1 className="cd">Zakázky</h1>
        <div className="row"><button className="btn" onClick={() => onView({ kind: 'clients' })}>Odběratelé</button><button className="btn p" onClick={() => setCreating(true)}>+ Nová zakázka</button></div>
      </header>
      <section className="cards three">
        <Stat value={formatKc(sum((i) => i.unbilledKc))} label="nevyfakturováno" tone="yellow" />
        <Stat value={formatKc(sum((i) => i.awaitingPaymentKc))} label="čeká na platbu" />
        <Stat value={String((items ?? []).filter((i) => i.order.status === 'running').length)} label="běžící zakázky" />
      </section>
      <div className="row between">
        <div className="row" style={{ gap: 8 }}>
          {FILTERS.map(([k, text]) => <button key={k} className={`chip ${filter === k ? 'on' : ''}`} aria-pressed={filter === k} onClick={() => setFilter(k)}>{text}</button>)}
        </div>
        <label className="f">Řadit podle <Select label="Řazení" value={sort} options={[['unbilled', 'Nevyfakturováno'], ['name', 'Název'], ['newest', 'Nejnovější']]} onChange={(v) => setSort(v as Sort)} /></label>
      </div>
      {items && visible.length === 0 && <div className="muted">{items.length === 0 ? 'Zatím žádná zakázka.' : 'V tomhle výběru nic není.'}</div>}
      {visible.length > 0 && (
        <table className="table">
          <thead><tr><th>Zakázka</th><th>Odběratel</th><th>Stav</th><th className="r">Čeká na platbu</th><th className="r">Nevyfakturováno</th><th>Rozpočet</th></tr></thead>
          <tbody>
            {visible.map((i) => (
              <tr key={i.order.id} onClick={() => onView({ kind: 'detail', id: i.order.id })}>
                <td><button className="cellbtn">{i.order.name}</button></td>
                <td className="soft">{i.order.clientName ?? ''}</td>
                <td><StatusBadge status={i.order.status} /></td>
                <td className="r soft">{i.awaitingPaymentKc > 0 ? formatKc(i.awaitingPaymentKc) : ''}</td>
                <td className="r cd big">{formatKc(i.unbilledKc)}</td>
                <td className={i.budgetPct !== null && i.budgetPct >= BUDGET_WARN_PCT ? 'red' : 'soft'}>{i.budgetPct === null ? '' : `${Math.round(i.budgetPct)} %`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {creating && <OrderEdit orderId={null} onClose={() => setCreating(false)} onSaved={(id) => { setCreating(false); onView({ kind: 'detail', id }); }} onDeleted={() => {}} onError={onError} />}
    </>
  );
}
