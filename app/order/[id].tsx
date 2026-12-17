// Detail zakázky (etapa 5) - podle předlohy private/predloha-zakazky.html
// ("DETAIL ZAKÁZKY"): hlavička se stavem, NEVYFAKTUROVÁNO s rozpočtem,
// K FAKTURACI (stroje/práce/km), NÁKLADY A VÝSLEDEK, LIDÉ, PŘIPRAVIT
// PODKLAD K FAKTUŘE. Navíc (zadání): výdaje, podklady k faktuře a jejich
// platba, rozpad po dnech, exporty pro odběratele a interní.

import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';

import BottomSheetModal from '@/components/BottomSheetModal';
import DayOrderRow from '@/components/DayOrderRow';
import SafeScreen from '@/components/SafeScreen';
import { KEYBOARD_ACCESSORY_ID } from '@/components/KeyboardDoneAccessory';
import OrderBadge from '@/components/OrderBadge';
import OrderWorkSheet from '@/components/OrderWorkSheet';
import PdfPreview from '@/components/PdfPreview';
import ToggleRow from '@/components/ToggleRow';
import { getSettings, listCategories, updateSettings } from '@/lib/db';
import { formatHodiny, formatKc, formatNumberCs, toIsoDate } from '@/lib/format';
import { syncInvoiceReminders } from '@/lib/invoiceReminders';
import { ITEM_EXPENSES, ITEM_FUEL, ITEM_KM, itemOfCategory, itemOfPerson } from '@/lib/orderItems';
import { EXPENSE_LABEL, orderReportHtml, orderReportXlsx, type OrderReportKind } from '@/lib/orderReport';
import {
  addExpense,
  createInvoiceBatch,
  deleteExpense,
  deleteInvoiceBatch,
  getOrderDetail,
  listClients,
  listPeople,
  orderPeriod,
  setInvoiceBatchPaid,
  type OrderDetail,
} from '@/lib/orders';
import { BUDGET_WARN_PCT } from '@/lib/orderStats';
import { listOrderWork } from '@/lib/orderWork';
import { safeFileName, shareBytes, sharePdfFromHtml, XLSX_MIME } from '@/lib/shareFile';
import { ME_ID, type AppSettings, type Client, type DayOrder, type DayWorkRecordWithCategory, type ExpenseCategory, type Person, type WorkCategory } from '@/lib/types';
import { recordAmountKc } from '@/lib/workCalc';
import { colors, fonts, fs, MIN_TOUCH, radii } from '@/theme';

const SHEET_CLOSE_MS = 400; // animace zavření okna zespodu

const czDate = (iso: string | null) => (iso ? `${Number(iso.slice(8, 10))}. ${Number(iso.slice(5, 7))}.` : '');
const czDateYear = (iso: string) => `${Number(iso.slice(8, 10))}. ${Number(iso.slice(5, 7))}. ${iso.slice(0, 4)}`;

export default function OrderDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const orderId = Number(id);
  const [detail, setDetail] = useState<OrderDetail | null>(null);
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [expense, setExpense] = useState({ amount: '', description: '', category: 'material' as ExpenseCategory, date: toIsoDate(new Date()) });
  const [invoiceOpen, setInvoiceOpen] = useState(false);
  const [invoiceNote, setInvoiceNote] = useState('');
  const [exportOpen, setExportOpen] = useState(false);
  // Poznámky ke dnům jen do interního exportu (pro odběratele nikdy).
  const [exportNotes, setExportNotes] = useState(true);
  // Řazení dnů v interním exportu - poslední volba se pamatuje (společná s výkazem pro šéfa).
  const [dayOrder, setDayOrder] = useState<DayOrder>('asc');
  // Náhled PDF exportu (sdílení až z náhledu); HTML se přegeneruje po změně volby.
  const [preview, setPreview] = useState<{ kind: OrderReportKind; detail: OrderDetail; client: Client | null; settings: AppSettings; html: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [people, setPeople] = useState<Person[]>([]);
  const [workerFilter, setWorkerFilter] = useState<number | null>(null);
  // Práce zapsaná přímo v zakázce, bez polohy (packages/core/orderWork.ts).
  const [work, setWork] = useState<DayWorkRecordWithCategory[]>([]);
  const [workTarget, setWorkTarget] = useState<DayWorkRecordWithCategory | 'new' | null>(null);
  const [categories, setCategories] = useState<WorkCategory[]>([]);
  const [settings, setSettings] = useState<AppSettings | null>(null);

  const load = useCallback(async () => {
    setDetail(await getOrderDetail(orderId, workerFilter));
    setPeople(await listPeople());
    const s = await getSettings();
    setSettings(s);
    setDayOrder(s.reportDayOrder);
    setWork(await listOrderWork(orderId));
    setCategories(await listCategories(true));
  }, [orderId, workerFilter]);

  // useCallback je NUTNÝ - bez něj se `load` spustí po každém překreslení (oprava 2).
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  if (!detail) {
    return (
      <SafeScreen style={styles.container}>
        <ActivityIndicator color={colors.accent} style={styles.loading} />
      </SafeScreen>
    );
  }
  const { order, stats } = detail;
  const period = orderPeriod(detail);
  const periodLabel = period.from === period.to ? czDate(period.from) : `${czDate(period.from)} – ${period.to ? czDate(period.to) : 'dosud'}`;
  const subtitle = [order.clientName, periodLabel].filter(Boolean).join(' · ');
  const budget = order.budgetKc;
  const warn = stats.budgetPct !== null && stats.budgetPct >= BUDGET_WARN_PCT;
  // Pevná cena se fakturuje za celou zakázku, ne po pracovnících.
  const invoiceBlocked = workerFilter !== null && order.priceMode === 'fixed';
  const workerName = workerFilter !== null ? people.find((p) => p.id === workerFilter)?.name : null;

  // Rozklik řádku až k záznamům; filtr osob platí i tam.
  const openItem = (item: string) => router.push(`/order/item?id=${order.id}&item=${item}${workerFilter !== null ? `&worker=${workerFilter}` : ''}`);

  const saveExpense = async () => {
    const amountKc = Number(expense.amount.replace(',', '.').replace(/\s/g, ''));
    if (!(amountKc > 0)) {
      Alert.alert('Chybí částka', 'Zadej částku výdaje v Kč.');
      return;
    }
    await addExpense(order.id, { date: expense.date, amountKc, description: expense.description.trim(), category: expense.category });
    setExpenseOpen(false);
    setExpense({ amount: '', description: '', category: 'material', date: toIsoDate(new Date()) });
    await load();
  };

  const confirmInvoice = async () => {
    setBusy(true);
    try {
      await createInvoiceBatch(order, stats.unbilledKc, invoiceNote.trim(), workerFilter);
      setInvoiceOpen(false);
      setInvoiceNote('');
      await load();
      Alert.alert('Podklad vytvořen', 'Položky jsou označené jako vyfakturované. Chceš poslat podklad odběrateli?', [
        { text: 'Později', style: 'cancel' },
        { text: 'PDF pro odběratele', onPress: () => runExport('client', 'pdf') },
      ]);
    } finally {
      setBusy(false);
    }
  };

  const runExport = async (kind: OrderReportKind, format: 'pdf' | 'xlsx') => {
    // iOS neotevře druhý modal, dokud se okno exportu nezavře.
    const sheetClosed = new Promise((resolve) => setTimeout(resolve, SHEET_CLOSE_MS));
    setExportOpen(false);
    setBusy(true);
    try {
      const fresh = (await getOrderDetail(order.id, workerFilter)) ?? detail;
      const base = `Zakazka-${safeFileName(order.name)}-${kind === 'client' ? 'pro-odberatele' : 'interni'}`;
      if (format === 'pdf') {
        const [settings, clients] = await Promise.all([getSettings(), listClients()]);
        const client = clients.find((c) => c.id === order.clientId) ?? null;
        const html = orderReportHtml(fresh, kind, settings, client, workerName ?? null, kind === 'internal' && exportNotes, dayOrder);
        await sheetClosed;
        setPreview({ kind, detail: fresh, client, settings, html });
      } else {
        await shareBytes(orderReportXlsx(fresh, kind, kind === 'internal' && exportNotes, dayOrder), `${base}.xlsx`, XLSX_MIME, 'Odeslat přehled zakázky');
      }
    } catch (err) {
      Alert.alert('Export se nepovedl', err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const previewHtml = (p: NonNullable<typeof preview>, notes: boolean, order: DayOrder) =>
    orderReportHtml(p.detail, p.kind, p.settings, p.client, workerName ?? null, p.kind === 'internal' && notes, order);

  const togglePreviewNotes = (next: boolean) => {
    setExportNotes(next);
    if (preview) setPreview({ ...preview, html: previewHtml(preview, next, dayOrder) });
  };

  const changeDayOrder = (next: DayOrder) => {
    setDayOrder(next);
    updateSettings({ reportDayOrder: next });
    if (preview) setPreview({ ...preview, html: previewHtml(preview, exportNotes, next) });
  };

  const sharePreview = async (p: NonNullable<typeof preview>) => {
    try {
      const base = `Zakazka-${safeFileName(order.name)}-${p.kind === 'client' ? 'pro-odberatele' : 'interni'}`;
      await sharePdfFromHtml(p.html, base, 'Odeslat přehled zakázky');
    } catch (err) {
      Alert.alert('Sdílení se nepovedlo', err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <SafeScreen style={styles.container}>
      <View style={styles.top}>
        <TouchableOpacity style={styles.back} onPress={() => router.back()} hitSlop={8} accessibilityLabel="Zpět">
          <Text style={styles.backText}>‹</Text>
        </TouchableOpacity>
        <View style={styles.titleBlock}>
          <Text style={styles.h1}>{order.name.toUpperCase()}</Text>
          {!!subtitle && <Text style={styles.sub}>{subtitle}</Text>}
        </View>
        <OrderBadge status={order.status} />
      </View>

      <ScrollView contentContainerStyle={styles.sc}>
        {people.length > 1 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.workerRow}>
            {[{ id: null as number | null, name: 'Všichni' }, ...people].map((p) => (
              <TouchableOpacity key={p.id ?? 'all'} style={[styles.chip, workerFilter === p.id && styles.chipOn]} onPress={() => setWorkerFilter(p.id)}>
                <Text style={[styles.chipText, workerFilter === p.id && styles.chipTextOn]}>{p.name}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        )}
        {workerName && <Text style={styles.filterHint}>Jen práce: {workerName} (bez výdajů zakázky; přejezdy, kde řídil)</Text>}
        <View style={styles.hero}>
          <Text style={styles.hl}>NEVYFAKTUROVÁNO</Text>
          <Text style={styles.hv}>{formatKc(stats.unbilledKc)}</Text>
          {budget !== null && stats.budgetPct !== null ? (
            <>
              <View style={styles.bar}>
                <View style={[styles.barFill, { width: `${Math.min(100, stats.budgetPct)}%` }, warn && styles.barWarn]} />
              </View>
              <View style={styles.bl}>
                <Text style={styles.blText}>
                  Celkem {formatKc(stats.ratesTotalKc)} z rozpočtu {formatKc(budget)}
                </Text>
                <Text style={[styles.blText, warn && styles.warnText]}>{Math.round(stats.budgetPct)} %</Text>
              </View>
              {warn && <Text style={styles.warnText}>Blíží se rozpočet - zkontroluj zbývající práce.</Text>}
            </>
          ) : (
            <Text style={styles.blText}>
              Celkem {formatKc(stats.billableKc)}
              {order.priceMode === 'fixed' ? ' (pevná cena)' : ''}
            </Text>
          )}
        </View>

        <Text style={styles.section}>K FAKTURACI</Text>
        <View style={styles.tb}>
          {stats.lines.map((l, i) => (
            <TouchableOpacity key={l.categoryId} style={[styles.row, styles.open, i === 0 && styles.rowFirst]} onPress={() => openItem(itemOfCategory(l.categoryId))}>
              <View style={styles.rn}>
                <View style={[styles.sw, { backgroundColor: l.color }]} />
                <Text style={styles.rowText}>{l.name}</Text>
                <Text style={styles.rq}>{l.quantityLabel}</Text>
              </View>
              <Text style={styles.rv}>{formatKc(l.amountKc)} ›</Text>
            </TouchableOpacity>
          ))}
          {stats.km > 0 && (
            <TouchableOpacity style={[styles.row, styles.open, stats.lines.length === 0 && styles.rowFirst]} onPress={() => openItem(ITEM_KM)}>
              <View style={styles.rn}>
                <View style={[styles.sw, { backgroundColor: colors.textMuted }]} />
                <Text style={styles.rowText}>Kilometry</Text>
                <Text style={styles.rq}>{formatNumberCs(Math.round(stats.km))} km</Text>
              </View>
              <Text style={styles.rv}>{formatKc(stats.kmAmountKc)} ›</Text>
            </TouchableOpacity>
          )}
          {stats.lines.length === 0 && stats.km === 0 && <Text style={styles.emptyRow}>Zatím žádné zápisy na místech zakázky.</Text>}
          <View style={styles.row}>
            <Text style={[styles.rowText, styles.tot]}>Celkem{order.priceMode === 'fixed' ? ' (pevná cena)' : ''}</Text>
            <Text style={[styles.rv, styles.rvY]}>{formatKc(stats.billableKc)}</Text>
          </View>
        </View>

        <Text style={styles.section}>NÁKLADY A VÝSLEDEK</Text>
        <View style={styles.tb}>
          <TouchableOpacity style={[styles.row, styles.open, styles.rowFirst]} onPress={() => openItem(ITEM_FUEL)}>
            <View style={styles.rn}>
              <Text style={styles.rowText}>Palivo</Text>
              <Text style={styles.rq}>{formatNumberCs(Math.round(stats.fuelLiters))} l</Text>
            </View>
            <Text style={styles.rv}>{formatKc(-stats.fuelCostKc)} ›</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.row, styles.open]} onPress={() => openItem(ITEM_EXPENSES)}>
            <View style={styles.rn}>
              <Text style={styles.rowText}>Výdaje</Text>
              <Text style={styles.rq}>{stats.expensesByCategory.map((e) => EXPENSE_LABEL[e.category].toLowerCase()).join(', ')}</Text>
            </View>
            <Text style={styles.rv}>{formatKc(-stats.expensesKc)} ›</Text>
          </TouchableOpacity>
          <View style={styles.row}>
            <View style={styles.rn}>
              <Text style={[styles.rowText, styles.tot]}>Výsledek</Text>
              {stats.kcPerHour !== null && <Text style={styles.rq}>{formatKc(stats.kcPerHour)}/h</Text>}
            </View>
            <Text style={[styles.rv, styles.rvY]}>{formatKc(stats.resultKc)}</Text>
          </View>
        </View>

        {stats.people.length > 0 && (
          <>
            <Text style={styles.section}>LIDÉ</Text>
            <View style={styles.tb}>
              {stats.people.map((p, i) => (
                <TouchableOpacity key={p.id} style={[styles.row, styles.open, i === 0 && styles.rowFirst]} onPress={() => openItem(itemOfPerson(p.id))}>
                  <Text style={styles.rowText}>{p.name}</Text>
                  <Text style={styles.rv}>{formatHodiny(p.hours)} ›</Text>
                </TouchableOpacity>
              ))}
            </View>
          </>
        )}

        <View style={styles.sectionRow}>
          <Text style={styles.section}>PRÁCE BEZ POLOHY</Text>
          <TouchableOpacity onPress={() => setWorkTarget('new')} hitSlop={8}>
            <Text style={styles.link}>+ Přidat práci</Text>
          </TouchableOpacity>
        </View>
        <View style={styles.tb}>
          {work.length === 0 && <Text style={styles.emptyRow}>Nic zapsaného ručně v zakázce.</Text>}
          {work.map((w, i) => (
            <TouchableOpacity key={w.id} style={[styles.row, i === 0 && styles.rowFirst]} onPress={() => setWorkTarget(w)}>
              <View style={styles.rn}>
                <Text style={styles.rowText}>{czDate(w.date)}</Text>
                <Text style={styles.rq}>
                  {[w.categoryName, formatHodiny(w.quantity), w.workerId !== ME_ID ? people.find((p) => p.id === w.workerId)?.name : null, w.note.trim() || null, w.invoiceBatchId ? 'vyfakturováno' : null].filter(Boolean).join(' · ')}
                </Text>
              </View>
              <Text style={styles.rv}>{formatKc(recordAmountKc(w))} ›</Text>
            </TouchableOpacity>
          ))}
        </View>

        <View style={styles.sectionRow}>
          <Text style={styles.section}>VÝDAJE</Text>
          <TouchableOpacity onPress={() => setExpenseOpen(true)} hitSlop={8}>
            <Text style={styles.link}>+ Přidat výdaj</Text>
          </TouchableOpacity>
        </View>
        <View style={styles.tb}>
          {detail.expenses.length === 0 && <Text style={styles.emptyRow}>Žádné výdaje.</Text>}
          {detail.expenses.map((e, i) => (
            <TouchableOpacity
              key={e.id}
              style={[styles.row, i === 0 && styles.rowFirst]}
              onLongPress={() =>
                Alert.alert('Smazat výdaj', `${e.description || EXPENSE_LABEL[e.category]} · ${formatKc(e.amountKc)}`, [
                  { text: 'Zrušit', style: 'cancel' },
                  { text: 'Smazat', style: 'destructive', onPress: async () => { await deleteExpense(e.id); await load(); } },
                ])
              }
            >
              <View style={styles.rn}>
                <Text style={styles.rowText}>{czDate(e.date)}</Text>
                <Text style={styles.rq}>
                  {EXPENSE_LABEL[e.category]}
                  {e.description ? ` · ${e.description}` : ''}
                  {e.invoiceBatchId ? ' · vyúčtováno' : ''}
                </Text>
              </View>
              <Text style={styles.rv}>{formatKc(e.amountKc)}</Text>
            </TouchableOpacity>
          ))}
        </View>

        {detail.batches.length > 0 && (
          <>
            <Text style={styles.section}>PODKLADY K FAKTUŘE</Text>
            <View style={styles.tb}>
              {detail.batches.map((b, i) => (
                <View key={b.id} style={[styles.row, i === 0 && styles.rowFirst]}>
                  <View style={styles.rn}>
                    <Text style={styles.rowText}>{czDateYear(toIsoDate(new Date(b.createdAt)))}</Text>
                    <Text style={styles.rq}>{b.status === 'paid' ? `zaplaceno ${b.paidAt ? czDate(toIsoDate(new Date(b.paidAt))) : ''}` : 'čeká na platbu'}</Text>
                  </View>
                  <TouchableOpacity
                    onPress={() =>
                      Alert.alert(`Podklad ${formatKc(b.totalKc)}`, [b.note, b.note.startsWith('Faktura č.') ? 'Zrušením podkladu se zruší i faktura (zůstane v seznamu jako zrušená).' : ''].filter(Boolean).join('\n\n') || undefined, [
                        { text: 'Zavřít', style: 'cancel' },
                        { text: b.status === 'paid' ? 'Označit nezaplaceno' : 'Označit zaplaceno', onPress: async () => { await setInvoiceBatchPaid(b, b.status !== 'paid'); syncInvoiceReminders(); await load(); } },
                        { text: 'Zrušit podklad', style: 'destructive', onPress: async () => { await deleteInvoiceBatch(b); syncInvoiceReminders(); await load(); } },
                      ])
                    }
                  >
                    <Text style={[styles.rv, b.status === 'paid' ? styles.paid : styles.rvY]}>{formatKc(b.totalKc)} ›</Text>
                  </TouchableOpacity>
                </View>
              ))}
            </View>
          </>
        )}

        {stats.days.length > 0 && (
          <>
            <Text style={styles.section}>PO DNECH</Text>
            <View style={styles.tb}>
              {stats.days.slice(0, 31).map((x, i) => (
                <TouchableOpacity key={x.date} style={[styles.row, i === 0 && styles.rowFirst]} onPress={() => router.push(`/day/${x.date}`)}>
                  <View style={styles.rn}>
                    <Text style={styles.rowText}>{czDateYear(x.date)}</Text>
                    {/* celý text poznámky je v detailu dne */}
                    {!!x.note && (
                      <Text style={styles.noteIcon} accessibilityLabel="Den má poznámku">
                        ✎
                      </Text>
                    )}
                  </View>
                  <Text style={styles.rv}>
                    {x.hours > 0 ? `${formatHodiny(x.hours)} · ` : ''}
                    {formatKc(x.amountKc)} ›
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </>
        )}

        <TouchableOpacity style={styles.assignBtn} onPress={() => router.push(`/order/assign?id=${order.id}`)}>
          <Text style={styles.assignText}>+ Přidat nepřiřazenou práci</Text>
        </TouchableOpacity>

        <View style={styles.actions}>
          <TouchableOpacity style={styles.secondary} onPress={() => setExportOpen(true)}>
            <Text style={styles.secondaryText}>Export</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.secondary} onPress={() => router.push(`/order/edit?id=${order.id}`)}>
            <Text style={styles.secondaryText}>Upravit zakázku</Text>
          </TouchableOpacity>
        </View>
        {workerFilter === null && (
          <TouchableOpacity
            style={[styles.secondary, (stats.unbilledKc < 0.5 || busy) && styles.ctaDisabled]}
            disabled={stats.unbilledKc < 0.5 || busy}
            onPress={() => setInvoiceOpen(true)}
          >
            <Text style={styles.secondaryText}>Jen podklad k faktuře (bez faktury)</Text>
          </TouchableOpacity>
        )}
      </ScrollView>

      {/* Faktura za celou zakázku; s filtrem pracovníka jen podklad. */}
      <TouchableOpacity
        style={[styles.cta, (stats.unbilledKc < 0.5 || invoiceBlocked) && styles.ctaDisabled]}
        disabled={stats.unbilledKc < 0.5 || busy || invoiceBlocked}
        onPress={() => (workerFilter === null ? router.push(`/invoice/edit?orderId=${order.id}`) : setInvoiceOpen(true))}
      >
        {busy ? (
          <ActivityIndicator color={colors.onAccent} />
        ) : (
          <Text style={styles.ctaText}>{invoiceBlocked ? 'PEVNÁ CENA - PODKLAD ZA CELOU ZAKÁZKU' : workerName ? `PODKLAD K FAKTUŘE · ${workerName.toUpperCase()}` : 'VYSTAVIT FAKTURU'}</Text>
        )}
      </TouchableOpacity>

      <BottomSheetModal
        visible={invoiceOpen}
        onClose={() => setInvoiceOpen(false)}
        footer={
          <View style={styles.footerRow}>
            <TouchableOpacity style={styles.footerCancel} onPress={() => setInvoiceOpen(false)}>
              <Text style={styles.footerCancelText}>Zrušit</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.footerCta} onPress={confirmInvoice}>
              <Text style={styles.ctaText}>OZNAČIT VYFAKTUROVÁNO</Text>
            </TouchableOpacity>
          </View>
        }
      >
        <Text style={styles.modalTitle}>PODKLAD K FAKTUŘE</Text>
        <Text style={styles.hint}>
          {workerName
            ? `Nevyfakturovaná práce pracovníka ${workerName} (a přejezdy, kde řídil) se označí jako vyfakturovaná. Výdaje zakázky zůstanou pro podklad bez filtru.`
            : 'Všechno nevyfakturované od posledního podkladu se označí jako vyfakturované - nic se nevyúčtuje dvakrát. Podklad jde zrušit.'}
        </Text>
        <Text style={styles.modalBig}>{formatKc(stats.unbilledKc)}</Text>
        <TextInput
          style={styles.input}
          value={invoiceNote}
          onChangeText={setInvoiceNote}
          placeholder="Poznámka (např. číslo faktury)"
          placeholderTextColor={colors.textMuted}
          inputAccessoryViewID={KEYBOARD_ACCESSORY_ID}
        />
      </BottomSheetModal>

      <BottomSheetModal
        visible={expenseOpen}
        onClose={() => setExpenseOpen(false)}
        footer={
          <View style={styles.footerRow}>
            <TouchableOpacity style={styles.footerCancel} onPress={() => setExpenseOpen(false)}>
              <Text style={styles.footerCancelText}>Zrušit</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.footerCta} onPress={saveExpense}>
              <Text style={styles.ctaText}>ULOŽIT VÝDAJ</Text>
            </TouchableOpacity>
          </View>
        }
      >
        <Text style={styles.modalTitle}>VÝDAJ K ZAKÁZCE</Text>
        <View style={styles.chips}>
          {(Object.keys(EXPENSE_LABEL) as ExpenseCategory[]).map((c) => (
            <TouchableOpacity key={c} style={[styles.chip, expense.category === c && styles.chipOn]} onPress={() => setExpense((e) => ({ ...e, category: c }))}>
              <Text style={[styles.chipText, expense.category === c && styles.chipTextOn]}>{EXPENSE_LABEL[c]}</Text>
            </TouchableOpacity>
          ))}
        </View>
        <TextInput
          style={styles.input}
          value={expense.amount}
          onChangeText={(t) => setExpense((e) => ({ ...e, amount: t }))}
          placeholder="Částka Kč"
          placeholderTextColor={colors.textMuted}
          keyboardType="decimal-pad"
          inputAccessoryViewID={KEYBOARD_ACCESSORY_ID}
        />
        <TextInput
          style={styles.input}
          value={expense.description}
          onChangeText={(t) => setExpense((e) => ({ ...e, description: t }))}
          placeholder="Popis (např. štěrk 8 t)"
          placeholderTextColor={colors.textMuted}
          inputAccessoryViewID={KEYBOARD_ACCESSORY_ID}
        />
      </BottomSheetModal>

      <BottomSheetModal visible={exportOpen} onClose={() => setExportOpen(false)}>
        <Text style={styles.modalTitle}>EXPORT ZAKÁZKY</Text>
        <Text style={styles.hint}>Pro odběratele: bez nákladů, s logem a tvými údaji. Interní: s náklady, výsledkem, lidmi a dny.</Text>
        <View style={styles.exportToggle}>
          <ToggleRow
            label="Zahrnout poznámky ke dnům"
            description="Interní export (PDF jde změnit i v náhledu); pro odběratele se poznámky nevypíšou"
            value={exportNotes}
            onValueChange={setExportNotes}
          />
          <DayOrderRow value={dayOrder} onChange={changeDayOrder} />
        </View>
        {(['client', 'internal'] as OrderReportKind[]).map((kind) => (
          <View key={kind} style={styles.exportRow}>
            <Text style={styles.exportLabel}>{kind === 'client' ? 'Pro odběratele' : 'Interní'}</Text>
            <TouchableOpacity style={styles.exportBtn} onPress={() => runExport(kind, 'pdf')}>
              <Text style={styles.secondaryText}>PDF</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.exportBtn} onPress={() => runExport(kind, 'xlsx')}>
              <Text style={styles.secondaryText}>Excel</Text>
            </TouchableOpacity>
          </View>
        ))}
        {/* Stejný výkaz po dnech jako za období, jde přidat i další zakázky. */}
        <TouchableOpacity
          style={[styles.assignBtn, styles.shareDays]}
          onPress={() => {
            setExportOpen(false);
            setTimeout(() => router.push(`/settings/vykaz?orderId=${order.id}`), SHEET_CLOSE_MS);
          }}
        >
          <Text style={styles.assignText}>Výkaz po dnech (i s dalšími zakázkami)</Text>
        </TouchableOpacity>
      </BottomSheetModal>
      <OrderWorkSheet orderId={order.id} target={workTarget} categories={categories} people={people} settings={settings} onClose={() => setWorkTarget(null)} onSaved={load} />
      <PdfPreview
        html={preview?.html ?? null}
        title={preview?.kind === 'client' ? 'PRO ODBĚRATELE' : 'INTERNÍ PŘEHLED'}
        dayOrder={preview?.kind === 'internal' ? { value: dayOrder, onChange: changeDayOrder } : undefined}
        options={preview?.kind === 'internal' ? [{ label: 'Zahrnout poznámky ke dnům', value: exportNotes, onChange: togglePreviewNotes }] : []}
        actions={preview ? [{ label: 'SDÍLET', onPress: () => sharePreview(preview), primary: true }] : []}
        onClose={() => setPreview(null)}
      />
    </SafeScreen>
  );
}

// Rozměry podle předlohy (.top, .hero/.hv/.hl, .tb/.row/.rv, .cta).
const styles = StyleSheet.create({
  footerRow: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  footerCta: { flex: 1, height: 52, borderRadius: radii.card, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  footerCancel: { height: 52, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center' },
  footerCancelText: { color: colors.textMuted, fontFamily: fonts.body, fontSize: fs(15) },
  container: { flex: 1, backgroundColor: colors.background },
  loading: { marginTop: 40 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingTop: 22, paddingHorizontal: 16, paddingBottom: 12 },
  back: { width: MIN_TOUCH, height: MIN_TOUCH, alignItems: 'center', justifyContent: 'center', marginLeft: -12 },
  backText: { color: colors.text, fontSize: fs(28), fontFamily: fonts.body, marginTop: -2 },
  titleBlock: { flex: 1 },
  h1: { color: colors.text, fontFamily: fonts.headingBold, fontSize: fs(28), letterSpacing: 0.84, lineHeight: fs(30) },
  sub: { color: colors.textMuted, fontFamily: fonts.body, fontSize: fs(13), marginTop: 2 },
  sc: { paddingHorizontal: 16, gap: 12, paddingBottom: 16 },
  hero: { backgroundColor: colors.card, borderRadius: radii.card, paddingVertical: 12, paddingHorizontal: 14, gap: 8 },
  hl: { color: colors.textMuted, fontFamily: fonts.body, fontSize: fs(12), letterSpacing: 0.72 },
  hv: { color: colors.accent, fontFamily: 'BarlowCondensed_800ExtraBold', fontSize: fs(40), lineHeight: fs(42) },
  bar: { height: 8, borderRadius: 4, backgroundColor: colors.border, overflow: 'hidden' },
  barFill: { height: 8, borderRadius: 4, backgroundColor: colors.accent },
  barWarn: { backgroundColor: colors.danger },
  bl: { flexDirection: 'row', justifyContent: 'space-between' },
  blText: { color: colors.textMuted, fontFamily: fonts.body, fontSize: fs(12) },
  warnText: { color: colors.danger, fontFamily: fonts.bodySemiBold, fontSize: fs(12) },
  section: { color: colors.textMuted, fontFamily: fonts.headingBold, fontSize: fs(14), letterSpacing: 1.1 },
  sectionRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  link: { color: colors.accent, fontFamily: fonts.bodySemiBold, fontSize: fs(13) },
  tb: { backgroundColor: colors.card, borderRadius: radii.card, paddingVertical: 2, paddingHorizontal: 12 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 34, borderTopWidth: 1, borderTopColor: colors.border, gap: 8 },
  rowFirst: { borderTopWidth: 0 },
  open: { minHeight: MIN_TOUCH },
  rn: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1, flexWrap: 'wrap' },
  sw: { width: 9, height: 9, borderRadius: 2 },
  rowText: { color: colors.text, fontFamily: fonts.body, fontSize: fs(14) },
  rq: { color: colors.textMuted, fontFamily: fonts.body, fontSize: fs(13), marginLeft: 4 },
  rv: { color: colors.text, fontFamily: fonts.headingBold, fontSize: fs(17) },
  rvY: { color: colors.accent, fontSize: fs(19) },
  paid: { color: '#4CAF78' },
  tot: { fontFamily: fonts.bodySemiBold },
  emptyRow: { color: colors.textMuted, fontFamily: fonts.body, fontSize: fs(13), paddingVertical: 10 },
  actions: { flexDirection: 'row', gap: 8, marginTop: 4 },
  secondary: { flex: 1, minHeight: MIN_TOUCH, borderRadius: radii.card, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  secondaryText: { color: colors.text, fontFamily: fonts.bodySemiBold, fontSize: fs(14) },
  cta: { height: 52, borderRadius: radii.card, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center', marginTop: 12, marginHorizontal: 16, marginBottom: 8 },
  ctaDisabled: { opacity: 0.4 },
  ctaText: { color: colors.onAccent, fontFamily: fonts.headingBold, fontSize: fs(19), letterSpacing: 0.95 },
  modalTitle: { color: colors.text, fontFamily: fonts.headingBold, fontSize: fs(16), letterSpacing: 1, marginBottom: 10 },
  modalBig: { color: colors.accent, fontFamily: 'BarlowCondensed_800ExtraBold', fontSize: fs(40), marginVertical: 8 },
  modalCta: { height: 52, borderRadius: radii.card, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center', marginTop: 12 },
  hint: { color: colors.textMuted, fontFamily: fonts.body, fontSize: fs(12), lineHeight: fs(17) },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: radii.card, paddingHorizontal: 12, minHeight: 48, color: colors.text, fontFamily: fonts.body, fontSize: fs(16), backgroundColor: colors.background, marginTop: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  workerRow: { gap: 8 },
  assignBtn: { minHeight: MIN_TOUCH, borderRadius: radii.card, borderWidth: 1, borderColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  assignText: { color: colors.accent, fontFamily: fonts.bodySemiBold, fontSize: fs(14) },
  filterHint: { color: colors.textMuted, fontFamily: fonts.body, fontSize: fs(12) },
  chip: { minHeight: MIN_TOUCH, paddingHorizontal: 12, borderRadius: radii.card, borderWidth: 1, borderColor: colors.border, justifyContent: 'center' },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { color: colors.text, fontFamily: fonts.bodySemiBold, fontSize: fs(14) },
  chipTextOn: { color: colors.onAccent },
  exportToggle: { marginTop: 12, marginBottom: -8 },
  noteIcon: { color: colors.textMuted, fontFamily: fonts.body, fontSize: fs(13) },
  shareDays: { marginTop: 16 },
  exportRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12 },
  exportLabel: { flex: 1, color: colors.text, fontFamily: fonts.bodySemiBold, fontSize: fs(15) },
  exportBtn: { minWidth: 72, minHeight: MIN_TOUCH, borderRadius: radii.card, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
});
