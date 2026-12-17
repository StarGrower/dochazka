// Detail zakázky: k fakturaci, náklady a výsledek, lidé, výdaje, podklady,
// rozpis po dnech.

import { useCallback, useEffect, useState } from 'react';

import { formatHodiny, formatKc, formatNumberCs, todayIso, toIsoDate } from '../../../packages/core/format';
import { EXPENSE_LABEL } from '../../../packages/core/orderReport';
import { BUDGET_WARN_PCT } from '../../../packages/core/orderStats';
import { getSettings, listCategories } from '../../../packages/core/db';
import { deleteOrderWork, listOrderWork } from '../../../packages/core/orderWork';
import { addExpense, createInvoiceBatch, deleteExpense, deleteInvoiceBatch, getOrderDetail, listPeople, orderPeriod, setInvoiceBatchPaid, type OrderDetail } from '../../../packages/core/orders';
import { ME_ID, type AppSettings, type DayWorkRecordWithCategory, type ExpenseCategory, type InvoiceBatch, type OrderExpense, type Person, type WorkCategory } from '../../../packages/core/types';
import { recordAmountKc } from '../../../packages/core/workCalc';
import { ask, Modal } from '../dialog';
import { NumberField, Select, type Option } from '../fields';
import OrderWorkForm from '../OrderWorkForm';
import { Icon } from '../ui';
import OrderEdit from './OrderEdit';
import OrderExport from './OrderExport';
import { StatusBadge } from './Orders';

const cz = (iso: string) => `${Number(iso.slice(8, 10))}. ${Number(iso.slice(5, 7))}. ${iso.slice(0, 4)}`;

interface Props {
  orderId: number;
  onBack(): void;
  onAssign(): void;
  onDay(date: string): void;
  onInvoice(): void;
  onReport(): void;
  onError(e: unknown): void;
}

const Line = ({ name, detail, value, strong = false, color }: { name: string; detail?: string; value: string; strong?: boolean; color?: string }) => (
  <tr>
    <td>{color && <i className="sw" style={{ background: color }} />}{strong ? <b>{name}</b> : name}{detail && <span className="muted small"> {detail}</span>}</td>
    <td className={`r ${strong ? 'yellow' : ''}`}><b>{value}</b></td>
  </tr>
);

export default function OrderDetailView({ orderId, onBack, onAssign, onDay, onInvoice, onReport, onError }: Props) {
  const [detail, setDetail] = useState<OrderDetail | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [worker, setWorker] = useState<number | null>(null);
  const [editing, setEditing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [expense, setExpense] = useState<{ amountKc: number | null; description: string; category: ExpenseCategory; date: string } | null>(null);
  const [work, setWork] = useState<{ list: DayWorkRecordWithCategory[]; categories: WorkCategory[]; settings: AppSettings } | null>(null); // práce bez polohy
  const [editingWork, setEditingWork] = useState<DayWorkRecordWithCategory | 'new' | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [batchNote, setBatchNote] = useState<string | null>(null); // otevřené okno podkladu

  const load = useCallback(async () => {
    const d = await getOrderDetail(orderId, worker);
    if (!d) return onBack();
    setDetail(d);
    setPeople(await listPeople());
    setWork({ list: await listOrderWork(orderId), categories: await listCategories(true), settings: await getSettings() });
    // onBack se mění s každým překreslením okna, zakázka tím nová není
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId, worker]);
  useEffect(() => {
    load().catch(onError);
  }, [load, onError]);
  const act = (task: () => Promise<unknown>) => () => task().then(load).catch(onError);

  if (!detail) return null;
  const { order, stats } = detail;
  const period = orderPeriod(detail);
  const warn = stats.budgetPct !== null && stats.budgetPct >= BUDGET_WARN_PCT;
  const workerName = people.find((p) => p.id === worker)?.name ?? null;
  const fixed = order.priceMode === 'fixed';

  const removeExpense = async (e: OrderExpense) => {
    if (await ask({ title: 'Smazat výdaj?', text: `${e.description || EXPENSE_LABEL[e.category]} · ${formatKc(e.amountKc)}`, yes: 'Smazat' })) await deleteExpense(e.id);
  };
  const removeWork = async (w: DayWorkRecordWithCategory) => {
    if (await ask({ title: 'Smazat práci?', text: `${cz(w.date)} · ${w.categoryName} · ${formatHodiny(w.quantity)}`, yes: 'Smazat' })) await deleteOrderWork(w);
  };
  const removeBatch = async (b: InvoiceBatch) => {
    const text = `${[b.note, formatKc(b.totalKc)].filter(Boolean).join(' · ')}\n\nPráce bude zase nevyfakturovaná.${b.note.startsWith('Faktura č.') ? ' Zruší se i faktura (zůstane v seznamu jako zrušená).' : ''}`;
    if (await ask({ title: 'Zrušit podklad?', text, yes: 'Zrušit podklad', no: 'Nechat' })) await deleteInvoiceBatch(b);
  };

  return (
    <>
      <header className="row between">
        <div className="row">
          <button className="btn sq" aria-label="Zpět na zakázky" onClick={onBack}><Icon name="vlevo" size={18} /></button>
          <div>
            <h1 className="cd" style={{ fontSize: 40 }}>{order.name}</h1>
            <div className="muted" style={{ fontSize: 14, marginTop: 4 }}>{[order.clientName, `${cz(period.from)} – ${period.to ? cz(period.to) : 'dosud'}`].filter(Boolean).join(' · ')}</div>
          </div>
          <StatusBadge status={order.status} />
        </div>
        <div className="row">
          <button className="btn" onClick={() => setEditingWork('new')}>+ Přidat práci</button>
          <button className="btn" onClick={onAssign}>Přidat nepřiřazenou práci</button>
          <button className="btn" onClick={() => setExporting(true)}>PDF, Excel, tisk</button>
          <button className="btn" title="Výkaz po dnech, jde přidat i další zakázky" onClick={onReport}>Výkaz po dnech</button>
          <button className="btn" onClick={() => setEditing(true)}>Upravit zakázku</button>
        </div>
      </header>

      {warning && <div className="notice bad" role="status" style={{ whiteSpace: 'pre-line' }}>Pozor, nevyřešená závada. {warning}</div>}
      {people.length > 1 && (
        <div className="row" style={{ gap: 8 }}>
          {[{ id: null as number | null, name: 'Všichni' }, ...people].map((p) => <button key={p.id ?? 'vse'} className={`chip ${worker === p.id ? 'on' : ''}`} onClick={() => setWorker(p.id)}>{p.name}</button>)}
          {workerName && <span className="muted small">Jen práce: {workerName}, bez výdajů zakázky.</span>}
        </div>
      )}

      <section className="columns">
        <div className="stack" style={{ flex: 1, minWidth: 0, gap: 20 }}>
          <div className="panel stack">
            <div className="muted small">NEVYFAKTUROVÁNO</div>
            <div className="cd yellow" style={{ fontWeight: 800, fontSize: 52, lineHeight: 1 }}>{formatKc(stats.unbilledKc)}</div>
            {stats.budgetPct !== null && order.budgetKc !== null ? (
              <>
                <div className="bar"><i style={{ width: `${Math.min(100, stats.budgetPct)}%` }} className={warn ? 'warn' : ''} /></div>
                <div className={warn ? 'red small' : 'muted small'}>Celkem {formatKc(stats.ratesTotalKc)} z rozpočtu {formatKc(order.budgetKc)} ({Math.round(stats.budgetPct)} %)</div>
              </>
            ) : <div className="muted small">Celkem {formatKc(stats.billableKc)}{fixed ? ' (pevná cena)' : ''}</div>}
            <div className="row">
              {worker === null && <button className="btn p" disabled={stats.unbilledKc < 0.5} onClick={onInvoice}>Vystavit fakturu</button>}
              <button className="btn" disabled={stats.unbilledKc < 0.5 || (worker !== null && fixed)} title="Práce se označí jako vyfakturovaná, faktura se nevystaví" onClick={() => setBatchNote('')}>Jen podklad k faktuře</button>
            </div>
          </div>

          <div className="panel">
            <h2 className="cd">K fakturaci</h2>
            <table className="lines"><tbody>
              {stats.lines.map((l) => <Line key={l.categoryId} color={l.color} name={l.name} detail={l.quantityLabel} value={formatKc(l.amountKc)} />)}
              {stats.km > 0 && <Line color="#A39F93" name="Kilometry" detail={`${formatNumberCs(Math.round(stats.km))} km`} value={formatKc(stats.kmAmountKc)} />}
              {stats.lines.length === 0 && stats.km === 0 && <tr><td className="muted">Zatím žádná práce.</td></tr>}
              <Line strong name={`Celkem${fixed ? ' (pevná cena)' : ''}`} value={formatKc(stats.billableKc)} />
            </tbody></table>
          </div>

          <div className="panel">
            <h2 className="cd">Náklady a výsledek</h2>
            <table className="lines"><tbody>
              <Line name="Palivo" detail={`${formatNumberCs(Math.round(stats.fuelLiters))} l`} value={formatKc(-stats.fuelCostKc)} />
              <Line name="Výdaje" detail={stats.expensesByCategory.map((e) => EXPENSE_LABEL[e.category].toLowerCase()).join(', ')} value={formatKc(-stats.expensesKc)} />
              <Line strong name="Výsledek" detail={stats.kcPerHour !== null ? `${formatKc(stats.kcPerHour)}/h` : ''} value={formatKc(stats.resultKc)} />
            </tbody></table>
          </div>
          {order.note && <div className="panel"><h2 className="cd">Poznámka</h2><p style={{ whiteSpace: 'pre-wrap', marginTop: 8 }}>{order.note}</p></div>}
        </div>

        <div className="stack" style={{ flex: 1, minWidth: 0, gap: 20 }}>
          {stats.days.length > 0 && (
            <div className="panel">
              <h2 className="cd">Po dnech</h2>
              <div style={{ maxHeight: 420, overflowY: 'auto' }}>
                <table className="lines"><tbody>
                  {stats.days.map((x) => (
                    <tr key={x.date}>
                      <td><button className="link" style={{ padding: 0 }} title="Otevřít den" onClick={() => onDay(x.date)}>{cz(x.date)}</button>{x.note && <div className="muted small" style={{ whiteSpace: 'pre-line' }}>{x.note}</div>}</td>
                      <td className="r muted">{x.hours > 0 ? formatHodiny(x.hours) : ''}</td>
                      <td className="r"><b>{formatKc(x.amountKc)}</b></td>
                    </tr>
                  ))}
                </tbody></table>
              </div>
            </div>
          )}
          {stats.people.length > 0 && (
            <div className="panel"><h2 className="cd">Lidé</h2><table className="lines"><tbody>{stats.people.map((p) => <Line key={p.name} name={p.name} value={formatHodiny(p.hours)} />)}</tbody></table></div>
          )}
          {work && work.list.length > 0 && (
            <div className="panel">
              <h2 className="cd">Práce bez polohy</h2>
              <table className="lines"><tbody>
                {work.list.map((w) => (
                  <tr key={w.id}>
                    <td>{cz(w.date)} <span className="muted small">{[w.categoryName, formatHodiny(w.quantity), w.workerId !== ME_ID && people.find((p) => p.id === w.workerId)?.name, w.note.trim()].filter(Boolean).join(' · ')}</span></td>
                    <td className="r"><b>{formatKc(recordAmountKc(w))}</b></td>
                    <td className="r" style={{ width: 130 }}>
                      {w.invoiceBatchId ? <span className="muted small">vyfakturováno</span> : (
                        <>
                          <button className="link" style={{ padding: 0 }} onClick={() => setEditingWork(w)}>Upravit</button>{' '}
                          <button className="link red" style={{ padding: 0 }} onClick={act(() => removeWork(w))}>Smazat</button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody></table>
            </div>
          )}
          <div className="panel">
            <div className="row between"><h2 className="cd">Výdaje</h2><button className="link" onClick={() => setExpense({ amountKc: null, description: '', category: 'material', date: todayIso() })}>+ Přidat výdaj</button></div>
            <table className="lines"><tbody>
              {detail.expenses.length === 0 && <tr><td className="muted">Žádné výdaje.</td></tr>}
              {detail.expenses.map((e) => (
                <tr key={e.id}>
                  <td>{cz(e.date)} <span className="muted small">{[EXPENSE_LABEL[e.category], e.description].filter(Boolean).join(' · ')}</span></td>
                  <td className="r"><b>{formatKc(e.amountKc)}</b></td>
                  <td className="r" style={{ width: 80 }}>{e.invoiceBatchId ? <span className="muted small">vyúčtováno</span> : <button className="link red" style={{ padding: 0 }} onClick={act(() => removeExpense(e))}>Smazat</button>}</td>
                </tr>
              ))}
            </tbody></table>
          </div>
          {detail.batches.length > 0 && (
            <div className="panel">
              <h2 className="cd">Faktury a podklady</h2>
              <table className="lines"><tbody>
                {detail.batches.map((b) => (
                  <tr key={b.id}>
                    <td>{cz(toIsoDate(new Date(b.createdAt)))} <span className="muted small">{b.note}</span><div className={b.status === 'paid' ? 'green small' : 'muted small'}>{b.status === 'paid' ? `zaplaceno ${b.paidAt ? cz(toIsoDate(new Date(b.paidAt))) : ''}` : 'čeká na platbu'}</div></td>
                    <td className="r"><b>{formatKc(b.totalKc)}</b></td>
                    <td className="r">
                      <button className="link" style={{ padding: 0 }} onClick={act(() => setInvoiceBatchPaid(b, b.status !== 'paid'))}>{b.status === 'paid' ? 'Nezaplaceno' : 'Zaplaceno'}</button>{' '}
                      <button className="link red" style={{ padding: 0 }} onClick={act(() => removeBatch(b))}>Zrušit</button>
                    </td>
                  </tr>
                ))}
              </tbody></table>
            </div>
          )}
        </div>
      </section>

      {exporting && <OrderExport detail={detail} workerName={workerName} onClose={() => setExporting(false)} onError={onError} />}
      {editing && <OrderEdit orderId={orderId} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); load().catch(onError); }} onDeleted={onBack} onError={onError} />}
      {editingWork && work && (
        <OrderWorkForm orderId={orderId} original={editingWork === 'new' ? null : editingWork} categories={work.categories} people={people} settings={work.settings} onClose={() => setEditingWork(null)} onSaved={(w) => {
          setEditingWork(null);
          setWarning(w);
          load().catch(onError);
        }} />
      )}
      {expense && (
        <Modal title="Výdaj k zakázce" onClose={() => setExpense(null)} actions={
          <>
            <button className="btn" onClick={() => setExpense(null)}>Zrušit</button>
            <button className="btn p" disabled={!expense.amountKc || !expense.date} onClick={act(async () => {
              await addExpense(orderId, { ...expense, amountKc: expense.amountKc!, description: expense.description.trim() });
              setExpense(null);
            })}>Uložit výdaj</button>
          </>
        }>
          <div className="form">
            <label>Částka</label><span className="f"><NumberField className="num wide" label="Částka" value={expense.amountKc} onChange={(amountKc) => setExpense({ ...expense, amountKc })} /> Kč</span>
            <label>Druh</label><span className="f"><Select label="Druh" value={expense.category} options={Object.entries(EXPENSE_LABEL) as Option[]} onChange={(v) => setExpense({ ...expense, category: v as ExpenseCategory })} /></span>
            <label>Datum</label><span className="f"><input type="date" style={{ width: 150 }} aria-label="Datum" value={expense.date} onChange={(e) => setExpense({ ...expense, date: e.target.value })} /></span>
            <label>Popis</label><input className="input" style={{ minWidth: 0 }} aria-label="Popis" value={expense.description} onChange={(e) => setExpense({ ...expense, description: e.target.value })} />
          </div>
        </Modal>
      )}
      {batchNote !== null && (
        <Modal title="Podklad k faktuře" onClose={() => setBatchNote(null)} actions={
          <>
            <button className="btn" onClick={() => setBatchNote(null)}>Zrušit</button>
            <button className="btn p" onClick={act(async () => {
              await createInvoiceBatch(order, stats.unbilledKc, batchNote.trim(), worker);
              setBatchNote(null);
            })}>Označit vyfakturováno</button>
          </>
        }>
          <p>{workerName ? `Nevyfakturovaná práce pracovníka ${workerName} se označí jako vyfakturovaná. Výdaje zakázky zůstanou.` : 'Všechno nevyfakturované se označí jako vyfakturované, nic se neúčtuje dvakrát. Podklad jde zrušit.'}</p>
          <div className="cd yellow" style={{ fontWeight: 800, fontSize: 38 }}>{formatKc(stats.unbilledKc)}</div>
          <input className="input" aria-label="Poznámka" placeholder="Poznámka, např. číslo faktury" value={batchNote} onChange={(e) => setBatchNote(e.target.value)} />
        </Modal>
      )}
    </>
  );
}
