// Detail zakázky: k fakturaci, náklady a výsledek, lidé, výdaje, podklady,
// rozpis po dnech.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { formatHodiny, formatKc, formatNumberCs, toIsoDate } from '../../../packages/core/format';
import { ITEM_EXPENSES, ITEM_FUEL, ITEM_KM, ITEM_PURCHASES, itemOfCategory, itemOfCustom, itemOfPerson, PURCHASES_NAME } from '../../../packages/core/orderItems';
import { EXPENSE_LABEL } from '../../../packages/core/orderReport';
import { deleteEntry, ENTRY_LABEL, itemText, listOrderEntries, MANUAL_TRIP_LABEL, restoreEntry, tripText, type EntryKind, type OrderEntries } from '../../../packages/core/orderEntries';
import { BUDGET_WARN_PCT, customItemKc, purchaseBillKc } from '../../../packages/core/orderStats';
import { deleteOrderWork } from '../../../packages/core/orderWork';
import { createInvoiceBatch, deleteInvoiceBatch, expenseLocked, getOrderDetail, listPeople, orderPeriod, setInvoiceBatchPaid, type OrderDetail } from '../../../packages/core/orders';
import { ME_ID, type InvoiceBatch, type Person } from '../../../packages/core/types';
import { recordAmountKc } from '../../../packages/core/workCalc';
import { ask, Modal } from '../dialog';
import OrderEntry from '../OrderEntry';
import { Icon, useKeepScroll } from '../ui';
import OrderEdit from './OrderEdit';
import OrderExport from './OrderExport';
import { StatusBadge } from './Orders';

const cz = (iso: string) => `${Number(iso.slice(8, 10))}. ${Number(iso.slice(5, 7))}. ${iso.slice(0, 4)}`;

interface Props {
  orderId: number;
  worker: number | null;
  scroll: number;
  dayScroll: number;
  onWorker(id: number | null): void;
  onItem(item: string): void;
  onBack(): void;
  onAssign(): void;
  onDay(date: string): void;
  onInvoice(): void;
  onReport(): void;
  onError(e: unknown): void;
}

const Line = ({ name, detail, value, strong = false, color, onOpen }: { name: string; detail?: string; value: string; strong?: boolean; color?: string; onOpen?(): void }) => (
  <tr className={onOpen ? 'open' : ''} onClick={onOpen} title={onOpen && 'Ukázat, z čeho se skládá'}>
    <td>{color && <i className="sw" style={{ background: color }} />}{strong ? <b>{name}</b> : onOpen ? <button className="cellbtn">{name}</button> : name}{detail && <span className="muted small"> {detail}</span>}</td>
    <td className={`r ${strong ? 'yellow' : ''}`}><b>{value}</b>{onOpen && <span className="muted"> ›</span>}</td>
  </tr>
);

export const WorkerChips = ({ people, worker, onWorker }: { people: Person[]; worker: number | null; onWorker(id: number | null): void }) =>
  people.length > 1 ? (
    <div className="row" style={{ gap: 8 }}>
      {[{ id: null as number | null, name: 'Všichni' }, ...people].map((p) => <button key={p.id ?? 'vse'} className={`chip ${worker === p.id ? 'on' : ''}`} onClick={() => onWorker(p.id)}>{p.name}</button>)}
      {worker !== null && <span className="muted small">Jen {people.find((p) => p.id === worker)?.name}, bez nákupů, výdajů a položek zakázky.</span>}
    </div>
  ) : null;

export default function OrderDetailView({ orderId, worker, scroll, dayScroll, onWorker, onItem, onBack, onAssign, onDay, onInvoice, onReport, onError }: Props) {
  const [detail, setDetail] = useState<OrderDetail | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const dayList = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [entries, setEntries] = useState<OrderEntries | null>(null); // ruční záznamy a koš
  const [entry, setEntry] = useState<{ kind: EntryKind; id: number | null } | null>(null); // otevřený formulář
  const [warning, setWarning] = useState<string | null>(null);
  const [batchNote, setBatchNote] = useState<string | null>(null); // otevřené okno podkladu

  const load = useCallback(async () => {
    const d = await getOrderDetail(orderId, worker);
    if (!d) return onBack();
    // Všechno najednou: rolování se vrací po prvním vykreslení, to už musí být celé.
    const manual = await listOrderEntries(orderId);
    setPeople(await listPeople());
    setEntries(manual);
    setDetail(d);
    // onBack se mění s každým překreslením okna, zakázka tím nová není
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId, worker]);
  useEffect(() => {
    load().catch(onError);
  }, [load, onError]);
  useKeepScroll(detail !== null, scroll);
  useLayoutEffect(() => {
    if (detail && dayList.current) dayList.current.scrollTop = dayScroll;
    // jen po prvním načtení
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail !== null]);
  const act = (task: () => Promise<unknown>) => () => task().then(load).catch(onError);

  if (!detail || !entries) return null;
  const { order, stats } = detail;
  const period = orderPeriod(detail);
  const warn = stats.budgetPct !== null && stats.budgetPct >= BUDGET_WARN_PCT;
  const workerName = people.find((p) => p.id === worker)?.name ?? null;
  const fixed = order.priceMode === 'fixed';

  const nameOf = (id: number | null) => (id === null || id === ME_ID ? '' : (people.find((p) => p.id === id)?.name ?? ''));
  const remove = async (kind: EntryKind, id: number, text: string) => {
    if (!(await ask({ title: 'Smazat záznam?', text: `${text}\n\nPůjde vrátit pod „Smazané“.`, yes: 'Smazat' }))) return;
    if (kind === 'work') await deleteOrderWork(entries.work.find((w) => w.id === id)!);
    else await deleteEntry(kind, id);
  };
  // Řádek ručního záznamu; klik otevře úpravu, vyfakturovaný jen k prohlédnutí.
  const entryRow = (kind: EntryKind, e: { id: number; date: string | null; text: string; amount: string; locked: boolean; state?: string }) => (
    <tr key={`${kind}${e.id}`}>
      <td>{e.date && `${cz(e.date)} `}<span className={e.date ? 'muted small' : ''}>{e.text}</span>{e.state && <div className="muted small">{e.state}</div>}</td>
      <td className="r"><b>{e.amount}</b></td>
      <td className="r" style={{ width: 130 }}>
        {e.locked ? <span className="muted small">vyfakturováno</span> : (
          <>
            <button className="link" style={{ padding: 0 }} onClick={() => setEntry({ kind, id: e.id })}>Upravit</button>{' '}
            <button className="link red" style={{ padding: 0 }} onClick={act(() => remove(kind, e.id, e.text))}>Smazat</button>
          </>
        )}
      </td>
    </tr>
  );
  const join = (...parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(' · ');
  const extras = stats.extrasKc > 0 ? ' + nákupy a položky' : '';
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
          <button className="btn p" title="Práce, jízda, nákup nebo položka" onClick={() => setEntry({ kind: 'work', id: null })}>+ Přidat</button>
          <button className="btn" onClick={() => setExporting(true)}>PDF, Excel, tisk</button>
          <button className="btn" title="Výkaz po dnech, jde přidat i další zakázky" onClick={onReport}>Výkaz po dnech</button>
          <button className="btn" onClick={() => setEditing(true)}>Upravit zakázku</button>
        </div>
      </header>

      {warning && <div className="notice bad" role="status" style={{ whiteSpace: 'pre-line' }}>Pozor, nevyřešená závada. {warning}</div>}
      <WorkerChips people={people} worker={worker} onWorker={onWorker} />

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
            ) : <div className="muted small">Celkem {formatKc(stats.billableKc)}{fixed ? ` (pevná cena${extras})` : ''}</div>}
            <div className="row">
              {worker === null && <button className="btn p" disabled={stats.unbilledKc < 0.5} onClick={onInvoice}>Vystavit fakturu</button>}
              <button className="btn" disabled={stats.unbilledKc < 0.5 || (worker !== null && fixed)} title="Práce se označí jako vyfakturovaná, faktura se nevystaví" onClick={() => setBatchNote('')}>Jen podklad k faktuře</button>
            </div>
          </div>

          <div className="panel">
            <h2 className="cd">K fakturaci</h2>
            <table className="lines"><tbody>
              {stats.lines.map((l) => <Line key={l.categoryId} color={l.color} name={l.name} detail={l.quantityLabel} value={formatKc(l.amountKc)} onOpen={() => onItem(itemOfCategory(l.categoryId))} />)}
              {stats.km > 0 && <Line color="#A39F93" name="Kilometry" detail={`${formatNumberCs(Math.round(stats.km))} km`} value={formatKc(stats.kmAmountKc)} onOpen={() => onItem(ITEM_KM)} />}
              {stats.purchaseCount > 0 && <Line color="#A39F93" name={PURCHASES_NAME} detail={stats.purchaseCount > 1 ? `${stats.purchaseCount}×` : ''} value={formatKc(stats.purchasesKc)} onOpen={() => onItem(ITEM_PURCHASES)} />}
              {stats.items.map((i) => <Line key={`p${i.id}`} color="#A39F93" name={i.name} detail={i.quantityLabel} value={formatKc(i.amountKc)} onOpen={() => onItem(itemOfCustom(i.id))} />)}
              {stats.lines.length === 0 && stats.km === 0 && stats.extrasKc === 0 && <tr><td className="muted">Zatím žádná práce.</td></tr>}
              <Line strong name={`Celkem${fixed ? ` (pevná cena${extras})` : ''}`} value={formatKc(stats.billableKc)} />
            </tbody></table>
          </div>

          <div className="panel">
            <h2 className="cd">Náklady a výsledek</h2>
            <table className="lines"><tbody>
              <Line name="Palivo" detail={`${formatNumberCs(Math.round(stats.fuelLiters))} l`} value={formatKc(-stats.fuelCostKc)} onOpen={() => onItem(ITEM_FUEL)} />
              <Line name="Výdaje" detail={stats.expensesByCategory.map((e) => EXPENSE_LABEL[e.category].toLowerCase()).join(', ')} value={formatKc(-stats.expensesKc)} onOpen={() => onItem(ITEM_EXPENSES)} />
              <Line strong name="Výsledek" detail={stats.kcPerHour !== null ? `${formatKc(stats.kcPerHour)}/h` : ''} value={formatKc(stats.resultKc)} />
            </tbody></table>
          </div>
          {order.note && <div className="panel"><h2 className="cd">Poznámka</h2><p style={{ whiteSpace: 'pre-wrap', marginTop: 8 }}>{order.note}</p></div>}
        </div>

        <div className="stack" style={{ flex: 1, minWidth: 0, gap: 20 }}>
          {stats.days.length > 0 && (
            <div className="panel">
              <h2 className="cd">Po dnech</h2>
              <div ref={dayList} className="dayscroll" style={{ maxHeight: 420, overflowY: 'auto' }}>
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
            <div className="panel"><h2 className="cd">Lidé</h2><table className="lines"><tbody>{stats.people.map((p) => <Line key={p.id} name={p.name} value={formatHodiny(p.hours)} onOpen={() => onItem(itemOfPerson(p.id))} />)}</tbody></table></div>
          )}
          {entries.work.length > 0 && (
            <div className="panel">
              <h2 className="cd">Práce bez polohy</h2>
              <table className="lines"><tbody>{entries.work.map((w) => entryRow('work', { id: w.id, date: w.date, text: join(w.categoryName, formatHodiny(w.quantity), nameOf(w.workerId), w.note.trim()), amount: formatKc(recordAmountKc(w)), locked: !!w.invoiceBatchId }))}</tbody></table>
            </div>
          )}
          {entries.trips.length > 0 && (
            <div className="panel">
              <h2 className="cd">Ruční jízdy</h2>
              <table className="lines"><tbody>{entries.trips.map((t) => entryRow('trip', { id: t.id, date: t.date, text: join(tripText(t), nameOf(t.driverId), t.note), amount: t.isPrivate ? '' : formatKc(t.amountKc), locked: t.invoiced, state: join(MANUAL_TRIP_LABEL, t.isPrivate && 'soukromá, do zakázky se nepočítá') }))}</tbody></table>
            </div>
          )}
          <div className="panel">
            <div className="row between"><h2 className="cd">Nákupy a výdaje</h2><button className="link" onClick={() => setEntry({ kind: 'purchase', id: null })}>+ Přidat výdaj</button></div>
            <table className="lines"><tbody>
              {entries.expenses.length === 0 && <tr><td className="muted">Žádné nákupy ani výdaje.</td></tr>}
              {entries.expenses.map((e) => entryRow('purchase', { id: e.id, date: e.date, text: join(EXPENSE_LABEL[e.category], e.description, e.shop, nameOf(e.paidBy)), amount: formatKc(e.amountKc), locked: expenseLocked(e), state: e.rebill ? `zákazníkovi ${formatKc(purchaseBillKc(e))}` : 'jen náklad' }))}
            </tbody></table>
          </div>
          {entries.items.length > 0 && (
            <div className="panel">
              <h2 className="cd">Vlastní položky</h2>
              <table className="lines"><tbody>{entries.items.map((i) => entryRow('item', { id: i.id, date: i.date, text: join(itemText(i), i.note), amount: formatKc(customItemKc(i)), locked: i.invoiceBatchId !== null }))}</tbody></table>
            </div>
          )}
          {entries.trash.length > 0 && (
            <details className="panel">
              <summary>Smazané ({entries.trash.length})</summary>
              <table className="lines"><tbody>
                {entries.trash.map((t) => (
                  <tr key={`${t.kind}${t.id}`}>
                    <td>{t.date && `${cz(t.date)} `}<span className="muted small">{ENTRY_LABEL[t.kind]} · {t.text}</span></td>
                    <td className="r muted">{formatKc(t.amountKc)}</td>
                    <td className="r" style={{ width: 80 }}><button className="link" style={{ padding: 0 }} onClick={act(() => restoreEntry(orderId, t))}>Obnovit</button></td>
                  </tr>
                ))}
              </tbody></table>
            </details>
          )}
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
      {entry && (
        <OrderEntry orderId={orderId} kind={entry.kind} id={entry.id} onAssign={onAssign} onClose={() => setEntry(null)} onError={onError} onSaved={(w) => {
          setEntry(null);
          setWarning(w);
          load().catch(onError);
        }} />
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
