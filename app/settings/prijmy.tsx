// Nastavení -> Příležitostné příjmy: zapnutí sekce, zámek (Face ID / kód
// telefonu), seznam za rok, hranice a příjmový doklad. Stranou od živnosti,
// výpočty: packages/core/sideIncome.ts.
//
// Zámek se ptá při každém otevření obrazovky a po návratu z pozadí. Dokud
// není odemčeno, data se vůbec nenačtou.

import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AppState, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';

import BottomSheetModal from '@/components/BottomSheetModal';
import DatePickerSheet from '@/components/DatePickerSheet';
import { KEYBOARD_ACCESSORY_ID } from '@/components/KeyboardDoneAccessory';
import PdfPreview from '@/components/PdfPreview';
import SafeScreen from '@/components/SafeScreen';
import ScreenHeader from '@/components/ScreenHeader';
import SegmentedControl from '@/components/SegmentedControl';
import ToggleRow from '@/components/ToggleRow';
import { getSettings, updateSettings } from '@/lib/db';
import { formatDayLong, formatNumberCs } from '@/lib/format';
import { sharePdfFromHtml } from '@/lib/shareFile';
import { deleteSideIncome, getSideIncomeYear, incomeKc, LIMIT_HINT, newSideIncome, PAYMENT_LABEL, receiptFileName, receiptHtml, saveSideIncome, type SideIncome, type SideIncomeDraft, type SideIncomePayment, type SideIncomeYear } from '@/lib/sideIncome';
import type { AppSettings } from '@/lib/types';
import { colors, fonts, fs, MIN_TOUCH, radii } from '@/theme';
import DochazkaNative from '../../modules/dochazka-native/src/DochazkaNative';

const parseKc = (t: string): number | null => {
  const clean = t.replace(/\s/g, '').replace(',', '.');
  return /^\d+(\.\d*)?$/.test(clean) ? Number(clean) : null;
};

const czDate = (iso: string) => `${Number(iso.slice(8, 10))}. ${Number(iso.slice(5, 7))}.`;

export default function PrijmyScreen() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [open, setOpen] = useState(false); // odemčeno
  const [lockProblem, setLockProblem] = useState<string | null>(null);
  const [year, setYear] = useState(() => new Date().getFullYear());
  const [data, setData] = useState<SideIncomeYear | null>(null);
  const [limitText, setLimitText] = useState('');
  // Rozepsaný záznam přežije zamčení po návratu z pozadí.
  const [form, setForm] = useState<{ original: SideIncome | null; draft: SideIncomeDraft; amount: string } | null>(null);
  const [pickingDate, setPickingDate] = useState(false);
  const [receipt, setReceipt] = useState<SideIncome | null>(null);
  const asking = useRef(false);

  const unlock = useCallback(async (): Promise<boolean> => {
    if (asking.current) return false;
    asking.current = true;
    setLockProblem(null);
    const result = await DochazkaNative.authenticateOwner('Otevřít příležitostné příjmy').catch((e) => String(e));
    asking.current = false;
    if (result === '') return true;
    if (result !== 'cancel') setLockProblem(result);
    return false;
  }, []);

  useEffect(() => {
    getSettings().then(async (s) => {
      setSettings(s);
      setLimitText(formatNumberCs(s.sideIncomeLimitKc));
      if (!s.sideIncomeEnabled) return;
      if (!s.sideIncomeLock || (await unlock())) setOpen(true);
    });
  }, [unlock]);

  const locks = settings?.sideIncomeLock === true;
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background' && locks) setOpen(false);
    });
    return () => sub.remove();
  }, [locks]);

  const load = useCallback(async () => setData(await getSideIncomeYear(year)), [year]);
  useEffect(() => {
    if (!open) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load().catch((e) => Alert.alert('Nejde načíst', String(e)));
  }, [open, load]);

  if (!settings) return null;

  const patch = async (p: Partial<AppSettings>) => {
    setSettings({ ...settings, ...p });
    await updateSettings(p);
  };
  const setEnabled = async (on: boolean) => {
    // Zapnutí zamčené sekce je taky její otevření.
    if (on && settings.sideIncomeLock && !(await unlock())) return;
    await patch({ sideIncomeEnabled: on });
    setOpen(on);
  };
  // Ověřit hned, ať se nezamkne něčím, co na tomhle telefonu nejde otevřít.
  const setLock = async (on: boolean) => {
    if (await unlock()) await patch({ sideIncomeLock: on });
  };

  const edit = (i: SideIncome | null) => {
    setPickingDate(false);
    setForm({ original: i, draft: i ?? newSideIncome(), amount: i ? formatNumberCs(i.amountKc) : '' });
  };
  const set = (p: Partial<SideIncomeDraft>) => setForm((f) => f && { ...f, draft: { ...f.draft, ...p } });
  const save = async () => {
    if (!form) return;
    try {
      await saveSideIncome(form.original?.id ?? null, { ...form.draft, amountKc: parseKc(form.amount) });
      const y = Number(form.draft.date.slice(0, 4));
      setForm(null);
      if (y === year) await load();
      else setYear(y);
    } catch (err) {
      Alert.alert('Nejde uložit', err instanceof Error ? err.message : String(err));
    }
  };
  const remove = (i: SideIncome) =>
    Alert.alert('Smazat příjem?', `${formatDayLong(i.date)} · ${incomeKc(i.amountKc)}`, [
      { text: 'Zrušit', style: 'cancel' },
      {
        text: 'Smazat',
        style: 'destructive',
        onPress: async () => {
          await deleteSideIncome(i.id);
          setForm(null);
          await load();
        },
      },
    ]);
  const shareReceipt = (i: SideIncome) =>
    sharePdfFromHtml(receiptHtml(i, settings), receiptFileName(i), 'Odeslat doklad').catch((err) => Alert.alert('Doklad se nepovedl', err instanceof Error ? err.message : String(err)));

  if (!settings.sideIncomeEnabled || !open) {
    return (
      <SafeScreen style={styles.container}>
        <ScreenHeader title="PŘÍLEŽITOSTNÉ PŘÍJMY" />
        <View style={styles.content}>
          {settings.sideIncomeEnabled ? (
            <>
              <Text style={styles.hint}>Sekce je zamčená.</Text>
              <TouchableOpacity style={styles.primary} onPress={async () => setOpen(await unlock())}>
                <Text style={styles.primaryText}>ODEMKNOUT</Text>
              </TouchableOpacity>
            </>
          ) : (
            <ToggleRow label="Příležitostné příjmy" description="Evidence stranou od živnosti. Vypnutím se jen skryje, záznamy zůstanou." value={false} onValueChange={setEnabled} />
          )}
          {lockProblem && <Text style={styles.error}>{lockProblem}</Text>}
        </View>
      </SafeScreen>
    );
  }
  if (!data) return null;
  const { limit } = data;
  const years = [...new Set([year, ...data.years])].sort((a, b) => b - a);

  return (
    <SafeScreen style={styles.container}>
      <ScreenHeader title="PŘÍLEŽITOSTNÉ PŘÍJMY" />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {years.length > 1 && (
          <View style={styles.chips}>
            {years.map((y) => (
              <TouchableOpacity key={y} style={[styles.chip, y === year && styles.chipOn]} onPress={() => setYear(y)}>
                <Text style={[styles.chipText, y === year && styles.chipTextOn]}>{y}</Text>
              </TouchableOpacity>
            ))}
          </View>
        )}
        <View style={styles.card}>
          <Text style={styles.total}>{limit.text}</Text>
          {settings.sideIncomeLimitKc > 0 && (
            <View style={styles.bar}>
              <View style={[styles.barFill, { width: `${Math.min(100, limit.pct)}%` }, limit.level === 'over' && styles.barOver]} />
            </View>
          )}
          {limit.warning && <Text style={[styles.warning, limit.level === 'over' && styles.over]}>{limit.warning}</Text>}
        </View>

        <TouchableOpacity style={styles.primary} onPress={() => edit(null)}>
          <Text style={styles.primaryText}>+ PŘIDAT PŘÍJEM</Text>
        </TouchableOpacity>

        {data.items.map((i) => (
          <View key={i.id} style={styles.item}>
            <TouchableOpacity style={styles.itemMain} onPress={() => edit(i)}>
              <Text style={styles.itemTitle}>
                {czDate(i.date)} · {i.payer || i.work || 'Bez popisu'}
              </Text>
              {!!i.payer && !!i.work && <Text style={styles.itemDetail}>{i.work}</Text>}
              <Text style={styles.itemDetail}>{[PAYMENT_LABEL[i.payment], i.note].filter(Boolean).join(' · ')}</Text>
            </TouchableOpacity>
            <View style={styles.itemRight}>
              <Text style={styles.itemAmount}>{incomeKc(i.amountKc)}</Text>
              <TouchableOpacity style={styles.link} onPress={() => setReceipt(i)} accessibilityLabel="Příjmový doklad v PDF">
                <Text style={styles.linkText}>Doklad PDF</Text>
              </TouchableOpacity>
            </View>
          </View>
        ))}
        {data.items.length === 0 && <Text style={styles.hint}>V roce {year} tu zatím nic není.</Text>}

        <Text style={styles.sectionHeader}>ROČNÍ HRANICE (KČ)</Text>
        <TextInput
          style={styles.input}
          value={limitText}
          onChangeText={setLimitText}
          onEndEditing={async () => {
            const v = parseKc(limitText);
            setLimitText(formatNumberCs(v ?? settings.sideIncomeLimitKc));
            if (v === null) return;
            await patch({ sideIncomeLimitKc: v });
            await load();
          }}
          keyboardType="decimal-pad"
          accessibilityLabel="Roční hranice"
          inputAccessoryViewID={KEYBOARD_ACCESSORY_ID}
        />
        <Text style={styles.hint}>{LIMIT_HINT}</Text>

        <Text style={styles.sectionHeader}>NASTAVENÍ</Text>
        <ToggleRow label="Zamknout sekci" description="Face ID nebo kód telefonu při každém otevření." value={settings.sideIncomeLock} onValueChange={setLock} />
        {lockProblem && <Text style={styles.error}>{lockProblem}</Text>}
        <ToggleRow label="Příležitostné příjmy" description="Vypnutím se sekce jen skryje, záznamy zůstanou." value onValueChange={setEnabled} />
        <Text style={styles.hint}>Nejsou ve výkazech, fakturách, zakázkách ani na přehledu. Do počítače jdou jen, když to při přenosu sám zapneš.</Text>
      </ScrollView>

      <BottomSheetModal
        visible={form !== null}
        onClose={() => setForm(null)}
        footer={
          <View style={styles.footer}>
            {form?.original && (
              <TouchableOpacity style={styles.delete} onPress={() => form.original && remove(form.original)}>
                <Text style={styles.deleteText}>SMAZAT</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity style={styles.cancel} onPress={() => setForm(null)}>
              <Text style={styles.cancelText}>Zrušit</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.save} onPress={save}>
              <Text style={styles.primaryText}>ULOŽIT</Text>
            </TouchableOpacity>
          </View>
        }
      >
        {form && (
          <>
            <Text style={styles.title}>{form.original ? 'UPRAVIT PŘÍJEM' : 'PŘIDAT PŘÍJEM'}</Text>
            <Text style={styles.label}>DATUM</Text>
            <TouchableOpacity style={styles.selector} onPress={() => setPickingDate(true)}>
              <Text style={styles.selectorText}>{formatDayLong(form.draft.date)}</Text>
            </TouchableOpacity>
            <Text style={styles.label}>ČÁSTKA (KČ)</Text>
            <TextInput style={styles.input} value={form.amount} onChangeText={(amount) => setForm({ ...form, amount })} keyboardType="decimal-pad" accessibilityLabel="Částka" inputAccessoryViewID={KEYBOARD_ACCESSORY_ID} />
            <Text style={styles.label}>PRO KOHO</Text>
            <TextInput style={styles.input} value={form.draft.payer} onChangeText={(payer) => set({ payer })} accessibilityLabel="Pro koho" inputAccessoryViewID={KEYBOARD_ACCESSORY_ID} />
            <Text style={styles.label}>POPIS PRÁCE</Text>
            <TextInput style={styles.input} value={form.draft.work} onChangeText={(work) => set({ work })} accessibilityLabel="Popis práce" inputAccessoryViewID={KEYBOARD_ACCESSORY_ID} />
            <View style={styles.gap} />
            <SegmentedControl<SideIncomePayment>
              label="Platba"
              value={form.draft.payment}
              onChange={(payment) => set({ payment })}
              options={[
                { label: PAYMENT_LABEL.cash, value: 'cash' },
                { label: PAYMENT_LABEL.account, value: 'account' },
              ]}
            />
            <Text style={styles.label}>POZNÁMKA</Text>
            <TextInput style={[styles.input, styles.note]} value={form.draft.note} onChangeText={(note) => set({ note })} multiline placeholder="Volitelně, na dokladu není" placeholderTextColor={colors.textMuted} accessibilityLabel="Poznámka" inputAccessoryViewID={KEYBOARD_ACCESSORY_ID} />
            <DatePickerSheet
              visible={pickingDate}
              title="DATUM"
              valueIso={form.draft.date}
              onSelect={(date) => {
                set({ date });
                setPickingDate(false);
              }}
              onClose={() => setPickingDate(false)}
            />
          </>
        )}
      </BottomSheetModal>

      <PdfPreview
        html={receipt ? receiptHtml(receipt, settings) : null}
        title="PŘÍJMOVÝ DOKLAD"
        actions={receipt ? [{ label: 'Sdílet PDF', primary: true, onPress: () => shareReceipt(receipt) }] : []}
        onClose={() => setReceipt(null)}
      />
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 40 },
  hint: { color: colors.textMuted, fontFamily: fonts.body, fontSize: fs(13), lineHeight: fs(18), marginVertical: 8 },
  error: { color: colors.danger, fontFamily: fonts.body, fontSize: fs(13), marginBottom: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 },
  chip: { minHeight: MIN_TOUCH, paddingHorizontal: 14, borderRadius: radii.card, borderWidth: 1, borderColor: colors.border, justifyContent: 'center' },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { color: colors.text, fontFamily: fonts.bodySemiBold, fontSize: fs(14) },
  chipTextOn: { color: colors.onAccent },
  card: { backgroundColor: colors.card, borderRadius: radii.card, padding: 14, gap: 10 },
  total: { color: colors.text, fontFamily: fonts.headingBold, fontSize: fs(22) },
  bar: { height: 8, borderRadius: 4, backgroundColor: colors.border, overflow: 'hidden' },
  barFill: { height: 8, backgroundColor: colors.accent },
  barOver: { backgroundColor: colors.danger },
  warning: { color: colors.accent, fontFamily: fonts.bodySemiBold, fontSize: fs(14) },
  over: { color: colors.danger },
  primary: { height: 52, borderRadius: radii.card, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center', marginVertical: 12 },
  primaryText: { color: colors.onAccent, fontFamily: fonts.headingBold, fontSize: fs(17), letterSpacing: 1 },
  item: { flexDirection: 'row', backgroundColor: colors.card, borderRadius: radii.card, paddingLeft: 14, paddingRight: 12, paddingVertical: 10, marginBottom: 8, gap: 10 },
  itemMain: { flex: 1, minHeight: MIN_TOUCH, justifyContent: 'center' },
  itemTitle: { color: colors.text, fontFamily: fonts.bodySemiBold, fontSize: fs(15) },
  itemDetail: { color: colors.textMuted, fontFamily: fonts.body, fontSize: fs(13), marginTop: 2 },
  itemRight: { alignItems: 'flex-end', justifyContent: 'space-between' },
  itemAmount: { color: colors.text, fontFamily: fonts.headingBold, fontSize: fs(18) },
  link: { minHeight: MIN_TOUCH, justifyContent: 'center' },
  linkText: { color: colors.accent, fontFamily: fonts.bodySemiBold, fontSize: fs(13) },
  sectionHeader: { color: colors.textMuted, fontFamily: fonts.headingBold, fontSize: fs(12), letterSpacing: 1, marginTop: 20, marginBottom: 8 },
  title: { color: colors.text, fontFamily: fonts.headingBold, fontSize: fs(16), letterSpacing: 1 },
  label: { color: colors.textMuted, fontFamily: fonts.headingBold, fontSize: fs(12), letterSpacing: 1, marginTop: 14, marginBottom: 6 },
  selector: { minHeight: MIN_TOUCH, borderRadius: radii.card, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 12, justifyContent: 'center' },
  selectorText: { color: colors.text, fontFamily: fonts.bodySemiBold, fontSize: fs(14) },
  input: { minHeight: MIN_TOUCH, borderRadius: radii.card, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 12, color: colors.text, fontFamily: fonts.body, fontSize: fs(16), backgroundColor: colors.background },
  note: { minHeight: 64, paddingVertical: 10, textAlignVertical: 'top', marginBottom: 12 },
  gap: { height: 14 },
  footer: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  save: { flex: 1, height: 52, borderRadius: radii.card, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  cancel: { height: 52, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center' },
  cancelText: { color: colors.textMuted, fontFamily: fonts.body, fontSize: fs(15) },
  delete: { height: 52, paddingHorizontal: 14, borderRadius: radii.card, borderWidth: 1, borderColor: colors.danger, alignItems: 'center', justifyContent: 'center' },
  deleteText: { color: colors.danger, fontFamily: fonts.headingBold, fontSize: fs(15), letterSpacing: 1 },
});
