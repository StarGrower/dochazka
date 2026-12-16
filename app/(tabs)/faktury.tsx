// Fakturace - seznam faktur (koncepty, vystavené, zaplacené, zrušené), souhrn
// nezaplaceno / po splatnosti, "+ Nová faktura" bez zakázky (faktura ze
// zakázky se zakládá v detailu zakázky) a odběratelé. Styl jako Zakázky.
//
// Filtry stav + měsíc vystavení + odběratel se kombinují. „Vybrat“ zapne
// zaškrtávání; výběr zůstává i po změně filtru (jde tak poskládat z víc
// filtrů) a „Sdílet vybrané“ pošle PDF platné verze každé faktury.

import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, AppState, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';

import BottomSheetModal from '@/components/BottomSheetModal';
import SafeScreen from '@/components/SafeScreen';
import ToggleRow from '@/components/ToggleRow';
import { czDate } from '@/lib/invoiceCalc';
import { clientsOf, daysOverdue, invoicesLabel, matchesFilter, monthLabel, monthsOf, overdueLabel, type InvoiceFilter } from '@/lib/invoiceFilter';
import { invoicePdfs, storeMissingPdfs, zipFiles } from '@/lib/invoicePdf';
import { kcInvoice } from '@/lib/invoiceReport';
import { listInvoices } from '@/lib/invoices';
import { formatKc, todayIso } from '@/lib/format';
import { shareFiles } from '@/lib/shareFile';
import type { Invoice } from '@/lib/types';
import { colors, fonts, fs, MIN_TOUCH, radii } from '@/theme';

const FILTERS: { key: InvoiceFilter; label: string }[] = [
  { key: 'all', label: 'Vše' },
  { key: 'issued', label: 'Vystavené' },
  { key: 'overdue', label: 'Po splatnosti' },
  { key: 'draft', label: 'Koncepty' },
  { key: 'paid', label: 'Zaplacené' },
  { key: 'cancelled', label: 'Zrušené' },
];

export default function InvoicesScreen() {
  const [items, setItems] = useState<Invoice[] | null>(null);
  const [filter, setFilter] = useState<InvoiceFilter>('all');
  const [month, setMonth] = useState<string | null>(null);
  const [client, setClient] = useState<string | null>(null);
  const [picker, setPicker] = useState<'month' | 'client' | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [asZip, setAsZip] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);

  const load = useCallback(async () => {
    setItems(await listInvoices());
    storeMissingPdfs();
  }, []);

  // useCallback je NUTNÝ - bez něj se `load` spustí po každém překreslení (oprava 2).
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  // Návrat do appky druhý den: překreslit s novým dneškem (po splatnosti).
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') load();
    });
    return () => sub.remove();
  }, [load]);

  const today = todayIso();
  const unpaid = (items ?? []).filter((i) => i.status === 'issued');
  const overdue = unpaid.filter((i) => i.dueDate < today);
  const visible = (items ?? []).filter((i) => matchesFilter(i, { status: filter, month, client }, today));
  const chosen = (items ?? []).filter((i) => i.id !== null && selected.has(i.id));
  const hidden = chosen.filter((i) => !visible.includes(i)).length;
  const allVisible = visible.length > 0 && visible.every((i) => selected.has(i.id as number));

  const toggle = (id: number) =>
    setSelected((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  // „Vybrat vše“ = vše ve filtru, dřív vybrané mimo filtr zůstane.
  const toggleAll = () =>
    setSelected((s) => {
      const next = new Set(s);
      for (const i of visible) {
        if (allVisible) next.delete(i.id as number);
        else next.add(i.id as number);
      }
      return next;
    });
  const stopSelecting = () => {
    setSelecting(false);
    setSelected(new Set());
  };

  const shareSelected = async () => {
    const list = chosen;
    if (list.length === 0 || progress !== null) return;
    setProgress(`Připravuji 1 z ${list.length}`);
    try {
      const { files, failed } = await invoicePdfs(list, (n) => setProgress(`Připravuji ${n} z ${list.length}`));
      let done = false;
      if (files.length > 0) done = await shareFiles(asZip ? [await zipFiles(files, `Faktury_${today}.zip`)] : files);
      if (failed.length > 0) {
        Alert.alert(
          `Nepodařilo se připravit: ${invoicesLabel(failed.length)}`,
          failed.map((f) => `${f.invoice.status === 'draft' ? 'Koncept' : `č. ${f.invoice.number}`}: ${f.error}`).join('\n')
        );
      } else if (done) stopSelecting();
    } catch (err) {
      Alert.alert('Sdílení se nepovedlo', err instanceof Error ? err.message : String(err));
    } finally {
      setProgress(null);
    }
  };

  const pickerOptions: { value: string | null; label: string }[] =
    picker === 'month'
      ? [{ value: null, label: 'Všechny měsíce' }, ...monthsOf(items ?? []).map((m) => ({ value: m, label: monthLabel(m) }))]
      : [{ value: null, label: 'Všichni odběratelé' }, ...clientsOf(items ?? []).map((c) => ({ value: c, label: c }))];
  const pickerValue = picker === 'month' ? month : client;

  return (
    <SafeScreen style={styles.container} tab>
      <View style={styles.top}>
        <Text style={styles.h1}>FAKTURACE</Text>
        {selecting ? (
          <View style={styles.topButtons}>
            <TouchableOpacity style={styles.clients} onPress={toggleAll} disabled={progress !== null || visible.length === 0}>
              <Text style={styles.clientsText}>{allVisible ? 'Odznačit vše' : 'Vybrat vše'}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.clients} onPress={stopSelecting} disabled={progress !== null}>
              <Text style={styles.clientsText}>Hotovo</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <View style={styles.topButtons}>
            {(items?.length ?? 0) > 0 && (
              <TouchableOpacity style={styles.clients} onPress={() => setSelecting(true)}>
                <Text style={styles.clientsText}>Vybrat</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity style={styles.clients} onPress={() => router.push('/invoice/clients')}>
              <Text style={styles.clientsText}>Odběratelé</Text>
            </TouchableOpacity>
          </View>
        )}
      </View>

      <View style={styles.kp}>
        <View style={styles.k}>
          <Text style={[styles.kv, styles.y]}>{formatKc(unpaid.reduce((s, i) => s + i.totalKc, 0))}</Text>
          <Text style={styles.kl}>NEZAPLACENO</Text>
        </View>
        <View style={styles.k}>
          <Text style={styles.kv}>{invoicesLabel(unpaid.length)}</Text>
          <Text style={styles.kl}>ČEKÁ NA PLATBU</Text>
        </View>
      </View>
      {overdue.length > 0 && (
        <TouchableOpacity style={styles.late} onPress={() => setFilter('overdue')}>
          <Text style={styles.lateText}>
            Po splatnosti: {invoicesLabel(overdue.length)}, {kcInvoice(overdue.reduce((s, i) => s + i.totalKc, 0))}
          </Text>
        </TouchableOpacity>
      )}

      <View style={styles.flt}>
        {FILTERS.map((f) => (
          <TouchableOpacity key={f.key} style={[styles.fc, filter === f.key && styles.on]} onPress={() => setFilter(f.key)}>
            <Text style={[styles.fcText, filter === f.key && styles.onText]}>{f.label}</Text>
          </TouchableOpacity>
        ))}
        {(['month', 'client'] as const).map((p) => {
          const value = p === 'month' ? month && monthLabel(month) : client;
          return (
            <TouchableOpacity key={p} style={[styles.fc, styles.fcPick, value !== null && styles.on]} onPress={() => setPicker(p)}>
              <Text style={[styles.fcText, value !== null && styles.onText]} numberOfLines={1}>
                {value ?? (p === 'month' ? 'Měsíc' : 'Odběratel')} ▾
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <ScrollView contentContainerStyle={styles.lst}>
        {items === null && <ActivityIndicator color={colors.accent} style={styles.loading} />}
        {items !== null && visible.length === 0 && (
          <Text style={styles.empty}>{items.length === 0 ? 'Zatím žádné faktury. Fakturu ze zakázky vystavíš v detailu zakázky.' : 'V tomhle filtru nic není.'}</Text>
        )}
        {visible.map((i) => {
          const late = daysOverdue(i, today) > 0;
          const on = selecting && selected.has(i.id as number);
          const label =
            i.status === 'draft' ? 'KONCEPT' : i.status === 'paid' ? 'ZAPLACENO' : i.status === 'cancelled' ? 'ZRUŠENÁ' : late ? overdueLabel(daysOverdue(i, today)) : `SPLATNÁ ${czDate(i.dueDate)}`;
          // Koncept číslo nemá (přidělí se při vystavení), jen ručně zadané.
          return (
            <TouchableOpacity
              key={i.id}
              style={[styles.it, on && styles.itOn]}
              onPress={() => (selecting ? toggle(i.id as number) : router.push(`/invoice/edit?id=${i.id}`))}
              disabled={progress !== null}
              accessibilityRole={selecting ? 'checkbox' : 'button'}
              accessibilityState={selecting ? { checked: on } : undefined}
            >
              {selecting && <View style={[styles.check, on && styles.checkOn]}>{on && <Text style={styles.checkMark}>✓</Text>}</View>}
              <View style={styles.nameBlock}>
                <Text style={styles.nm}>
                  {i.status === 'draft' && !i.numberManual ? 'Koncept' : `č. ${i.number}`}
                  {i.client?.name ? ` · ${i.client.name}` : ''}
                </Text>
                <Text style={styles.od}>{[czDate(i.issueDate), i.orderName ? `zakázka ${i.orderName}` : 'bez zakázky'].join(' · ')}</Text>
              </View>
              <View>
                <Text style={[styles.am, i.status === 'paid' && styles.green, (i.status === 'draft' || i.status === 'cancelled') && styles.muted, i.status === 'cancelled' && styles.strike]}>{kcInvoice(i.totalKc)}</Text>
                <Text style={[styles.amLabel, (late || i.status === 'cancelled') && styles.red]}>{label}</Text>
              </View>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      {selecting ? (
        <View style={styles.shareBar}>
          {hidden > 0 && <Text style={styles.hiddenNote}>Z toho mimo zvolený filtr: {invoicesLabel(hidden)}</Text>}
          <ToggleRow label="Jako jeden ZIP" value={asZip} onValueChange={setAsZip} disabled={progress !== null} />
          <TouchableOpacity style={[styles.cta, styles.ctaShare, chosen.length === 0 && styles.ctaOff]} onPress={shareSelected} disabled={chosen.length === 0 || progress !== null}>
            {progress !== null && <ActivityIndicator color={colors.onAccent} />}
            <Text style={styles.ctaText}>{progress ?? `SDÍLET VYBRANÉ (${chosen.length})`}</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <TouchableOpacity style={styles.cta} onPress={() => router.push('/invoice/edit')}>
          <Text style={styles.ctaText}>+ NOVÁ FAKTURA</Text>
        </TouchableOpacity>
      )}

      <BottomSheetModal visible={picker !== null} onClose={() => setPicker(null)}>
        {pickerOptions.map((o) => (
          <TouchableOpacity
            key={o.value ?? ''}
            style={styles.option}
            onPress={() => {
              if (picker === 'month') setMonth(o.value);
              else setClient(o.value);
              setPicker(null);
            }}
          >
            <Text style={[styles.optionText, pickerValue === o.value && styles.y]}>{o.label}</Text>
          </TouchableOpacity>
        ))}
      </BottomSheetModal>
    </SafeScreen>
  );
}

// Rozměry jako seznam zakázek (.top, .kp/.k, .flt/.fc, .it, .am).
const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 22, paddingHorizontal: 16, paddingBottom: 12 },
  h1: { color: colors.text, fontFamily: fonts.headingBold, fontSize: fs(28), letterSpacing: 0.84, lineHeight: fs(30) },
  late: { minHeight: MIN_TOUCH, justifyContent: 'center', marginHorizontal: 16, marginBottom: 12, paddingHorizontal: 12, borderRadius: radii.card, borderWidth: 1, borderColor: colors.danger, backgroundColor: colors.card },
  lateText: { color: colors.danger, fontFamily: fonts.bodySemiBold, fontSize: fs(15) },
  topButtons: { flexDirection: 'row', gap: 8 },
  clients: { minHeight: MIN_TOUCH, paddingHorizontal: 12, borderRadius: radii.card, backgroundColor: colors.card, justifyContent: 'center' },
  clientsText: { color: colors.text, fontFamily: fonts.bodySemiBold, fontSize: fs(14) },
  kp: { flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingBottom: 12 },
  k: { flex: 1, backgroundColor: colors.card, borderRadius: radii.card, paddingVertical: 10, paddingHorizontal: 12 },
  kv: { color: colors.text, fontFamily: fonts.headingBold, fontSize: fs(26), lineHeight: fs(28) },
  y: { color: colors.accent },
  red: { color: colors.danger },
  green: { color: '#4CAF78' },
  muted: { color: colors.textMuted },
  strike: { textDecorationLine: 'line-through' },
  kl: { color: colors.textMuted, fontFamily: fonts.body, fontSize: fs(11), letterSpacing: 0.66, marginTop: 2 },
  flt: { flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingBottom: 12, flexWrap: 'wrap' },
  fc: { height: 36, paddingHorizontal: 14, borderRadius: radii.card, borderWidth: 1, borderColor: colors.border, justifyContent: 'center' },
  fcText: { color: colors.text, fontFamily: fonts.bodySemiBold, fontSize: fs(14) },
  on: { backgroundColor: colors.accent, borderColor: colors.accent },
  fcPick: { maxWidth: 200 },
  itOn: { borderWidth: 1, borderColor: colors.accent },
  check: { width: 26, height: 26, borderRadius: 6, borderWidth: 2, borderColor: colors.textMuted, alignItems: 'center', justifyContent: 'center' },
  checkOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  checkMark: { color: colors.onAccent, fontFamily: fonts.headingBold, fontSize: fs(16), lineHeight: fs(20) },
  shareBar: { paddingTop: 8, borderTopWidth: 1, borderTopColor: colors.border, paddingHorizontal: 16 },
  hiddenNote: { color: colors.accent, fontFamily: fonts.body, fontSize: fs(13), marginBottom: 8 },
  ctaShare: { flexDirection: 'row', gap: 10, marginHorizontal: 0 },
  ctaOff: { opacity: 0.4 },
  option: { minHeight: MIN_TOUCH, justifyContent: 'center', borderBottomWidth: 1, borderBottomColor: colors.border },
  optionText: { color: colors.text, fontFamily: fonts.bodySemiBold, fontSize: fs(16) },
  onText: { color: colors.onAccent },
  lst: { gap: 8, paddingHorizontal: 16, paddingBottom: 24 },
  loading: { marginTop: 24 },
  empty: { color: colors.textMuted, fontFamily: fonts.body, fontSize: fs(14), textAlign: 'center', marginTop: 24 },
  it: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10, backgroundColor: colors.card, borderRadius: radii.card, paddingVertical: 12, paddingHorizontal: 14 },
  nameBlock: { flex: 1 },
  nm: { color: colors.text, fontFamily: fonts.bodySemiBold, fontSize: fs(16) },
  od: { color: colors.textMuted, fontFamily: fonts.body, fontSize: fs(13), marginTop: 2 },
  am: { color: colors.accent, fontFamily: fonts.headingBold, fontSize: fs(22), textAlign: 'right' },
  amLabel: { color: colors.textMuted, fontFamily: fonts.bodySemiBold, fontSize: fs(10), letterSpacing: 0.6, textAlign: 'right' },
  cta: { height: 52, borderRadius: radii.card, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center', marginTop: 4, marginHorizontal: 16, marginBottom: 16 },
  ctaText: { color: colors.onAccent, fontFamily: fonts.headingBold, fontSize: fs(19), letterSpacing: 0.95 },
});
