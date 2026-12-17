// „+ Přidat“ v zakázce: práce, ruční jízda, nákup / výdaj, vlastní položka -
// nový záznam (záložky) i úprava stávajícího. Pravidla a ukládání:
// packages/core/orderEntries.ts a orderWork.ts.

import { useEffect, useState, type ReactNode } from 'react';

import { getSettings, listCategories } from '../../packages/core/db';
import { formatKc, formatNumberCs, todayIso } from '../../packages/core/format';
import {
  deleteEntry, ENTRY_LABEL, FIXED_PRICE_HINT, itemDraftOf, listOrderEntries, newItemDraft, newPurchaseDraft, newTripDraft, purchaseDraftOf, saveCustomItem, saveManualTrip, savePurchase, tripDraftOf,
  type EntryKind, type ItemDraft, type ManualTrip, type ManualTripDraft, type OrderEntries, type PurchaseDraft,
} from '../../packages/core/orderEntries';
import { EXPENSE_LABEL } from '../../packages/core/orderReport';
import { customItemKc, purchaseBillKc } from '../../packages/core/orderStats';
import { expenseLocked, getOrder, listPeople } from '../../packages/core/orders';
import { ITEM_UNITS, type AppSettings, type CustomItem, type ExpenseCategory, type Order, type OrderExpense, type Person, type WorkCategory } from '../../packages/core/types';
import { ask, Modal } from './dialog';
import { NumberField, Select, type Option } from './fields';
import OrderWorkForm from './OrderWorkForm';
import { Toggle } from './PdfPreview';
import { message } from './ui';

interface Data {
  order: Order;
  entries: OrderEntries;
  categories: WorkCategory[]; // i smazané
  people: Person[];
  settings: AppSettings;
}

interface Props {
  orderId: number;
  kind: EntryKind;
  id: number | null; // null = nový záznam
  onClose(): void;
  onSaved(warning: string | null): void;
  onAssign?(): void; // hromadné přiřazení už zapsané práce
  onError(e: unknown): void;
}

export default function OrderEntry({ orderId, kind: first, id, onClose, onSaved, onAssign, onError }: Props) {
  const [kind, setKind] = useState(first);
  const [data, setData] = useState<Data | null>(null);
  useEffect(() => {
    Promise.all([getOrder(orderId), listOrderEntries(orderId), listCategories(true), listPeople(), getSettings()])
      .then(([order, entries, categories, people, settings]) => (order ? setData({ order, entries, categories, people, settings }) : onClose()))
      .catch(onError);
    // jen při otevření, rozepsaný formulář se nesmí načíst znovu
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId]);
  if (!data) return null;

  const tabs = id === null && (
    <div className="stack" style={{ gap: 10 }}>
      <div className="row" style={{ gap: 8 }} role="tablist" aria-label="Co přidat">
        {(Object.keys(ENTRY_LABEL) as EntryKind[]).map((k) => <button key={k} role="tab" aria-selected={k === kind} className={`chip ${k === kind ? 'on' : ''}`} onClick={() => setKind(k)}>{ENTRY_LABEL[k]}</button>)}
      </div>
      {onAssign && kind === 'work' && <button className="link small" style={{ padding: 0, alignSelf: 'flex-start' }} onClick={onAssign}>Vybrat už zapsanou práci bez zakázky ›</button>}
    </div>
  );
  const { entries, categories, people, settings } = data;
  const of = <T extends { id: number }>(list: T[]) => list.find((x) => x.id === id) ?? null;
  const common = { orderId, data, tabs, onClose, onSaved: () => onSaved(null) };
  if (kind === 'work') return <OrderWorkForm orderId={orderId} original={of(entries.work)} categories={categories} people={people} settings={settings} tabs={tabs} onClose={onClose} onSaved={onSaved} />;
  if (kind === 'trip') return <TripForm {...common} original={of(entries.trips)} />;
  if (kind === 'purchase') return <PurchaseForm {...common} original={of(entries.expenses)} />;
  return <ItemForm {...common} original={of(entries.items)} />;
}

interface FormProps<T> {
  orderId: number;
  data: Data;
  original: T | null;
  tabs: ReactNode;
  onClose(): void;
  onSaved(): void;
}

// Společný rám: uložit, smazat do koše, chyba.
function Frame({ title, save, kind, id, locked, tabs, onClose, onSaved, children }: { title: string; save(): Promise<void>; kind: Exclude<EntryKind, 'work'>; id: number | null; locked: boolean; tabs: ReactNode; onClose(): void; onSaved(): void; children: ReactNode }) {
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    setProblem(null);
    try {
      await task();
      onSaved();
    } catch (e) {
      setProblem(message(e));
      setBusy(false);
    }
  };
  const remove = async () => {
    if (await ask({ title: 'Smazat záznam?', text: 'Půjde vrátit v zakázce pod „Smazané“.', yes: 'Smazat' })) await run(() => deleteEntry(kind, id as number));
  };
  return (
    <Modal title={title} onClose={onClose} actions={
      <>
        {id !== null && !locked && <button className="link red" style={{ marginRight: 'auto' }} disabled={busy} onClick={() => void remove()}>Smazat</button>}
        <button className="btn" onClick={onClose}>{locked ? 'Zavřít' : 'Zrušit'}</button>
        {!locked && <button className="btn p" disabled={busy} onClick={() => void run(save)}>Uložit</button>}
      </>
    }>
      {tabs}
      {locked && <div className="notice">Už je vyfakturováno, měnit nejde.</div>}
      <fieldset disabled={locked} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>{children}</fieldset>
      {problem && <div className="notice bad" role="alert">{problem}</div>}
    </Modal>
  );
}

const personOptions = (people: Person[]): Option[] => people.map((p) => [String(p.id), p.isMe ? 'Já' : p.name]);
const DateField = ({ value, onChange }: { value: string; onChange(v: string): void }) => <span className="f"><input type="date" style={{ width: 150 }} aria-label="Datum" value={value} onChange={(e) => onChange(e.target.value)} /></span>;
const TextField = ({ label, value, placeholder, onChange }: { label: string; value: string; placeholder?: string; onChange(v: string): void }) => <input className="input" style={{ minWidth: 0 }} aria-label={label} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />;

function TripForm({ orderId, data, original, ...rest }: FormProps<ManualTrip>) {
  const [d, setDraft] = useState<ManualTripDraft>(() => (original ? tripDraftOf(original) : newTripDraft(todayIso(), data.categories)));
  const set = (patch: Partial<ManualTripDraft>) => setDraft((x) => ({ ...x, ...patch }));
  const vehicles = data.categories.filter((c) => !c.isDeleted || c.id === d.vehicleId).sort((a, b) => Number(b.rates.km > 0) - Number(a.rates.km > 0));
  const rate = vehicles.find((c) => c.id === d.vehicleId)?.rates.km ?? 0;
  return (
    <Frame title={original ? 'Upravit jízdu' : 'Přidat jízdu'} kind="trip" id={original?.id ?? null} locked={original?.invoiced ?? false} save={() => saveManualTrip(orderId, original, d)} {...rest}>
      <p className="muted small" style={{ marginBottom: 12 }}>Ruční jízda bez polohy a trasy. Km se účtují stejně jako u jízd z telefonu.</p>
      <div className="form">
        <label>Datum</label><DateField value={d.date} onChange={(date) => set({ date })} />
        <label>Odkud</label><TextField label="Odkud" value={d.from} onChange={(from) => set({ from })} />
        <label>Kam</label><TextField label="Kam" value={d.to} onChange={(to) => set({ to })} />
        <label>Km</label><span className="f"><NumberField label="Počet km" value={d.km} onChange={(km) => set({ km })} /> km</span>
        <label>Auto / stroj</label><span className="f"><Select label="Auto nebo stroj" value={d.vehicleId === null ? '' : String(d.vehicleId)} options={[...(d.vehicleId === null ? [['', 'Vyber…'] as Option] : []), ...vehicles.map((c): Option => [String(c.id), `${c.name}${c.rates.km > 0 ? ` (${formatNumberCs(c.rates.km)} Kč/km)` : ''}`])]} onChange={(v) => set({ vehicleId: v === '' ? null : Number(v) })} /></span>
        <label>Kdo</label><span className="f"><Select label="Kdo jel" value={String(d.driverId)} options={personOptions(data.people)} onChange={(v) => set({ driverId: Number(v) })} /></span>
        <label>Druh</label><span className="f"><Select label="Druh jízdy" value={d.isPrivate ? 'private' : 'business'} options={[['business', 'Služební'], ['private', 'Soukromá']]} onChange={(v) => set({ isPrivate: v === 'private' })} /></span>
        <label>Poznámka</label><TextField label="Poznámka" value={d.note} onChange={(note) => set({ note })} />
      </div>
      <p className={`small ${d.isPrivate || rate > 0 ? 'muted' : 'yellow'}`} style={{ marginTop: 12 }}>
        {d.isPrivate ? 'Soukromá jízda se do zakázky nepočítá.' : rate > 0 ? `K fakturaci ${formatKc((d.km ?? 0) * rate)}` : d.vehicleId !== null && 'Tohle auto nebo stroj nemá sazbu za km, jízda se započítá za 0 Kč.'}
      </p>
    </Frame>
  );
}

function PurchaseForm({ orderId, data, original, ...rest }: FormProps<OrderExpense>) {
  const [d, setDraft] = useState<PurchaseDraft>(() => (original ? purchaseDraftOf(original) : newPurchaseDraft(todayIso(), data.settings.purchaseMarkupPct)));
  const set = (patch: Partial<PurchaseDraft>) => setDraft((x) => ({ ...x, ...patch }));
  return (
    <Frame title={original ? 'Upravit nákup / výdaj' : 'Přidat nákup / výdaj'} kind="purchase" id={original?.id ?? null} locked={original !== null && expenseLocked(original)} save={() => savePurchase(orderId, original, d)} {...rest}>
      <div className="form">
        <label>Datum</label><DateField value={d.date} onChange={(date) => set({ date })} />
        <label>Co</label><TextField label="Co se koupilo" placeholder="Např. roura 110" value={d.description} onChange={(description) => set({ description })} />
        <label>Kde</label><TextField label="Obchod" placeholder="Obchod" value={d.shop} onChange={(shop) => set({ shop })} />
        <label>Částka</label><span className="f"><NumberField className="num wide" label="Částka na dokladu" value={d.amountKc} onChange={(amountKc) => set({ amountKc })} /> Kč, jak je na dokladu</span>
        <label>Číslo dokladu</label><TextField label="Číslo dokladu" placeholder="Nepovinné" value={d.docNumber} onChange={(docNumber) => set({ docNumber })} />
        <label>Druh</label><span className="f"><Select label="Druh" value={d.category} options={Object.entries(EXPENSE_LABEL) as Option[]} onChange={(v) => set({ category: v as ExpenseCategory })} /></span>
        <label>Kdo platil</label><span className="f"><Select label="Kdo platil" value={d.paidBy === null ? '' : String(d.paidBy)} options={[['', 'Neuvedeno'], ...personOptions(data.people)]} onChange={(v) => set({ paidBy: v === '' ? null : Number(v) })} /></span>
        <label>Poznámka</label><TextField label="Poznámka" value={d.note} onChange={(note) => set({ note })} />
      </div>
      <div className="stack" style={{ gap: 10, marginTop: 14 }}>
        <Toggle label="Přeúčtovat zákazníkovi" hint={d.rebill ? 'Bude v „K fakturaci“ i na faktuře' : 'Jen náklad zakázky'} value={d.rebill} onChange={(rebill) => set({ rebill })} />
        {d.rebill && (
          <div className="form">
            <label>Přirážka</label>
            <span className="f"><NumberField label="Přirážka v procentech" value={d.markupPct} onChange={(v) => set({ markupPct: v ?? 0 })} /> %{d.amountKc !== null && <b className="yellow" style={{ marginLeft: 12 }}>zákazníkovi {formatKc(purchaseBillKc({ ...d, amountKc: d.amountKc }))}</b>}</span>
          </div>
        )}
        {d.rebill && data.order.priceMode === 'fixed' && <p className="small yellow">{FIXED_PRICE_HINT}</p>}
      </div>
    </Frame>
  );
}

function ItemForm({ orderId, data, original, ...rest }: FormProps<CustomItem>) {
  const [d, setDraft] = useState<ItemDraft>(() => (original ? itemDraftOf(original) : newItemDraft()));
  const set = (patch: Partial<ItemDraft>) => setDraft((x) => ({ ...x, ...patch }));
  return (
    <Frame title={original ? 'Upravit položku' : 'Přidat položku'} kind="item" id={original?.id ?? null} locked={!!original?.invoiceBatchId} save={() => saveCustomItem(orderId, original, d)} {...rest}>
      <p className="muted small" style={{ marginBottom: 12 }}>Vlastní položka k fakturaci, na faktuře bude samostatně.</p>
      <div className="form">
        <label>Popis</label><TextField label="Popis" placeholder="Např. odvoz suti" value={d.description} onChange={(description) => set({ description })} />
        <label>Množství</label>
        <span className="f"><NumberField label="Množství" value={d.quantity} onChange={(quantity) => set({ quantity })} /> <Select label="Jednotka" value={d.unit} options={ITEM_UNITS.map((u): Option => [u, u])} onChange={(unit) => set({ unit })} /></span>
        <label>Cena za jedn.</label><span className="f"><NumberField className="num wide" label="Cena za jednotku" value={d.unitPriceKc} onChange={(unitPriceKc) => set({ unitPriceKc })} /> Kč/{d.unit}</span>
        <label>Datum</label><span className="row" style={{ gap: 8 }}><DateField value={d.date ?? ''} onChange={(date) => set({ date: date || null })} /><span className="muted small">nepovinné</span></span>
        <label>Poznámka</label><TextField label="Poznámka" value={d.note} onChange={(note) => set({ note })} />
      </div>
      {d.quantity !== null && d.unitPriceKc !== null && <p className="yellow" style={{ marginTop: 12 }}><b>K fakturaci {formatKc(customItemKc({ quantity: d.quantity, unitPriceKc: d.unitPriceKc }))}</b>{data.order.priceMode === 'fixed' && ' nad pevnou cenu'}</p>}
    </Frame>
  );
}
