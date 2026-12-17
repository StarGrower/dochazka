// Nastavení -> Přenos do počítače: export do zašifrovaného souboru .dprenos
// (vše / období / jedna zakázka, volitelně bez přesných poloh) a heslo pro
// přenos, načtení zpátky z počítače (nacteni.tsx), jeho vrácení a volba, kdo
// vystavuje faktury.

import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import type { File } from 'expo-file-system';
import { router, useFocusEffect } from 'expo-router';

import BottomSheetModal from '@/components/BottomSheetModal';
import { KEYBOARD_ACCESSORY_ID } from '@/components/KeyboardDoneAccessory';
import SafeScreen from '@/components/SafeScreen';
import ScreenHeader from '@/components/ScreenHeader';
import SegmentedControl from '@/components/SegmentedControl';
import ToggleRow from '@/components/ToggleRow';
import { countOwnChanges } from '@/lib/changeLog';
import { getSettings } from '@/lib/db';
import { todayIso } from '@/lib/format';
import { czDate, parseCzDate } from '@/lib/invoiceCalc';
import { getIssuer, takeOverIssuing, type IssuerRole } from '@/lib/issuer';
import { suggestInvoiceNumber } from '@/lib/invoices';
import { listOrders } from '@/lib/orders';
import { exportTransfer, getLastExport, getNoLocations, markIssuerAsked, setNoLocations, shareTransfer, undoableImport, undoTransfer, wasIssuerAsked, type ExportRecord } from '@/lib/transfer';
import type { ExportScope } from '@/lib/transferData';
import { MIN_PASSWORD_LENGTH, normalizePassword } from '@/lib/transferFormat';
import type { Order } from '@/lib/types';
import { colors, fonts, fs, MIN_TOUCH, radii } from '@/theme';
import DochazkaNative from '../../modules/dochazka-native/src/DochazkaNative';

type ScopeKind = ExportScope['kind'];

const formatSize = (bytes: number) =>
  bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(bytes / 1024))} kB`;

function formatWhen(iso: string): string {
  const d = new Date(iso);
  return `${d.getDate()}. ${d.getMonth() + 1}. ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export default function PrenosScreen() {
  const [kind, setKind] = useState<ScopeKind>('all');
  const [from, setFrom] = useState(czDate(`${todayIso().slice(0, 7)}-01`));
  const [to, setTo] = useState(czDate(todayIso()));
  const [orders, setOrders] = useState<Order[]>([]);
  const [orderId, setOrderId] = useState<number | null>(null);
  const [noLocations, setNoLocationsState] = useState(true);
  const [hasIncomes, setHasIncomes] = useState(false); // sekce příležitostných příjmů je zapnutá
  const [sideIncomes, setSideIncomes] = useState(false); // vždy znovu vypnuté
  const [hasPassword, setHasPassword] = useState(false);
  const [last, setLast] = useState<ExportRecord | null>(null);
  const [result, setResult] = useState<{ file: File; record: ExportRecord } | null>(null);
  const [busy, setBusy] = useState(false);
  // Okno s heslem; `exportAfter` = otevřel ho první export.
  const [passwordFor, setPasswordFor] = useState<{ exportAfter: boolean } | null>(null);
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [visible, setVisible] = useState(false);
  const [issuer, setIssuer] = useState<IssuerRole>('me');
  const [undoable, setUndoable] = useState<{ importedAt: string; path: string } | null>(null);
  const handOver = useRef(false); // předat vystavování v právě vytvářeném souboru

  const load = useCallback(async () => {
    setHasPassword(DochazkaNative.hasTransferPassword());
    setOrders(await listOrders());
    setHasIncomes((await getSettings()).sideIncomeEnabled);
    setNoLocationsState(await getNoLocations());
    setLast(await getLastExport());
    setIssuer((await getIssuer()).role);
    setUndoable(await undoableImport());
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const scope = (): ExportScope | string => {
    if (kind === 'all') return { kind };
    if (kind === 'order') return orderId !== null ? { kind, orderId } : 'Vyber zakázku.';
    const a = parseCzDate(from);
    const b = parseCzDate(to);
    if (!a || !b) return 'Zadej datum ve tvaru 1. 10. 2026.';
    return a <= b ? { kind, from: a, to: b } : 'Datum „od“ je až po datu „do“.';
  };

  const share = async (file: File) => {
    try {
      await shareTransfer(file);
    } catch (err) {
      Alert.alert('Sdílení se nepovedlo', err instanceof Error ? err.message : String(err));
    }
  };

  const runExport = async () => {
    const chosen = scope();
    if (typeof chosen === 'string') {
      Alert.alert('Rozsah přenosu', chosen);
      return;
    }
    setBusy(true);
    setResult(null);
    try {
      // Ať se stihne překreslit (balení delších dat na chvíli zabere celé vlákno).
      await new Promise((r) => setTimeout(r, 50));
      const done = await exportTransfer({ scope: handOver.current ? { kind: 'all' } : chosen, noLocations, handOver: handOver.current, sideIncomes: sideIncomes && kind === 'all' });
      setIssuer((await getIssuer()).role);
      setResult(done);
      setLast(done.record);
      await share(done.file);
    } catch (err) {
      Alert.alert('Export se nepovedl', err instanceof Error ? err.message : String(err));
    } finally {
      handOver.current = false;
      setBusy(false);
    }
  };

  const openPassword = (exportAfter: boolean) => {
    setPassword('');
    setRepeat('');
    setVisible(false);
    setPasswordFor({ exportAfter });
  };

  const handleExport = async () => {
    const chosen = scope();
    if (typeof chosen === 'string') {
      Alert.alert('Rozsah přenosu', chosen);
      return;
    }
    const go = () => (hasPassword ? runExport() : openPassword(true));
    if (kind !== 'all' || issuer !== 'me' || (await wasIssuerAsked())) {
      go();
      return;
    }
    const answer = (toComputer: boolean) => async () => {
      handOver.current = toComputer;
      await markIssuerAsked();
      go();
    };
    Alert.alert(
      'Kdo bude dál vystavovat faktury?',
      'Vystavovat může vždy jen jedno zařízení, aby dvě faktury neměly stejné číslo. Druhé píše koncepty. Počítač začne, až soubor načte. Změnit to jde dole na téhle obrazovce.',
      [
        { text: 'Počítač', onPress: answer(true) },
        { text: 'Zatím telefon', onPress: answer(false) },
        { text: 'Zrušit', style: 'cancel' },
      ]
    );
  };

  // Předání počítači jde jen v souboru se všemi daty, ať počítač zná všechna čísla.
  const askHandOver = () =>
    Alert.alert(
      'Předat vystavování faktur počítači?',
      'Vytvoří se soubor se všemi daty. Telefon přestane faktury vystavovat hned, počítač začne, až soubor načte. Koncepty půjdou psát v telefonu dál.',
      [
        { text: 'Zrušit', style: 'cancel' },
        {
          text: 'Předat a vytvořit soubor',
          onPress: () => {
            handOver.current = true;
            if (hasPassword) runExport();
            else openPassword(true);
          },
        },
      ]
    );

  const askTakeOver = async () => {
    const next = await suggestInvoiceNumber(todayIso());
    Alert.alert(
      'Vystavovat faktury v telefonu?',
      `Použij jen když počítač nefunguje, nebo předání ještě nenačetl. Další faktura by měla číslo ${next}. Jestli počítač vystavil novější, kterou telefon nezná, měly by dvě faktury stejné číslo.\n\nBěžně roli předává počítač: Poslat do telefonu → Předat vystavování faktur.`,
      [
        { text: 'Zrušit', style: 'cancel' },
        {
          text: 'Převzít',
          style: 'destructive',
          onPress: async () => {
            await takeOverIssuing();
            await load();
          },
        },
      ]
    );
  };

  const askUndo = async () => {
    if (!undoable) return;
    const lost = await countOwnChanges(undoable.importedAt);
    Alert.alert(
      'Vrátit poslední načtení?',
      `Data se vrátí do stavu před načtením ${formatWhen(undoable.importedAt)}. Ztratí se i pobyty, jízdy a zápisy od té doby${lost > 0 ? ` (tvých úprav: ${lost})` : ''}. Appka se pak znovu načte.`,
      [
        { text: 'Nechat', style: 'cancel' },
        {
          text: 'Vrátit načtení',
          style: 'destructive',
          onPress: async () => {
            setBusy(true);
            try {
              await undoTransfer(undoable.path);
            } catch (err) {
              setBusy(false);
              Alert.alert('Vrácení se nepovedlo', err instanceof Error ? err.message : String(err));
            }
          },
        },
      ]
    );
  };

  const closePassword = () => {
    handOver.current = false;
    setPasswordFor(null);
  };

  const suggest = () => {
    const text = DochazkaNative.suggestTransferPassword();
    setPassword(text);
    setRepeat(text);
    setVisible(true);
  };

  const clean = normalizePassword(password);
  const problem =
    clean.length === 0
      ? null
      : clean.length < MIN_PASSWORD_LENGTH
        ? `Ještě ${MIN_PASSWORD_LENGTH - clean.length} zn. (nejmíň ${MIN_PASSWORD_LENGTH}).`
        : repeat.length > 0 && clean !== normalizePassword(repeat)
          ? 'Hesla se neshodují.'
          : null;
  const canSave = clean.length >= MIN_PASSWORD_LENGTH && clean === normalizePassword(repeat);

  const savePassword = async () => {
    if (!canSave || !passwordFor) return;
    try {
      DochazkaNative.setTransferPassword(clean);
    } catch (err) {
      Alert.alert('Heslo se nepovedlo uložit', err instanceof Error ? err.message : String(err));
      return;
    }
    const { exportAfter } = passwordFor;
    setPasswordFor(null);
    setPassword('');
    setRepeat('');
    setHasPassword(true);
    if (!exportAfter) return;
    // Okno se musí nejdřív zavřít, jinak by iOS neměl kde otevřít Sdílet.
    await new Promise((r) => setTimeout(r, 600));
    await runExport();
  };

  return (
    <SafeScreen style={styles.container}>
      <ScreenHeader title="PŘENOS DO POČÍTAČE" />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.hint}>
          Vytvoří zašifrovaný soubor, který pošleš do počítače (AirDrop, e-mail, iCloud Drive). Otevře ho jen ten, kdo zná heslo. Data v
          telefonu se nezmění.
        </Text>

        <SegmentedControl<ScopeKind>
          label="Co přenést"
          value={kind}
          onChange={setKind}
          options={[
            { label: 'Vše', value: 'all' },
            { label: 'Období', value: 'period' },
            { label: 'Jedna zakázka', value: 'order' },
          ]}
        />
        {kind === 'period' && (
          <View style={styles.dates}>
            <TextInput style={styles.dateInput} value={from} onChangeText={setFrom} accessibilityLabel="Od" placeholder="1. 10. 2026" placeholderTextColor={colors.textMuted} keyboardType="numbers-and-punctuation" inputAccessoryViewID={KEYBOARD_ACCESSORY_ID} />
            <Text style={styles.dash}>–</Text>
            <TextInput style={styles.dateInput} value={to} onChangeText={setTo} accessibilityLabel="Do" placeholder="31. 10. 2026" placeholderTextColor={colors.textMuted} keyboardType="numbers-and-punctuation" inputAccessoryViewID={KEYBOARD_ACCESSORY_ID} />
          </View>
        )}
        {kind === 'order' && (
          <View style={styles.chips}>
            {orders.map((o) => (
              <TouchableOpacity key={o.id} style={[styles.chip, orderId === o.id && styles.chipOn]} onPress={() => setOrderId(o.id)}>
                <Text style={[styles.chipText, orderId === o.id && styles.chipTextOn]}>{o.name}</Text>
              </TouchableOpacity>
            ))}
            {orders.length === 0 && <Text style={styles.hint}>Zatím nemáš žádnou zakázku.</Text>}
          </View>
        )}
        {kind !== 'all' && <Text style={styles.hint}>Přidají se i stroje, místa, zakázky, odběratelé a lidé, na které záznamy odkazují.</Text>}

        <ToggleRow
          label="Bez přesných poloh"
          description="Vynechá body GPS, trasy i souřadnice míst a pobytů. Názvy míst, časy, hodiny, stroje a km zůstanou."
          value={noLocations}
          onValueChange={(v) => {
            setNoLocationsState(v);
            setNoLocations(v);
          }}
        />
        {hasIncomes && kind === 'all' && (
          <ToggleRow
            label="Včetně příležitostných příjmů"
            description="Jen do tvého počítače. Soubor pro někoho jiného s nimi nevytvářej."
            value={sideIncomes}
            onValueChange={setSideIncomes}
          />
        )}

        <TouchableOpacity style={[styles.primary, busy && styles.disabled]} onPress={handleExport} disabled={busy}>
          {busy ? <ActivityIndicator color={colors.onAccent} /> : <Text style={styles.primaryText}>EXPORTOVAT</Text>}
        </TouchableOpacity>

        {result ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Exportováno: {result.record.text}.</Text>
            <Text style={styles.cardDetail}>
              {result.record.fileName} · {formatSize(result.record.size)}
            </Text>
            <TouchableOpacity style={styles.secondary} onPress={() => share(result.file)}>
              <Text style={styles.secondaryText}>Sdílet znovu</Text>
            </TouchableOpacity>
          </View>
        ) : (
          last && (
            <Text style={styles.hint}>
              Poslední export {formatWhen(last.at)}: {last.text}.
            </Text>
          )
        )}

        <Text style={styles.sectionHeader}>HESLO PRO PŘENOS</Text>
        <Text style={styles.hint}>
          {hasPassword
            ? 'Heslo je uložené v Klíčence tohoto telefonu. Na počítači ho zadáš při otevření souboru. Když ho zapomeneš, nastav nové a pošli nový soubor.'
            : 'Nastavíš ho při prvním exportu. Uloží se do Klíčenky tohoto telefonu.'}
        </Text>
        <TouchableOpacity style={styles.secondary} onPress={() => openPassword(false)} disabled={busy}>
          <Text style={styles.secondaryText}>{hasPassword ? 'Změnit heslo' : 'Nastavit heslo'}</Text>
        </TouchableOpacity>

        <Text style={styles.sectionHeader}>NAČÍST Z POČÍTAČE</Text>
        <Text style={styles.hint}>Úpravy z počítače se sloučí s tím, co je v telefonu. Nejdřív uvidíš, co se změní.</Text>
        <TouchableOpacity style={styles.secondary} onPress={() => router.push('/settings/nacteni')} disabled={busy}>
          <Text style={styles.secondaryText}>Vybrat soubor z počítače</Text>
        </TouchableOpacity>
        {undoable && (
          <TouchableOpacity style={[styles.secondary, styles.gap]} onPress={askUndo} disabled={busy}>
            <Text style={styles.secondaryText}>Vrátit načtení z {formatWhen(undoable.importedAt)}</Text>
          </TouchableOpacity>
        )}

        <Text style={styles.sectionHeader}>FAKTURY VYSTAVUJE</Text>
        <Text style={styles.hint}>
          {issuer === 'me'
            ? 'Telefon. Vystavuje vždy jen jedno zařízení, aby dvě faktury neměly stejné číslo.'
            : issuer === 'offered'
              ? 'Předáno počítači, ale ještě to nepotvrdil. Načti v něm poslední soubor se všemi daty.'
              : 'Počítač. V telefonu jde psát koncepty, zpátky přijdou vystavené.'}
        </Text>
        <TouchableOpacity style={styles.secondary} onPress={issuer === 'me' ? askHandOver : askTakeOver} disabled={busy}>
          <Text style={styles.secondaryText}>{issuer === 'me' ? 'Předat počítači' : 'Vystavovat zase v telefonu'}</Text>
        </TouchableOpacity>
      </ScrollView>

      <BottomSheetModal
        visible={passwordFor !== null}
        onClose={closePassword}
        footer={
          <View style={styles.footerRow}>
            <TouchableOpacity style={styles.footerCancel} onPress={closePassword}>
              <Text style={styles.footerCancelText}>Zrušit</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.footerCta, !canSave && styles.disabled]} onPress={savePassword} disabled={!canSave}>
              <Text style={styles.primaryText}>{passwordFor?.exportAfter ? 'ULOŽIT A EXPORTOVAT' : 'ULOŽIT HESLO'}</Text>
            </TouchableOpacity>
          </View>
        }
      >
        <Text style={styles.modalTitle}>HESLO PRO PŘENOS</Text>
        <Text style={styles.hint}>
          Nejmíň {MIN_PASSWORD_LENGTH} znaků. Stejné heslo zadáš na počítači, tak si ho ulož. Neposílej ho stejnou cestou jako soubor.
          {hasPassword ? ' Dřív poslané soubory půjdou otevřít jen starým heslem.' : ''}
        </Text>
        {/* textContentType: jinak iOS přes pole nabízí vlastní "silné heslo". */}
        <TextInput
          style={styles.input}
          value={password}
          onChangeText={setPassword}
          placeholder="Heslo"
          placeholderTextColor={colors.textMuted}
          secureTextEntry={!visible}
          textContentType="oneTimeCode"
          autoCapitalize="none"
          autoCorrect={false}
          inputAccessoryViewID={KEYBOARD_ACCESSORY_ID}
        />
        <TextInput
          style={styles.input}
          value={repeat}
          onChangeText={setRepeat}
          placeholder="Heslo znovu"
          placeholderTextColor={colors.textMuted}
          secureTextEntry={!visible}
          textContentType="oneTimeCode"
          autoCapitalize="none"
          autoCorrect={false}
          inputAccessoryViewID={KEYBOARD_ACCESSORY_ID}
        />
        {problem && <Text style={styles.error}>{problem}</Text>}
        <View style={styles.row}>
          <TouchableOpacity style={[styles.secondary, styles.flex]} onPress={suggest}>
            <Text style={styles.secondaryText}>Vygenerovat</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.secondary, styles.flex]} onPress={() => setVisible((v) => !v)}>
            <Text style={styles.secondaryText}>{visible ? 'Skrýt' : 'Zobrazit'}</Text>
          </TouchableOpacity>
        </View>
      </BottomSheetModal>
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 40 },
  flex: { flex: 1 },
  gap: { marginTop: 8 },
  hint: { color: colors.textMuted, fontFamily: fonts.body, fontSize: fs(13), lineHeight: fs(18), marginBottom: 10 },
  error: { color: colors.danger, fontFamily: fonts.body, fontSize: fs(13), marginBottom: 8 },
  sectionHeader: { color: colors.textMuted, fontFamily: fonts.headingBold, fontSize: fs(12), letterSpacing: 1, marginTop: 20, marginBottom: 8 },
  dates: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  dateInput: { flex: 1, borderWidth: 1, borderColor: colors.border, borderRadius: radii.card, paddingHorizontal: 12, minHeight: MIN_TOUCH, color: colors.text, fontFamily: fonts.body, fontSize: fs(16), backgroundColor: colors.card, textAlign: 'center' },
  dash: { color: colors.textMuted, fontSize: fs(18) },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 },
  chip: { minHeight: MIN_TOUCH, paddingHorizontal: 14, borderRadius: radii.card, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, justifyContent: 'center' },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { color: colors.text, fontFamily: fonts.bodySemiBold, fontSize: fs(14) },
  chipTextOn: { color: colors.onAccent },
  primary: { height: 54, borderRadius: radii.card, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center', marginTop: 8, marginBottom: 12 },
  primaryText: { color: colors.onAccent, fontFamily: fonts.headingBold, fontSize: fs(17), letterSpacing: 1 },
  disabled: { opacity: 0.5 },
  card: { backgroundColor: colors.card, borderRadius: radii.card, padding: 14, gap: 8 },
  cardTitle: { color: colors.text, fontFamily: fonts.bodySemiBold, fontSize: fs(16) },
  cardDetail: { color: colors.textMuted, fontFamily: fonts.body, fontSize: fs(13) },
  row: { flexDirection: 'row', gap: 8, marginBottom: 8 },
  secondary: { minHeight: MIN_TOUCH, borderRadius: radii.card, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  secondaryText: { color: colors.text, fontFamily: fonts.bodySemiBold, fontSize: fs(14) },
  modalTitle: { color: colors.text, fontFamily: fonts.headingBold, fontSize: fs(16), letterSpacing: 1, marginBottom: 10 },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: radii.card, paddingHorizontal: 12, minHeight: 50, color: colors.text, fontFamily: 'Menlo', fontSize: fs(16), backgroundColor: colors.background, marginBottom: 8 },
  footerRow: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  footerCta: { flex: 1, height: 52, borderRadius: radii.card, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  footerCancel: { height: 52, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center' },
  footerCancelText: { color: colors.textMuted, fontFamily: fonts.body, fontSize: fs(15) },
});
