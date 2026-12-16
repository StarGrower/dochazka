// Načtení z počítače: soubor .dprenos -> heslo -> náhled (co se změní) ->
// u rozdílů volba verze -> záloha -> sloučení. Nic se nepřepíše bez
// potvrzení. Otevírá se z Přenosu do počítače, nebo klepnutím na soubor
// v Souborech (app/+native-intent.ts, ?soubor=).

import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';

import { KEYBOARD_ACCESSORY_ID } from '@/components/KeyboardDoneAccessory';
import SafeScreen from '@/components/SafeScreen';
import ScreenHeader from '@/components/ScreenHeader';
import { syncInvoiceReminders } from '@/lib/invoiceReminders';
import { confirmTransfer, forgetTransferFile, pickTransfer, previewTransfer, readTransfer } from '@/lib/transfer';
import { summaryText, type TransferPackage } from '@/lib/transferFormat';
import type { ConflictChoice } from '@/lib/transferImport';
import type { ImportPreview, PreviewItem, PreviewSide } from '@/lib/transferPreview';
import { colors, fonts, fs, MIN_TOUCH, radii } from '@/theme';
import DochazkaNative from '../../modules/dochazka-native/src/DochazkaNative';

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));
const wrongPassword = (err: unknown) => /Špatné heslo|není nastavené/.test(message(err));
const SHOWN = 100;

function when(iso: string): string {
  const d = new Date(iso);
  return `${d.getDate()}. ${d.getMonth() + 1}. ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
}

const ACTION: Record<string, string> = { add: 'Nové', take: 'Změna', delete: 'Smazané' };

export default function NacteniScreen() {
  const { soubor } = useLocalSearchParams<{ soubor?: string }>();
  const [path, setPath] = useState<string | null>(null); // čeká na heslo
  const [password, setPassword] = useState('');
  const [found, setFound] = useState<{ pkg: TransferPackage; preview: ImportPreview } | null>(null);
  const [choices, setChoices] = useState<Record<string, ConflictChoice>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const opened = useRef<string | null>(null);

  const read = useCallback(async (file: string, typed: string) => {
    setBusy('Otevírám soubor…');
    setProblem(null);
    setFound(null);
    try {
      // Ať se stihne překreslit, dešifrování chvíli trvá.
      await new Promise((r) => setTimeout(r, 50));
      const pkg = await readTransfer(file, typed);
      const preview = await previewTransfer(pkg);
      setChoices(Object.fromEntries(preview.conflicts.map((c) => [c.key, 'mine' as const])));
      setFound({ pkg, preview });
      setPath(null);
      forgetTransferFile(file);
    } catch (err) {
      if (wrongPassword(err)) {
        setPath(file);
        // Poprvé se zkouší heslo z Klíčenky; že nesedí, není chyba člověka.
        setProblem(typed ? message(err) : null);
      } else {
        setPath(null);
        setProblem(message(err));
        forgetTransferFile(file);
      }
    } finally {
      setBusy(null);
    }
  }, []);

  useEffect(() => {
    if (!soubor || opened.current === soubor) return;
    opened.current = soubor;
    read(soubor, '');
  }, [soubor, read]);

  const pick = async () => {
    setProblem(null);
    try {
      const file = await pickTransfer();
      if (file) await read(file, '');
    } catch (err) {
      setProblem(message(err));
    }
  };

  const confirm = async () => {
    if (!found) return;
    setBusy('Zálohuji a načítám…');
    try {
      await new Promise((r) => setTimeout(r, 50));
      const { counts } = await confirmTransfer(found.pkg, choices);
      syncInvoiceReminders();
      Alert.alert('Načteno', `Nové: ${counts.add}, změněné: ${counts.take}, smazané: ${counts.delete}${counts.conflict ? `, vybrané rozdíly: ${counts.conflict}` : ''}.`);
      router.back();
    } catch (err) {
      setProblem(`Nic se nezměnilo. ${message(err)}`);
    } finally {
      setBusy(null);
    }
  };

  const p = found?.preview ?? null;
  const nothing = p !== null && p.issuer === null && p.added + p.changed + p.deleted + p.conflicts.length === 0;

  return (
    <SafeScreen style={styles.container}>
      <ScreenHeader title="NAČÍST Z POČÍTAČE" />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.hint}>Nic se nepřepíše, dokud nepotvrdíš. Před načtením se udělá záloha a načtení jde vrátit.</Text>
        {problem && <Text style={styles.problem}>{problem}</Text>}
        {busy && (
          <View style={styles.busy}>
            <ActivityIndicator color={colors.accent} />
            <Text style={styles.text}>{busy}</Text>
          </View>
        )}

        {!busy && !found && path === null && (
          <>
            <Text style={styles.hint}>Na počítači: Poslat do telefonu → Vytvořit soubor. Soubor .dprenos si pošli do telefonu (iCloud Drive, e-mail) a vyber ho tady.</Text>
            <TouchableOpacity style={styles.primary} onPress={pick}>
              <Text style={styles.primaryText}>VYBRAT SOUBOR</Text>
            </TouchableOpacity>
          </>
        )}

        {!busy && path !== null && (
          <>
            <Text style={styles.section}>HESLO PRO PŘENOS</Text>
            <Text style={styles.hint}>{DochazkaNative.hasTransferPassword() ? 'Uložené heslo k souboru nesedí. Zadej to, které je nastavené na počítači.' : 'Zadej heslo, které je nastavené na počítači.'}</Text>
            <TextInput
              style={styles.input}
              value={password}
              onChangeText={setPassword}
              placeholder="Heslo"
              placeholderTextColor={colors.textMuted}
              secureTextEntry
              textContentType="oneTimeCode"
              autoCapitalize="none"
              autoCorrect={false}
              inputAccessoryViewID={KEYBOARD_ACCESSORY_ID}
            />
            <TouchableOpacity style={[styles.primary, !password.trim() && styles.disabled]} disabled={!password.trim()} onPress={() => read(path, password)}>
              <Text style={styles.primaryText}>POKRAČOVAT</Text>
            </TouchableOpacity>
          </>
        )}

        {!busy && found && p && (
          <>
            <View style={styles.card}>
              <Text style={styles.cardTitle}>{found.pkg.manifest.person.name}</Text>
              <Text style={styles.muted}>Vytvořeno {when(found.pkg.manifest.createdAt)} · {summaryText(found.pkg.manifest)}</Text>
            </View>

            {p.older ? (
              <Text style={styles.problem}>Tenhle soubor je starší než poslední načtený, takže se z něj nic nenačte. Vytvoř na počítači nový.</Text>
            ) : (
              <>
                <View style={styles.counts}>
                  {([['Nové', p.added], ['Změněné', p.changed], ['Smazané', p.deleted], ['Rozdíly', p.conflicts.length]] as const).map(([label, n]) => (
                    <View key={label} style={styles.count}>
                      <Text style={[styles.countValue, label === 'Rozdíly' && n > 0 && styles.accent]}>{n}</Text>
                      <Text style={styles.muted}>{label}</Text>
                    </View>
                  ))}
                </View>
                {nothing && <Text style={styles.text}>Všechno už tu je, v souboru není nic nového.</Text>}
                {p.issuer === 'other' && <Text style={styles.notice}>Faktury bude dál vystavovat počítač. V telefonu půjde psát jen koncepty.</Text>}
                {p.issuer === 'me' && <Text style={styles.notice}>Počítač předává vystavování faktur tomuhle telefonu.</Text>}
                {p.duplicateNumbers.length > 0 && (
                  <Text style={styles.problem}>
                    Pod číslem {p.duplicateNumbers.join(', ')} jsou dvě různé faktury. Nic se samo nepřečísluje: po načtení jednu zruš a vystav znovu s novým číslem.
                  </Text>
                )}

                {p.conflicts.length > 0 && (
                  <>
                    <Text style={styles.section}>ROZDÍLY - KTERÁ VERZE PLATÍ?</Text>
                    <View style={styles.row}>
                      {(['mine', 'theirs'] as const).map((c) => (
                        <TouchableOpacity key={c} style={[styles.secondary, styles.flex]} onPress={() => setChoices(Object.fromEntries(p.conflicts.map((x) => [x.key, c])))}>
                          <Text style={styles.secondaryText}>{c === 'mine' ? 'Všude telefon' : 'Všude počítač'}</Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                    {p.conflicts.map((c) => (
                      <Conflict key={c.key} item={c} choice={choices[c.key]} onChoose={(v) => setChoices((all) => ({ ...all, [c.key]: v }))} />
                    ))}
                  </>
                )}

                {p.changes.length > 0 && (
                  <>
                    <Text style={styles.section}>CO SE NAČTE</Text>
                    <View style={styles.card}>
                      {p.changes.slice(0, SHOWN).map((c) => (
                        <View key={c.key} style={styles.change}>
                          <Text style={styles.muted}>{ACTION[c.action]} · {c.title}</Text>
                          <Text style={styles.text}>{changeText(c)}</Text>
                        </View>
                      ))}
                      {p.changes.length > SHOWN && <Text style={styles.muted}>…a dalších {p.changes.length - SHOWN}.</Text>}
                    </View>
                  </>
                )}
              </>
            )}

            {!p.older && !nothing && (
              <TouchableOpacity style={styles.primary} onPress={confirm}>
                <Text style={styles.primaryText}>NAČÍST ZMĚNY</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity style={styles.secondary} onPress={() => router.back()}>
              <Text style={styles.secondaryText}>{p.older || nothing ? 'Zavřít' : 'Zrušit'}</Text>
            </TouchableOpacity>
          </>
        )}
      </ScrollView>
    </SafeScreen>
  );
}

// "Množství: 8 → 7,5"
function changeText(c: PreviewItem): string {
  if (c.action === 'take' && c.mine && c.theirs) {
    return c.mine.details.map((d, i) => `${d} → ${c.theirs?.details[i]?.replace(/^[^:]+: /, '') ?? ''}`).join('\n');
  }
  return (c.theirs ?? c.mine)?.headline ?? '';
}

function Conflict({ item, choice, onChoose }: { item: PreviewItem; choice: ConflictChoice; onChoose(c: ConflictChoice): void }) {
  const side = (value: ConflictChoice, who: string, s: PreviewSide | null) => (
    <TouchableOpacity style={[styles.side, choice === value && styles.sideOn]} onPress={() => onChoose(value)} accessibilityRole="radio" accessibilityState={{ selected: choice === value }}>
      <Text style={[styles.muted, choice === value && styles.accent]}>{choice === value ? '● ' : '○ '}{who}{s?.updatedAt ? ` · ${when(s.updatedAt)}` : ''}</Text>
      <Text style={styles.sideTitle}>{s ? s.headline : 'Smazané'}</Text>
      {s?.details.map((d) => <Text key={d} style={styles.muted}>{d}</Text>)}
    </TouchableOpacity>
  );
  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>{item.title}</Text>
      {side('mine', 'V telefonu', item.mine)}
      {side('theirs', 'Z počítače', item.theirs)}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 40, gap: 10 },
  flex: { flex: 1 },
  hint: { color: colors.textMuted, fontFamily: fonts.body, fontSize: fs(13), lineHeight: fs(18) },
  text: { color: colors.text, fontFamily: fonts.body, fontSize: fs(15), lineHeight: fs(20) },
  muted: { color: colors.textMuted, fontFamily: fonts.body, fontSize: fs(13) },
  accent: { color: colors.accent },
  problem: { color: colors.danger, fontFamily: fonts.body, fontSize: fs(14), lineHeight: fs(19) },
  notice: { color: colors.text, fontFamily: fonts.bodySemiBold, fontSize: fs(14), lineHeight: fs(19) },
  busy: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 20 },
  section: { color: colors.textMuted, fontFamily: fonts.headingBold, fontSize: fs(12), letterSpacing: 1, marginTop: 10 },
  card: { backgroundColor: colors.card, borderRadius: radii.card, padding: 14, gap: 8 },
  cardTitle: { color: colors.text, fontFamily: fonts.bodySemiBold, fontSize: fs(16) },
  counts: { flexDirection: 'row', gap: 8 },
  count: { flex: 1, backgroundColor: colors.card, borderRadius: radii.card, paddingVertical: 10, alignItems: 'center' },
  countValue: { color: colors.text, fontFamily: fonts.headingBold, fontSize: fs(22) },
  change: { gap: 2 },
  row: { flexDirection: 'row', gap: 8 },
  side: { borderWidth: 1, borderColor: colors.border, borderRadius: radii.card, padding: 12, gap: 2, minHeight: MIN_TOUCH },
  sideOn: { borderColor: colors.accent },
  sideTitle: { color: colors.text, fontFamily: fonts.bodySemiBold, fontSize: fs(15) },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: radii.card, paddingHorizontal: 12, minHeight: 50, color: colors.text, fontFamily: 'Menlo', fontSize: fs(16), backgroundColor: colors.card },
  primary: { height: 54, borderRadius: radii.card, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center', marginTop: 8 },
  primaryText: { color: colors.onAccent, fontFamily: fonts.headingBold, fontSize: fs(17), letterSpacing: 1 },
  disabled: { opacity: 0.5 },
  secondary: { minHeight: MIN_TOUCH, borderRadius: radii.card, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  secondaryText: { color: colors.text, fontFamily: fonts.bodySemiBold, fontSize: fs(14) },
});
