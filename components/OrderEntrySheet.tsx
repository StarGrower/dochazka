// „+ Přidat“ v zakázce: práce bez polohy, ruční jízda, nákup / výdaj a vlastní
// položka - nový záznam (záložky) i úprava. Pravidla a ukládání:
// packages/core/orderEntries.ts a orderWork.ts.
//
// Všechny druhy jsou v jednom okně schválně: iOS neumí zavřít jedno okno
// zespodu a ve stejnou chvíli otevřít druhé.

import { useEffect, useState, type ReactNode } from 'react';
import { Alert, StyleSheet, Text, TextInput, TouchableOpacity, View, type KeyboardTypeOptions } from 'react-native';

import BottomSheetModal from './BottomSheetModal';
import DatePickerSheet from './DatePickerSheet';
import { KEYBOARD_ACCESSORY_ID } from './KeyboardDoneAccessory';
import ToggleRow from './ToggleRow';
import { getSettings, listCategories } from '@/lib/db';
import { formatDayLong, formatKc, formatNumberCs, todayIso } from '@/lib/format';
import { formatDecimal, parseDecimal } from '@/lib/invoiceCalc';
import {
  deleteEntry,
  ENTRY_LABEL,
  FIXED_PRICE_HINT,
  itemDraftOf,
  listOrderEntries,
  newItemDraft,
  newPurchaseDraft,
  newTripDraft,
  purchaseDraftOf,
  saveCustomItem,
  saveManualTrip,
  savePurchase,
  tripDraftOf,
  type EntryKind,
  type ItemDraft,
  type ManualTrip,
  type ManualTripDraft,
  type PurchaseDraft,
} from '@/lib/orderEntries';
import { EXPENSE_LABEL } from '@/lib/orderReport';
import { customItemKc, purchaseBillKc } from '@/lib/orderStats';
import { deleteOrderWork, hoursFromTimes, orderWorkDraft, saveOrderWork, type OrderWorkDraft } from '@/lib/orderWork';
import { expenseLocked, getOrder, listPeople } from '@/lib/orders';
import { ITEM_UNITS, ME_ID, type AppSettings, type CustomItem, type DayWorkRecordWithCategory, type ExpenseCategory, type OrderExpense, type Person, type WorkCategory } from '@/lib/types';
import { colors, fonts, fs, MIN_TOUCH, radii } from '@/theme';

export interface EntryTarget {
  kind: EntryKind;
  id: number | null; // null = nový záznam
}

interface Props {
  orderId: number;
  target: EntryTarget | null; // null = zavřeno
  onClose: () => void;
  onSaved: () => void;
  onAssign?: () => void; // hromadné přiřazení už zapsané práce
}

interface Form {
  fixedPrice: boolean;
  categories: WorkCategory[]; // i smazané (úprava starého zápisu)
  people: Person[];
  settings: AppSettings;
  // upravovaný záznam (u nového všechno null)
  work: DayWorkRecordWithCategory | null;
  trip: ManualTrip | null;
  purchase: OrderExpense | null;
  item: CustomItem | null;
}

const TITLE: Record<EntryKind, string> = { work: 'PRÁCI', trip: 'JÍZDU', purchase: 'NÁKUP / VÝDAJ', item: 'POLOŽKU' };
const text = (n: number | null) => (n === null ? '' : formatDecimal(n));

export default function OrderEntrySheet({ orderId, target, onClose, onSaved, onAssign }: Props) {
  const [kind, setKind] = useState<EntryKind>('work');
  const [form, setForm] = useState<Form | null>(null);
  const [work, setWork] = useState<OrderWorkDraft | null>(null);
  const [trip, setTrip] = useState<ManualTripDraft | null>(null);
  const [purchase, setPurchase] = useState<PurchaseDraft | null>(null);
  const [item, setItem] = useState<ItemDraft | null>(null);
  // Čísla jako text, ať rozepsané „6,“ nezmizí.
  const [num, setNum] = useState({ hours: '', km: '', amount: '', markup: '', quantity: '', price: '' });
  const [pickingDate, setPickingDate] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (target === null) return;
    let live = true;
    const open = async () => {
      const [order, entries, categories, people, settings] = await Promise.all([getOrder(orderId), listOrderEntries(orderId), listCategories(true), listPeople(), getSettings()]);
      if (!live) return;
      const of = <T extends { id: number }>(k: EntryKind, list: T[]) => (target.kind === k && target.id !== null ? (list.find((x) => x.id === target.id) ?? null) : null);
      const f: Form = {
        fixedPrice: order?.priceMode === 'fixed',
        categories, people, settings,
        work: of('work', entries.work), trip: of('trip', entries.trips), purchase: of('purchase', entries.expenses), item: of('item', entries.items),
      };
      const w: OrderWorkDraft = f.work ? orderWorkDraft(f.work) : { date: todayIso(), categoryId: null, workerId: ME_ID, timeFrom: '', timeTo: '', hours: null, note: '' };
      const t = f.trip ? tripDraftOf(f.trip) : newTripDraft(todayIso(), categories);
      const p = f.purchase ? purchaseDraftOf(f.purchase) : newPurchaseDraft(todayIso(), settings.purchaseMarkupPct);
      const i = f.item ? itemDraftOf(f.item) : newItemDraft();
      setKind(target.kind);
      setWork(w);
      setTrip(t);
      setPurchase(p);
      setItem(i);
      setNum({ hours: f.work ? formatNumberCs(f.work.quantity) : '', km: text(t.km), amount: text(p.amountKc), markup: text(p.markupPct), quantity: text(i.quantity), price: text(i.unitPriceKc) });
      setPickingDate(false);
      setForm(f);
    };
    open().catch((e) => Alert.alert('Nejde otevřít', e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
      setForm(null);
    };
  }, [target, orderId]);

  const ready = target !== null && form && work && trip && purchase && item;
  const locked = !!form && ((kind === 'work' && !!form.work?.invoiceBatchId) || (kind === 'trip' && !!form.trip?.invoiced) || (kind === 'purchase' && !!form.purchase && expenseLocked(form.purchase)) || (kind === 'item' && !!form.item?.invoiceBatchId));
  const isNew = target?.id === null;

  const save = async () => {
    if (!ready || busy) return;
    setBusy(true);
    try {
      let warning: string | null = null;
      if (kind === 'work') warning = await saveOrderWork(orderId, form.work, { ...work, hours: parseDecimal(num.hours) });
      else if (kind === 'trip') await saveManualTrip(orderId, form.trip, { ...trip, km: parseDecimal(num.km) });
      else if (kind === 'purchase') await savePurchase(orderId, form.purchase, { ...purchase, amountKc: parseDecimal(num.amount), markupPct: num.markup.trim() ? (parseDecimal(num.markup) ?? NaN) : 0 });
      else await saveCustomItem(orderId, form.item, { ...item, quantity: parseDecimal(num.quantity), unitPriceKc: parseDecimal(num.price) });
      onClose();
      onSaved();
      if (warning) Alert.alert('Nevyřešená závada', warning);
    } catch (err) {
      Alert.alert('Nejde uložit', err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const remove = () =>
    Alert.alert('Smazat záznam?', 'Půjde vrátit v zakázce pod „Smazané“.', [
      { text: 'Zrušit', style: 'cancel' },
      {
        text: 'Smazat',
        style: 'destructive',
        onPress: async () => {
          try {
            if (kind === 'work') await deleteOrderWork(form!.work!);
            else await deleteEntry(kind, target!.id as number);
            onClose();
            onSaved();
          } catch (err) {
            Alert.alert('Nejde smazat', err instanceof Error ? err.message : String(err));
          }
        },
      },
    ]);

  const footer = (
    <View style={styles.footer}>
      {!isNew && !locked && (
        <TouchableOpacity style={styles.delete} disabled={!ready} onPress={remove}>
          <Text style={styles.deleteText}>SMAZAT</Text>
        </TouchableOpacity>
      )}
      <TouchableOpacity style={styles.cancel} onPress={onClose}>
        <Text style={styles.cancelText}>{locked ? 'Zavřít' : 'Zrušit'}</Text>
      </TouchableOpacity>
      {!locked && (
        <TouchableOpacity style={[styles.save, (busy || !ready) && styles.off]} disabled={busy || !ready} onPress={save}>
          <Text style={styles.saveText}>ULOŽIT</Text>
        </TouchableOpacity>
      )}
    </View>
  );

  // --- pole ---

  const label = (t: string) => <Text style={styles.label}>{t}</Text>;
  const input = (value: string, onChange: (t: string) => void, o: { hint?: string; keyboard?: KeyboardTypeOptions; multiline?: boolean; name?: string } = {}) => (
    <TextInput
      style={[styles.input, o.multiline && styles.note]}
      editable={!locked}
      value={value}
      onChangeText={onChange}
      placeholder={o.hint}
      accessibilityLabel={o.name ?? o.hint}
      placeholderTextColor={colors.textMuted}
      keyboardType={o.keyboard ?? 'default'}
      multiline={o.multiline}
      inputAccessoryViewID={KEYBOARD_ACCESSORY_ID}
    />
  );
  const decimal = (key: keyof typeof num, hint: string, unit: string) => (
    <View style={styles.row}>
      {input(num[key], (t) => setNum((n) => ({ ...n, [key]: t })), { hint, keyboard: 'decimal-pad' })}
      <Text style={styles.dash}>{unit}</Text>
    </View>
  );
  const chips = <T extends string | number | null>(options: { value: T; name: string; color?: string }[], value: T, onPick: (v: T) => void) => (
    <View style={styles.chips}>
      {options.map((o) => (
        <TouchableOpacity key={String(o.value)} disabled={locked} style={[styles.chip, value === o.value && styles.chipOn]} onPress={() => onPick(o.value)}>
          {o.color && <View style={[styles.swatch, { backgroundColor: o.color }]} />}
          <Text style={[styles.chipText, value === o.value && styles.chipTextOn]}>{o.name}</Text>
        </TouchableOpacity>
      ))}
    </View>
  );
  const dateField = (value: string | null) => (
    <TouchableOpacity style={styles.selector} disabled={locked} onPress={() => setPickingDate(true)}>
      <Text style={styles.selectorText}>{value ? formatDayLong(value) : 'bez data'}</Text>
      <Text style={styles.chevron}>›</Text>
    </TouchableOpacity>
  );
  const noteField = (value: string, onChange: (t: string) => void) => (
    <>
      {label('POZNÁMKA')}
      {input(value, onChange, { hint: 'Volitelně', multiline: true, name: 'Poznámka' })}
    </>
  );

  let body: ReactNode = null;
  let date: string | null = null;
  let setDate: (d: string) => void = () => {};
  if (ready) {
    const { categories, people, settings } = form;
    const persons = people.map((p) => ({ value: p.id as number | null, name: p.isMe ? 'Já' : p.name }));
    const machines = (current: number | null) => categories.filter((c) => !c.isDeleted || c.id === current);
    if (kind === 'work') {
      date = work.date;
      setDate = (d) => setWork({ ...work, date: d });
      const setTimes = (patch: { timeFrom?: string; timeTo?: string }) => {
        const next = { ...work, ...patch };
        setWork(next);
        const h = hoursFromTimes(next.timeFrom, next.timeTo, settings);
        if (h !== null) setNum((n) => ({ ...n, hours: formatNumberCs(h) }));
      };
      body = (
        <>
          <Text style={styles.hint}>Ruční záznam bez místa a polohy.</Text>
          {label('DATUM')}
          {dateField(work.date)}
          {label('PRÁCE / STROJ')}
          {chips(machines(work.categoryId).map((c) => ({ value: c.id as number | null, name: c.name, color: c.color })), work.categoryId, (categoryId) => setWork({ ...work, categoryId }))}
          {label('ČAS OD–DO, NEBO JEN HODINY')}
          <View style={styles.row}>
            {input(work.timeFrom, (timeFrom) => setTimes({ timeFrom }), { hint: 'od 7:00', keyboard: 'numbers-and-punctuation' })}
            <Text style={styles.dash}>–</Text>
            {input(work.timeTo, (timeTo) => setTimes({ timeTo }), { hint: 'do 15:30', keyboard: 'numbers-and-punctuation' })}
            {input(num.hours, (hours) => setNum((n) => ({ ...n, hours })), { hint: 'hodiny', keyboard: 'decimal-pad', name: 'Počet hodin' })}
            <Text style={styles.dash}>h</Text>
          </View>
          {label('KDO')}
          {chips(persons, work.workerId as number | null, (v) => setWork({ ...work, workerId: v as number }))}
          {noteField(work.note, (note) => setWork({ ...work, note }))}
        </>
      );
    } else if (kind === 'trip') {
      date = trip.date;
      setDate = (d) => setTrip({ ...trip, date: d });
      const vehicles = machines(trip.vehicleId).sort((a, b) => Number(b.rates.km > 0) - Number(a.rates.km > 0));
      const rate = vehicles.find((c) => c.id === trip.vehicleId)?.rates.km ?? 0;
      body = (
        <>
          <Text style={styles.hint}>Ruční jízda bez polohy a trasy. Km se účtují stejně jako u jízd z telefonu.</Text>
          {label('DATUM')}
          {dateField(trip.date)}
          {label('ODKUD → KAM')}
          <View style={styles.row}>
            {input(trip.from, (from) => setTrip({ ...trip, from }), { hint: 'odkud' })}
            <Text style={styles.dash}>→</Text>
            {input(trip.to, (to) => setTrip({ ...trip, to }), { hint: 'kam' })}
          </View>
          {label('KILOMETRY')}
          {decimal('km', 'počet km', 'km')}
          {label('AUTO / STROJ')}
          {chips(vehicles.map((c) => ({ value: c.id as number | null, name: c.rates.km > 0 ? `${c.name} · ${formatNumberCs(c.rates.km)} Kč/km` : c.name, color: c.color })), trip.vehicleId, (vehicleId) => setTrip({ ...trip, vehicleId }))}
          {label('KDO')}
          {chips(persons, trip.driverId as number | null, (v) => setTrip({ ...trip, driverId: v as number }))}
          {label('DRUH JÍZDY')}
          {chips([{ value: 'business', name: 'Služební' }, { value: 'private', name: 'Soukromá' }], trip.isPrivate ? 'private' : 'business', (v) => setTrip({ ...trip, isPrivate: v === 'private' }))}
          <Text style={trip.isPrivate || rate > 0 || trip.vehicleId === null ? styles.hint : styles.warn}>
            {trip.isPrivate ? 'Soukromá jízda se do zakázky nepočítá.' : rate > 0 ? `K fakturaci ${formatKc((parseDecimal(num.km) ?? 0) * rate)}` : trip.vehicleId !== null ? 'Tohle auto nebo stroj nemá sazbu za km, jízda se započítá za 0 Kč.' : ''}
          </Text>
          {noteField(trip.note, (note) => setTrip({ ...trip, note }))}
        </>
      );
    } else if (kind === 'purchase') {
      date = purchase.date;
      setDate = (d) => setPurchase({ ...purchase, date: d });
      const amount = parseDecimal(num.amount);
      body = (
        <>
          {label('DATUM')}
          {dateField(purchase.date)}
          {label('CO')}
          {input(purchase.description, (description) => setPurchase({ ...purchase, description }), { hint: 'např. roura 110' })}
          {label('KDE')}
          {input(purchase.shop, (shop) => setPurchase({ ...purchase, shop }), { hint: 'obchod' })}
          {label('ČÁSTKA, JAK JE NA DOKLADU')}
          {decimal('amount', 'částka', 'Kč')}
          {label('ČÍSLO DOKLADU')}
          {input(purchase.docNumber, (docNumber) => setPurchase({ ...purchase, docNumber }), { hint: 'nepovinné' })}
          {label('DRUH')}
          {chips((Object.keys(EXPENSE_LABEL) as ExpenseCategory[]).map((c) => ({ value: c, name: EXPENSE_LABEL[c] })), purchase.category, (category) => setPurchase({ ...purchase, category }))}
          {label('KDO PLATIL')}
          {chips([...persons, { value: null, name: 'Neuvedeno' }], purchase.paidBy, (paidBy) => setPurchase({ ...purchase, paidBy }))}
          <View style={styles.toggle}>
            <ToggleRow
              label="Přeúčtovat zákazníkovi"
              description={purchase.rebill ? 'Bude v „K fakturaci“ i na faktuře' : 'Jen náklad zakázky'}
              value={purchase.rebill}
              disabled={locked}
              onValueChange={(rebill) => setPurchase({ ...purchase, rebill })}
            />
          </View>
          {purchase.rebill && (
            <>
              {label('PŘIRÁŽKA')}
              {decimal('markup', '0', '%')}
              {amount !== null && <Text style={styles.sum}>Zákazníkovi {formatKc(purchaseBillKc({ rebill: true, amountKc: amount, markupPct: parseDecimal(num.markup) ?? 0 }))}</Text>}
              {form.fixedPrice && <Text style={styles.warn}>{FIXED_PRICE_HINT}</Text>}
            </>
          )}
          {noteField(purchase.note, (note) => setPurchase({ ...purchase, note }))}
        </>
      );
    } else {
      date = item.date;
      setDate = (d) => setItem({ ...item, date: d });
      const [quantity, price] = [parseDecimal(num.quantity), parseDecimal(num.price)];
      body = (
        <>
          <Text style={styles.hint}>Vlastní položka k fakturaci, na faktuře bude samostatně.</Text>
          {label('POPIS')}
          {input(item.description, (description) => setItem({ ...item, description }), { hint: 'např. odvoz suti' })}
          {label('MNOŽSTVÍ')}
          {decimal('quantity', 'množství', item.unit)}
          <View style={styles.units}>{chips(ITEM_UNITS.map((u) => ({ value: u as string, name: u })), item.unit, (unit) => setItem({ ...item, unit }))}</View>
          {label('CENA ZA JEDNOTKU')}
          {decimal('price', 'cena', `Kč/${item.unit}`)}
          {quantity !== null && price !== null && <Text style={styles.sum}>K fakturaci {formatKc(customItemKc({ quantity, unitPriceKc: price }))}{form.fixedPrice ? ' nad pevnou cenu' : ''}</Text>}
          {label('DATUM (NEPOVINNÉ)')}
          {dateField(item.date)}
          {item.date !== null && !locked && (
            <TouchableOpacity style={styles.linkRow} onPress={() => setItem({ ...item, date: null })}>
              <Text style={styles.link}>Bez data</Text>
            </TouchableOpacity>
          )}
          {noteField(item.note, (note) => setItem({ ...item, note }))}
        </>
      );
    }
  }

  return (
    <BottomSheetModal visible={target !== null} onClose={onClose} footer={footer}>
      <Text style={styles.title}>
        {isNew ? 'PŘIDAT' : 'UPRAVIT'} {TITLE[kind]}
      </Text>
      {isNew && (
        <View style={[styles.chips, styles.tabs]}>
          {(Object.keys(ENTRY_LABEL) as EntryKind[]).map((k) => (
            <TouchableOpacity key={k} style={[styles.chip, styles.tab, kind === k && styles.chipOn]} accessibilityRole="tab" accessibilityState={{ selected: kind === k }} onPress={() => setKind(k)}>
              <Text style={[styles.chipText, kind === k && styles.chipTextOn]}>{ENTRY_LABEL[k]}</Text>
            </TouchableOpacity>
          ))}
        </View>
      )}
      {isNew && kind === 'work' && onAssign && (
        <TouchableOpacity style={styles.linkRow} onPress={onAssign}>
          <Text style={styles.link}>Vybrat už zapsanou práci bez zakázky ›</Text>
        </TouchableOpacity>
      )}
      {locked && <Text style={styles.warn}>Už je vyfakturováno, měnit nejde.</Text>}
      {body}
      <DatePickerSheet
        visible={pickingDate}
        title="DATUM"
        valueIso={date ?? todayIso()}
        onSelect={(d) => {
          setDate(d);
          setPickingDate(false);
        }}
        onClose={() => setPickingDate(false)}
      />
    </BottomSheetModal>
  );
}

const styles = StyleSheet.create({
  title: { color: colors.text, fontFamily: fonts.headingBold, fontSize: fs(16), letterSpacing: 1 },
  tabs: { marginTop: 10 },
  tab: { flexGrow: 1, justifyContent: 'center' },
  toggle: { marginTop: 14 },
  units: { marginTop: 8 },
  hint: { color: colors.textMuted, fontFamily: fonts.body, fontSize: fs(12), marginTop: 6 },
  warn: { color: colors.accent, fontFamily: fonts.bodySemiBold, fontSize: fs(12), marginTop: 8 },
  sum: { color: colors.accent, fontFamily: fonts.headingBold, fontSize: fs(17), marginTop: 8 },
  linkRow: { minHeight: MIN_TOUCH, justifyContent: 'center' },
  link: { color: colors.accent, fontFamily: fonts.bodySemiBold, fontSize: fs(13) },
  label: { color: colors.textMuted, fontFamily: fonts.headingBold, fontSize: fs(12), letterSpacing: 1, marginTop: 14, marginBottom: 6 },
  selector: { minHeight: MIN_TOUCH, borderRadius: radii.card, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  selectorText: { color: colors.text, fontFamily: fonts.bodySemiBold, fontSize: fs(14) },
  chevron: { color: colors.textMuted, fontSize: fs(20) },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: MIN_TOUCH, paddingHorizontal: 12, borderRadius: radii.card, borderWidth: 1, borderColor: colors.border, flexDirection: 'row', alignItems: 'center', gap: 8 },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { color: colors.text, fontFamily: fonts.bodySemiBold, fontSize: fs(14) },
  chipTextOn: { color: colors.onAccent },
  swatch: { width: 10, height: 10, borderRadius: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  // flexGrow, ne flex: v poli na celou šířku (mimo řádek) by flex stáhl výšku
  input: { flexGrow: 1, flexShrink: 1, minWidth: 0, minHeight: MIN_TOUCH, borderRadius: radii.card, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 12, color: colors.text, fontFamily: fonts.body, fontSize: fs(16), backgroundColor: colors.background },
  dash: { color: colors.textMuted, fontFamily: fonts.body, fontSize: fs(16) },
  note: { minHeight: 64, paddingVertical: 10, textAlignVertical: 'top', marginBottom: 12 },
  footer: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  save: { flex: 1, height: 52, borderRadius: radii.card, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  saveText: { color: colors.onAccent, fontFamily: fonts.headingBold, fontSize: fs(19), letterSpacing: 0.95 },
  off: { opacity: 0.4 },
  cancel: { height: 52, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center' },
  cancelText: { color: colors.textMuted, fontFamily: fonts.body, fontSize: fs(15) },
  delete: { height: 52, paddingHorizontal: 14, borderRadius: radii.card, borderWidth: 1, borderColor: colors.danger, alignItems: 'center', justifyContent: 'center' },
  deleteText: { color: colors.danger, fontFamily: fonts.headingBold, fontSize: fs(15), letterSpacing: 1 },
});
