// Přidání / úprava práce přímo v zakázce, bez místa a polohy (Úpravy 1–5,
// bod 2). Pravidla a cena: packages/core/orderWork.ts.

import { useEffect, useState } from 'react';
import { Alert, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';

import BottomSheetModal from './BottomSheetModal';
import DatePickerSheet from './DatePickerSheet';
import { KEYBOARD_ACCESSORY_ID } from './KeyboardDoneAccessory';
import { formatDayLong, formatHodiny, formatNumberCs, todayIso } from '@/lib/format';
import { deleteOrderWork, hoursFromTimes, orderWorkDraft, saveOrderWork, type OrderWorkDraft } from '@/lib/orderWork';
import { ME_ID, type AppSettings, type DayWorkRecordWithCategory, type Person, type WorkCategory } from '@/lib/types';
import { colors, fonts, fs, MIN_TOUCH, radii } from '@/theme';

interface OrderWorkSheetProps {
  orderId: number;
  target: DayWorkRecordWithCategory | 'new' | null; // null = zavřeno
  categories: WorkCategory[]; // i smazané (úprava starého zápisu)
  people: Person[];
  settings: AppSettings | null;
  onClose: () => void;
  onSaved: () => void;
}

const parseHours = (t: string): number | null => {
  const n = Number(t.replace(',', '.').replace(/\s/g, ''));
  return t.trim() && Number.isFinite(n) ? n : null;
};

export default function OrderWorkSheet({ orderId, target, categories, people, settings, onClose, onSaved }: OrderWorkSheetProps) {
  const [draft, setDraft] = useState<OrderWorkDraft | null>(null);
  const [hours, setHours] = useState('');
  const [pickingDate, setPickingDate] = useState(false);
  const [busy, setBusy] = useState(false);
  const original = target !== null && target !== 'new' ? target : null;
  const locked = original?.invoiceBatchId != null;

  useEffect(() => {
    if (target === null) return;
    /* eslint-disable react-hooks/set-state-in-effect */
    setPickingDate(false);
    setDraft(target === 'new' ? { date: todayIso(), categoryId: null, workerId: ME_ID, timeFrom: '', timeTo: '', hours: null, note: '' } : orderWorkDraft(target));
    setHours(target === 'new' ? '' : formatNumberCs(target.quantity));
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [target]);

  const set = (patch: Partial<OrderWorkDraft>) => setDraft((d) => d && { ...d, ...patch });
  const setTimes = (patch: { timeFrom?: string; timeTo?: string }) => {
    if (!draft || !settings) return;
    const next = { ...draft, ...patch };
    set(patch);
    const h = hoursFromTimes(next.timeFrom, next.timeTo, settings);
    if (h !== null) setHours(formatNumberCs(h));
  };

  const save = async () => {
    if (!draft || busy) return;
    setBusy(true);
    try {
      const warning = await saveOrderWork(orderId, original, { ...draft, hours: parseHours(hours) });
      onClose();
      onSaved();
      if (warning) Alert.alert('Nevyřešená závada', warning);
    } catch (err) {
      Alert.alert('Nejde uložit', err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const remove = (r: DayWorkRecordWithCategory) =>
    Alert.alert('Smazat práci', `${r.categoryName} · ${formatHodiny(r.quantity)} · ${formatDayLong(r.date)}`, [
      { text: 'Zrušit', style: 'cancel' },
      {
        text: 'Smazat',
        style: 'destructive',
        onPress: async () => {
          await deleteOrderWork(r);
          onClose();
          onSaved();
        },
      },
    ]);

  const footer = (
    <View style={styles.footer}>
      {original && !locked && (
        <TouchableOpacity style={styles.delete} onPress={() => remove(original)}>
          <Text style={styles.deleteText}>SMAZAT</Text>
        </TouchableOpacity>
      )}
      <TouchableOpacity style={styles.cancel} onPress={onClose}>
        <Text style={styles.cancelText}>{locked ? 'Zavřít' : 'Zrušit'}</Text>
      </TouchableOpacity>
      {!locked && (
        <TouchableOpacity style={[styles.save, busy && styles.off]} disabled={busy} onPress={save}>
          <Text style={styles.saveText}>ULOŽIT</Text>
        </TouchableOpacity>
      )}
    </View>
  );

  return (
    <BottomSheetModal visible={target !== null} onClose={onClose} footer={footer}>
      {draft && (
        <>
          <Text style={styles.title}>{original ? 'UPRAVIT PRÁCI' : 'PŘIDAT PRÁCI'}</Text>
          <Text style={styles.hint}>{locked ? 'Vyfakturovaný zápis nejde změnit.' : 'Ruční záznam bez místa a polohy.'}</Text>

          <Text style={styles.label}>DATUM</Text>
          <TouchableOpacity style={styles.selector} disabled={locked} onPress={() => setPickingDate(true)}>
            <Text style={styles.selectorText}>{formatDayLong(draft.date)}</Text>
            <Text style={styles.chevron}>›</Text>
          </TouchableOpacity>

          <Text style={styles.label}>PRÁCE / STROJ</Text>
          <View style={styles.chips}>
            {categories
              .filter((c) => !c.isDeleted || c.id === draft.categoryId)
              .map((c) => (
                <TouchableOpacity key={c.id} disabled={locked} style={[styles.chip, draft.categoryId === c.id && styles.chipOn]} onPress={() => set({ categoryId: c.id })}>
                  <View style={[styles.swatch, { backgroundColor: c.color }]} />
                  <Text style={[styles.chipText, draft.categoryId === c.id && styles.chipTextOn]}>{c.name}</Text>
                </TouchableOpacity>
              ))}
          </View>

          <Text style={styles.label}>ČAS OD–DO, NEBO JEN HODINY</Text>
          <View style={styles.row}>
            <TextInput
              style={styles.input}
              editable={!locked}
              value={draft.timeFrom}
              onChangeText={(timeFrom) => setTimes({ timeFrom })}
              placeholder="od 7:00"
              placeholderTextColor={colors.textMuted}
              keyboardType="numbers-and-punctuation"
              inputAccessoryViewID={KEYBOARD_ACCESSORY_ID}
            />
            <Text style={styles.dash}>–</Text>
            <TextInput
              style={styles.input}
              editable={!locked}
              value={draft.timeTo}
              onChangeText={(timeTo) => setTimes({ timeTo })}
              placeholder="do 15:30"
              placeholderTextColor={colors.textMuted}
              keyboardType="numbers-and-punctuation"
              inputAccessoryViewID={KEYBOARD_ACCESSORY_ID}
            />
            <TextInput
              style={[styles.input, styles.hours]}
              editable={!locked}
              value={hours}
              onChangeText={setHours}
              placeholder="hodiny"
              placeholderTextColor={colors.textMuted}
              keyboardType="decimal-pad"
              accessibilityLabel="Počet hodin"
              inputAccessoryViewID={KEYBOARD_ACCESSORY_ID}
            />
            <Text style={styles.dash}>h</Text>
          </View>

          <Text style={styles.label}>KDO</Text>
          <View style={styles.chips}>
            {people.map((p) => (
              <TouchableOpacity key={p.id} disabled={locked} style={[styles.chip, draft.workerId === p.id && styles.chipOn]} onPress={() => set({ workerId: p.id })}>
                <Text style={[styles.chipText, draft.workerId === p.id && styles.chipTextOn]}>{p.isMe ? 'Já' : p.name}</Text>
              </TouchableOpacity>
            ))}
          </View>

          <Text style={styles.label}>POZNÁMKA</Text>
          <TextInput
            style={[styles.input, styles.note]}
            editable={!locked}
            value={draft.note}
            onChangeText={(note) => set({ note })}
            multiline
            placeholder="Volitelně"
            placeholderTextColor={colors.textMuted}
            inputAccessoryViewID={KEYBOARD_ACCESSORY_ID}
          />
          <DatePickerSheet
            visible={pickingDate}
            title="DATUM PRÁCE"
            valueIso={draft.date}
            onSelect={(date) => {
              set({ date });
              setPickingDate(false);
            }}
            onClose={() => setPickingDate(false)}
          />
        </>
      )}
    </BottomSheetModal>
  );
}

const styles = StyleSheet.create({
  title: { color: colors.text, fontFamily: fonts.headingBold, fontSize: fs(16), letterSpacing: 1 },
  hint: { color: colors.textMuted, fontFamily: fonts.body, fontSize: fs(12), marginTop: 4 },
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
  input: { flex: 1, minHeight: MIN_TOUCH, borderRadius: radii.card, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 12, color: colors.text, fontFamily: fonts.body, fontSize: fs(16), backgroundColor: colors.background },
  hours: { flex: 0.9 },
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
