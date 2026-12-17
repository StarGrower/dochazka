// Nastavení -> Výkaz pro šéfa (etapa 4.4): období nebo zakázky, místa, volby (ceny,
// mapa tras, podrobně), podpis prstem; PDF / Excel (XLSX) / CSV přes
// systémové Sdílet (e-mail, WhatsApp, Soubory, AirDrop). Soukromá místa
// se nikdy nevypíšou, soukromé jízdy jen na přání (lib/report.ts).

import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { File, Paths } from 'expo-file-system';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import * as Sharing from 'expo-sharing';

import DayOrderRow from '@/components/DayOrderRow';
import SafeScreen from '@/components/SafeScreen';
import { KEYBOARD_ACCESSORY_ID } from '@/components/KeyboardDoneAccessory';
import OrdersPicker from '@/components/OrdersPicker';
import PdfPreview from '@/components/PdfPreview';
import ScreenHeader from '@/components/ScreenHeader';
import SegmentedControl from '@/components/SegmentedControl';
import SignaturePad from '@/components/SignaturePad';
import ToggleRow from '@/components/ToggleRow';
import { getSettings, listPlaces, updateSettings } from '@/lib/db';
import { toIsoDate } from '@/lib/format';
import { collectReport, reportCsv, reportHtml, reportXlsx, type ReportData, type ReportOptions } from '@/lib/report';
import { collectOrdersReport, ordersFileNames, ordersReportHtml, ordersReportXlsx, splitOrders, withOptions, type OrdersReport, type OrdersReportOptions } from '@/lib/ordersReport';
import { A4_REPORT } from '@/lib/pdfPage';
import { cacheFile, pdfFileFromHtml, shareFiles, sharePdfFromHtml } from '@/lib/shareFile';
import { omittedText } from '@/lib/tripKind';
import { listOrders, listPeople } from '@/lib/orders';
import type { AppSettings, DayOrder, Order, Person, Place } from '@/lib/types';
import { colors, fonts, fs, MIN_TOUCH, radii } from '@/theme';

type PeriodKey = 'thisWeek' | 'lastWeek' | 'thisMonth' | 'lastMonth' | 'custom';

const PERIODS: { key: PeriodKey; label: string }[] = [
  { key: 'thisWeek', label: 'Tento týden' },
  { key: 'lastWeek', label: 'Minulý týden' },
  { key: 'thisMonth', label: 'Tento měsíc' },
  { key: 'lastMonth', label: 'Minulý měsíc' },
  { key: 'custom', label: 'Vlastní' },
];

function periodRange(key: PeriodKey): { from: string; to: string } {
  const now = new Date();
  if (key === 'thisMonth' || key === 'lastMonth') {
    const offset = key === 'lastMonth' ? -1 : 0;
    return {
      from: toIsoDate(new Date(now.getFullYear(), now.getMonth() + offset, 1)),
      to: toIsoDate(new Date(now.getFullYear(), now.getMonth() + offset + 1, 0)),
    };
  }
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
  if (key === 'lastWeek') monday.setDate(monday.getDate() - 7);
  const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6);
  return { from: toIsoDate(monday), to: toIsoDate(sunday) };
}

// "5. 10. 2026" -> "2026-10-05"; null = neplatné.
function parseCzDate(text: string): string | null {
  const m = /^\s*(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})\s*$/.exec(text);
  if (!m) return null;
  const d = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
  return Number.isNaN(d.getTime()) ? null : toIsoDate(d);
}

const czDate = (iso: string) => `${Number(iso.slice(8, 10))}. ${Number(iso.slice(5, 7))}. ${iso.slice(0, 4)}`;

// Náhled výkazu za období, nebo podle zakázek.
type Preview = { html: string } & ({ data: ReportData; orders?: undefined } | { orders: OrdersReport; data?: undefined });

export default function VykazScreen() {
  // Z detailu zakázky se otevře rovnou s ní vybranou.
  const { orderId } = useLocalSearchParams<{ orderId?: string }>();
  const [mode, setMode] = useState<'period' | 'orders'>(orderId ? 'orders' : 'period');
  const [orderList, setOrderList] = useState<Order[]>([]);
  const [orderIds, setOrderIds] = useState<number[]>(orderId ? [Number(orderId)] : []);
  const [separate, setSeparate] = useState(false); // soubor pro každou zakázku
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [places, setPlaces] = useState<Place[]>([]);
  const [period, setPeriod] = useState<PeriodKey>('lastMonth');
  const [customFrom, setCustomFrom] = useState(czDate(periodRange('thisMonth').from));
  const [customTo, setCustomTo] = useState(czDate(toIsoDate(new Date())));
  const [placeIds, setPlaceIds] = useState<number[] | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [workerId, setWorkerId] = useState<number | null>(null);
  const [withPrices, setWithPrices] = useState(true);
  const [withMap, setWithMap] = useState(false);
  const [detailed, setDetailed] = useState(false);
  // Výkaz jde ven (šéfovi) - poznámky ke dnům jen na výslovné zapnutí.
  const [withNotes, setWithNotes] = useState(false);
  const [hidePrivateTrips, setHidePrivateTrips] = useState(true);
  const [signing, setSigning] = useState(false);
  const [signature, setSignature] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Náhled PDF - ceny a poznámky jdou změnit i v něm (PDF se přegeneruje).
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);

  const load = useCallback(async () => {
    setSettings(await getSettings());
    setPlaces((await listPlaces()).filter((p) => !p.isPrivate && !p.isHome));
    setPeople(await listPeople());
    setOrderList(await listOrders());
  }, []);

  // useCallback je NUTNÝ - bez něj se `load` spustí po každém
  // překreslení a přepíše rozepsané hodnoty v polích (oprava 2).
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const range = (): { from: string; to: string } | null => {
    if (period !== 'custom') return periodRange(period);
    const from = parseCzDate(customFrom);
    const to = parseCzDate(customTo);
    return from && to && from <= to ? { from, to } : null;
  };

  const togglePlace = (id: number) =>
    setPlaceIds((current) => {
      const list = current ?? [];
      const next = list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
      return next.length === 0 ? null : next;
    });

  const ordersOptions = (format: 'pdf' | 'xlsx'): OrdersReportOptions => ({
    withPrices,
    withMap: withMap && format === 'pdf',
    detailed,
    withNotes,
    hidePrivateTrips,
    dayOrder: settings?.reportDayOrder,
    signatureSvgPath: signing ? signature : null,
  });
  // Zakázky jdou za sebou tak, jak jsou v seznamu.
  const chosenIds = orderList.filter((o) => orderIds.includes(o.id)).map((o) => o.id);
  const files = (r: OrdersReport) => (separate && r.parts.length > 1 ? splitOrders(r) : [r]);

  const exportOrders = async (format: 'pdf' | 'xlsx') => {
    if (!settings) return;
    if (chosenIds.length === 0) {
      Alert.alert('Vyber zakázku', 'Zaškrtni aspoň jednu zakázku.');
      return;
    }
    setBusy(true);
    try {
      const report = await collectOrdersReport(chosenIds, ordersOptions(format));
      if (format === 'pdf') {
        setPreview({ orders: report, html: await ordersReportHtml(report, settings) });
        return;
      }
      const list = files(report);
      const names = ordersFileNames(list);
      await shareFiles(list.map((r, i) => cacheFile(ordersReportXlsx(r), `${names[i]}.xlsx`)));
    } catch (err) {
      Alert.alert('Výkaz se nepovedl', err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const exportAs = async (format: 'pdf' | 'xlsx' | 'csv') => {
    const r = range();
    if (!r || !settings) {
      Alert.alert('Neplatné období', 'Zadej datum od-do ve tvaru 1. 10. 2026.');
      return;
    }
    setBusy(true);
    try {
      const options: ReportOptions = {
        ...r,
        placeIds,
        workerId,
        withPrices,
        withMap: withMap && format === 'pdf',
        detailed,
        withNotes,
        hidePrivateTrips,
        dayOrder: settings.reportDayOrder,
        signatureSvgPath: signing ? signature : null,
      };
      const data = await collectReport(options);
      if (data.days.length === 0) {
        Alert.alert('Nic k výkazu', 'V tomhle období nejsou žádné zápisy ani pobyty.');
        return;
      }
      const baseName = `Vykaz-${r.from}-az-${r.to}`;
      if (format === 'pdf') {
        // PDF nejdřív do náhledu, sdílení až z něj.
        setPreview({ data, html: await reportHtml(data, settings) });
        return;
      }
      const target = new File(Paths.cache, `${baseName}.${format}`);
      if (target.exists) target.delete();
      target.create();
      if (format === 'csv') target.write(reportCsv(data));
      else target.write(reportXlsx(data));
      const mimeType = format === 'csv' ? 'text/csv' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      await Sharing.shareAsync(target.uri, { mimeType, dialogTitle: 'Odeslat výkaz' });
    } catch (err) {
      Alert.alert('Výkaz se nepovedl', err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  // Řazení dnů si appka pamatuje (společně s exportem zakázky).
  const changeDayOrder = (next: DayOrder) => {
    setSettings((s) => (s ? { ...s, reportDayOrder: next } : s));
    updateSettings({ reportDayOrder: next });
  };

  // Volba v náhledu = i volba na obrazovce (platí pak i pro Excel).
  const changePreview = async (change: Partial<ReportOptions>) => {
    if (change.withPrices !== undefined) setWithPrices(change.withPrices);
    if (change.withNotes !== undefined) setWithNotes(change.withNotes);
    if (change.hidePrivateTrips !== undefined) setHidePrivateTrips(change.hidePrivateTrips);
    if (change.dayOrder !== undefined) changeDayOrder(change.dayOrder);
    if (!preview || !settings) return;
    setPreviewBusy(true);
    try {
      if (preview.orders) {
        const now = preview.orders;
        const orders = change.hidePrivateTrips !== undefined ? await collectOrdersReport(now.parts.map((p) => p.order.id), { ...now.options, ...change }) : withOptions(now, change);
        setPreview({ orders, html: await ordersReportHtml(orders, settings) });
        return;
      }
      const options = { ...preview.data.options, ...change };
      // Jiné jízdy = jiná data, ostatní volby mění jen vzhled.
      const data = change.hidePrivateTrips !== undefined ? await collectReport(options) : { ...preview.data, options };
      setPreview({ data, html: await reportHtml(data, settings) });
    } finally {
      setPreviewBusy(false);
    }
  };

  const sharePreview = async (p: Preview) => {
    if (!settings) return;
    setBusy(true);
    try {
      if (p.orders) {
        const list = files(p.orders);
        const names = ordersFileNames(list);
        const pdfs: File[] = [];
        for (const [i, r] of list.entries()) pdfs.push(await pdfFileFromHtml(await ordersReportHtml(r, settings), `${names[i]}.pdf`, A4_REPORT));
        await shareFiles(pdfs);
        return;
      }
      await sharePdfFromHtml(p.html, `Vykaz-${p.data.options.from}-az-${p.data.options.to}`, 'Odeslat výkaz');
    } catch (err) {
      Alert.alert('Výkaz se nepovedl', err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const r = range();
  const shown = preview ? (preview.orders ?? preview.data) : null;

  return (
    <SafeScreen style={styles.container}>
      <ScreenHeader title="VÝKAZ PRO ŠÉFA" />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" scrollEnabled={!signing || !!signature}>
        <SegmentedControl label="Výkaz podle" options={[{ label: 'Období', value: 'period' }, { label: 'Zakázky', value: 'orders' }]} value={mode} onChange={setMode} />
        {mode === 'orders' && (
          <>
            <Text style={styles.sectionHeader}>ZAKÁZKY</Text>
            <OrdersPicker orders={orderList} selected={chosenIds} onChange={setOrderIds} />
            {chosenIds.length > 1 && (
              <View style={styles.output}>
                <SegmentedControl
                  label="Výstup"
                  options={[{ label: 'Jeden soubor', value: 'one' }, { label: 'Soubor pro každou', value: 'each' }]}
                  value={separate ? 'each' : 'one'}
                  onChange={(v) => setSeparate(v === 'each')}
                />
                <Text style={styles.hint}>{separate ? 'Sdílí se všechny soubory najednou.' : 'Každá zakázka začíná na nové stránce, na konci je souhrn.'}</Text>
              </View>
            )}
          </>
        )}
        {mode === 'period' && (
          <>
        <Text style={styles.sectionHeader}>OBDOBÍ</Text>
        <View style={styles.chips}>
          {PERIODS.map((p) => (
            <TouchableOpacity key={p.key} style={[styles.chip, period === p.key && styles.chipOn]} onPress={() => setPeriod(p.key)}>
              <Text style={[styles.chipText, period === p.key && styles.chipTextOn]}>{p.label}</Text>
            </TouchableOpacity>
          ))}
        </View>
        {period === 'custom' && (
          <View style={styles.dates}>
            <TextInput style={styles.dateInput} value={customFrom} onChangeText={setCustomFrom} placeholder="1. 10. 2026" placeholderTextColor={colors.textMuted} keyboardType="numbers-and-punctuation" inputAccessoryViewID={KEYBOARD_ACCESSORY_ID} />
            <Text style={styles.dash}>–</Text>
            <TextInput style={styles.dateInput} value={customTo} onChangeText={setCustomTo} placeholder="31. 10. 2026" placeholderTextColor={colors.textMuted} keyboardType="numbers-and-punctuation" inputAccessoryViewID={KEYBOARD_ACCESSORY_ID} />
          </View>
        )}
        <Text style={styles.hint}>{r ? `${czDate(r.from)} – ${czDate(r.to)}` : 'Zadej datum ve tvaru 1. 10. 2026'}</Text>

        {places.length > 0 && (
          <>
            <Text style={styles.sectionHeader}>MÍSTA</Text>
            <View style={styles.chips}>
              <TouchableOpacity style={[styles.chip, placeIds === null && styles.chipOn]} onPress={() => setPlaceIds(null)}>
                <Text style={[styles.chipText, placeIds === null && styles.chipTextOn]}>Vše</Text>
              </TouchableOpacity>
              {places.map((p) => {
                const on = placeIds?.includes(p.id) ?? false;
                return (
                  <TouchableOpacity key={p.id} style={[styles.chip, on && styles.chipOn]} onPress={() => togglePlace(p.id)}>
                    <Text style={[styles.chipText, on && styles.chipTextOn]}>{p.orderLabel ? `${p.name} · ${p.orderLabel}` : p.name}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </>
        )}

        {people.length > 1 && (
          <>
            <Text style={styles.sectionHeader}>PRACOVNÍK</Text>
            <View style={styles.chips}>
              <TouchableOpacity style={[styles.chip, workerId === null && styles.chipOn]} onPress={() => setWorkerId(null)}>
                <Text style={[styles.chipText, workerId === null && styles.chipTextOn]}>Všichni</Text>
              </TouchableOpacity>
              {people.map((p) => (
                <TouchableOpacity key={p.id} style={[styles.chip, workerId === p.id && styles.chipOn]} onPress={() => setWorkerId(p.id)}>
                  <Text style={[styles.chipText, workerId === p.id && styles.chipTextOn]}>{p.name}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </>
        )}
          </>
        )}

        <Text style={styles.sectionHeader}>VOLBY</Text>
        <ToggleRow label="S cenami" description="Sazby, příplatky a částky" value={withPrices} onValueChange={setWithPrices} />
        <ToggleRow label="S mapou tras" description="Jen PDF; jinak jen souhrn km" value={withMap} onValueChange={setWithMap} />
        <ToggleRow label="Podrobně" description="Pobyty s časy a přejezdy; jinak souhrn po dnech" value={detailed} onValueChange={setDetailed} />
        <ToggleRow label="Zahrnout poznámky ke dnům" description="Výchozí vypnuto - výkaz jde ven" value={withNotes} onValueChange={setWithNotes} />
        <ToggleRow label="Bez soukromých jízd" description="Vynechá jejich km i trasy" value={hidePrivateTrips} onValueChange={setHidePrivateTrips} />
        {settings && <DayOrderRow value={settings.reportDayOrder} onChange={changeDayOrder} />}
        <ToggleRow label="Podpis na konci" description="Podepíšeš se prstem" value={signing} onValueChange={setSigning} />
        {signing && <SignaturePad onChange={setSignature} />}
        <Text style={styles.hint}>Soukromá místa se ve výkazu nikdy nezobrazí. Soukromá je jízda, která nepatří k práci ani zakázce, nebo ji tak označíš.</Text>

        {busy ? (
          <ActivityIndicator color={colors.accent} style={styles.busy} />
        ) : (
          <>
            <TouchableOpacity style={styles.primary} onPress={() => (mode === 'orders' ? exportOrders('pdf') : exportAs('pdf'))}>
              <Text style={styles.primaryText}>PDF VÝKAZ</Text>
            </TouchableOpacity>
            <View style={styles.row}>
              <TouchableOpacity style={styles.secondary} onPress={() => (mode === 'orders' ? exportOrders('xlsx') : exportAs('xlsx'))}>
                <Text style={styles.secondaryText}>Excel (XLSX)</Text>
              </TouchableOpacity>
              {mode === 'period' && (
                <TouchableOpacity style={styles.secondary} onPress={() => exportAs('csv')}>
                  <Text style={styles.secondaryText}>CSV</Text>
                </TouchableOpacity>
              )}
            </View>
          </>
        )}
      </ScrollView>

      <PdfPreview
        html={preview?.html ?? null}
        title={preview?.orders ? 'VÝKAZ ZAKÁZEK' : 'VÝKAZ PRO ŠÉFA'}
        busy={previewBusy}
        note={shown ? omittedText(shown.omitted) : null}
        dayOrder={shown ? { value: shown.options.dayOrder ?? 'asc', onChange: (v) => changePreview({ dayOrder: v }) } : undefined}
        options={
          shown
            ? [
                { label: 'S cenami', value: shown.options.withPrices, onChange: (v) => changePreview({ withPrices: v }) },
                { label: 'Zahrnout poznámky ke dnům', value: !!shown.options.withNotes, onChange: (v) => changePreview({ withNotes: v }) },
                { label: 'Bez soukromých jízd', value: shown.options.hidePrivateTrips !== false, onChange: (v) => changePreview({ hidePrivateTrips: v }) },
              ]
            : []
        }
        actions={preview ? [{ label: 'SDÍLET', onPress: () => sharePreview(preview), primary: true }] : []}
        onClose={() => setPreview(null)}
      />
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 40 },
  sectionHeader: { color: colors.textMuted, fontFamily: fonts.headingBold, fontSize: fs(12), letterSpacing: 1, marginTop: 14, marginBottom: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: MIN_TOUCH, paddingHorizontal: 14, borderRadius: radii.card, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, justifyContent: 'center' },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { color: colors.text, fontFamily: fonts.bodySemiBold, fontSize: fs(14) },
  chipTextOn: { color: colors.onAccent },
  dates: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10 },
  dateInput: { flex: 1, borderWidth: 1, borderColor: colors.border, borderRadius: radii.card, paddingHorizontal: 12, minHeight: MIN_TOUCH, color: colors.text, fontFamily: fonts.body, fontSize: fs(16), backgroundColor: colors.card, textAlign: 'center' },
  dash: { color: colors.textMuted, fontSize: fs(18) },
  output: { marginTop: 12 },
  hint: { color: colors.textMuted, fontFamily: fonts.body, fontSize: fs(12), marginTop: 8, marginBottom: 4 },
  primary: { height: 54, borderRadius: radii.card, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center', marginTop: 16 },
  primaryText: { color: colors.onAccent, fontFamily: fonts.headingBold, fontSize: fs(18), letterSpacing: 1 },
  row: { flexDirection: 'row', gap: 8, marginTop: 8 },
  secondary: { flex: 1, minHeight: MIN_TOUCH, borderRadius: radii.card, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  secondaryText: { color: colors.text, fontFamily: fonts.bodySemiBold, fontSize: fs(14) },
  busy: { marginTop: 24 },
});
