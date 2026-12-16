// Pole odběratele (jméno, IČO, DIČ, adresa) s doplněním z ARES - společné
// pro Odběratele, fakturu a zakázku. Vše jde vždy vyplnit ručně.
//
// - našeptávač pod jménem: od 3 znaků, půl vteřiny po dopsání, nejvýš 10
//   řádků, jde zúžit obcí; hledá se jen po psaní, ne při otevření formuláře
// - „Doplnit z ARES“ u IČO: neplatné IČO se ohlásí bez dotazu na server
// - přepis už vyplněných polí se předem ukáže a potvrdí

import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';

import { KEYBOARD_ACCESSORY_ID } from './KeyboardDoneAccessory';
import { ARES_MIN_CHARS, aresByIco, aresChanges, AresError, aresSearch, type AresSearch, type AresSubject } from '@/lib/ares';
import type { InvoiceParty } from '@/lib/types';
import { colors, fonts, fs, MIN_TOUCH, radii } from '@/theme';

const DEBOUNCE_MS = 500;

interface Props {
  value: InvoiceParty;
  onChange: (patch: Partial<InvoiceParty>) => void;
  inputBackground?: string;
}

export default function ClientFields({ value, onChange, inputBackground = colors.background }: Props) {
  // Co se hledá (null = nehledat: formulář se právě otevřel nebo je vybráno).
  const [query, setQuery] = useState<string | null>(null);
  const [town, setTown] = useState('');
  const [result, setResult] = useState<AresSearch | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [loadingIco, setLoadingIco] = useState(false);
  // Aktuální hodnoty i po čekání na síť (uživatel mezitím mohl psát dál).
  const latest = useRef(value);
  useEffect(() => {
    latest.current = value;
  }, [value]);

  const active = query !== null && query.trim().length >= ARES_MIN_CHARS;

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setSearching(true);
      setSearchError(null);
      try {
        const found = await aresSearch(query, town, controller.signal);
        if (!controller.signal.aborted) setResult(found);
      } catch (err) {
        if (controller.signal.aborted) return;
        setResult(null);
        setSearchError(err instanceof AresError ? err.message : 'Hledání v ARES se nepovedlo.');
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [active, query, town]);

  const stopSearch = () => {
    setQuery(null);
    setResult(null);
    setSearchError(null);
    setSearching(false);
  };

  const typeName = (text: string) => {
    onChange({ name: text });
    setQuery(text);
    if (text.trim().length < ARES_MIN_CHARS) {
      setResult(null);
      setSearchError(null);
    }
  };

  // Rozepsané jméno z našeptávače se přepíše bez ptaní (proto se hledalo).
  const apply = (found: AresSubject, nameTyped: boolean) => {
    const current = latest.current;
    const { patch, overwritten } = aresChanges(nameTyped ? { ...current, name: '' } : current, found);
    const fill = () => {
      onChange(patch);
      stopSearch();
    };
    if (Object.keys(patch).length === 0) {
      Alert.alert('Údaje sedí', 'V ARES je totéž, co máš vyplněné.');
      return;
    }
    if (overwritten.length === 0) {
      fill();
      return;
    }
    Alert.alert('Přepsat vyplněné údaje?', overwritten.join('\n\n'), [
      { text: 'Nechat moje', style: 'cancel' },
      { text: 'Přepsat', onPress: fill },
    ]);
  };

  const fillByIco = async () => {
    setLoadingIco(true);
    try {
      apply(await aresByIco(latest.current.ico), false);
    } catch (err) {
      Alert.alert('Doplnit z ARES', err instanceof AresError ? err.message : 'Údaje se nepodařilo načíst.');
    } finally {
      setLoadingIco(false);
    }
  };

  const input = [styles.input, { backgroundColor: inputBackground }];

  return (
    <View style={styles.box}>
      <TextInput
        style={input}
        value={value.name}
        onChangeText={typeName}
        placeholder="Jméno / firma"
        placeholderTextColor={colors.textMuted}
        autoCorrect={false}
        inputAccessoryViewID={KEYBOARD_ACCESSORY_ID}
      />
      {active && (
        <View style={styles.results}>
          <View style={styles.resultsHead}>
            <TextInput
              style={styles.town}
              value={town}
              onChangeText={setTown}
              placeholder="Zúžit obcí (nepovinné)"
              placeholderTextColor={colors.textMuted}
              autoCorrect={false}
              inputAccessoryViewID={KEYBOARD_ACCESSORY_ID}
            />
            {searching && <ActivityIndicator color={colors.accent} />}
            <TouchableOpacity onPress={stopSearch} hitSlop={10} accessibilityLabel="Zavřít hledání">
              <Text style={styles.close}>✕</Text>
            </TouchableOpacity>
          </View>
          {result?.items.map((s) => (
            <TouchableOpacity key={s.ico} style={styles.result} onPress={() => apply(s, true)}>
              <Text style={styles.resultName}>{s.name}</Text>
              <Text style={styles.resultSub}>{[`IČO ${s.ico}`, s.address || s.town].filter(Boolean).join(' · ')}</Text>
            </TouchableOpacity>
          ))}
          {result && !searching && result.more && <Text style={styles.note}>{result.items.length > 0 ? 'Výsledků je víc. ' : 'Výsledků je moc. '}Upřesni hledání.</Text>}
          {result && !searching && !result.more && result.items.length === 0 && <Text style={styles.note}>V ARES nikdo takový není. Údaje vyplň ručně.</Text>}
          {searchError !== null && !searching && <Text style={styles.note}>{searchError}</Text>}
        </View>
      )}
      <View style={styles.icoRow}>
        <TextInput
          style={[input, styles.ico]}
          value={value.ico}
          onChangeText={(t) => onChange({ ico: t })}
          placeholder="IČO"
          placeholderTextColor={colors.textMuted}
          keyboardType="number-pad"
          inputAccessoryViewID={KEYBOARD_ACCESSORY_ID}
        />
        <TouchableOpacity style={[styles.ares, !value.ico.trim() && styles.off]} onPress={fillByIco} disabled={loadingIco || !value.ico.trim()}>
          {loadingIco ? <ActivityIndicator color={colors.accent} /> : <Text style={styles.aresText}>Doplnit z ARES</Text>}
        </TouchableOpacity>
      </View>
      <TextInput
        style={input}
        value={value.dic}
        onChangeText={(t) => onChange({ dic: t })}
        placeholder="DIČ (nepovinné)"
        placeholderTextColor={colors.textMuted}
        inputAccessoryViewID={KEYBOARD_ACCESSORY_ID}
      />
      <TextInput
        style={[input, styles.multiline]}
        value={value.address}
        onChangeText={(t) => onChange({ address: t })}
        placeholder="Adresa (ulice, PSČ obec)"
        placeholderTextColor={colors.textMuted}
        multiline
        inputAccessoryViewID={KEYBOARD_ACCESSORY_ID}
      />
      <Text style={styles.hint}>ARES je veřejný registr firem a podnikatelů (potřebuje internet). Lidé, kteří nepodnikají, v něm nejsou - vyplň je ručně.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: 8 },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.card,
    paddingHorizontal: 12,
    minHeight: 48,
    color: colors.text,
    fontFamily: fonts.body,
    fontSize: fs(16),
  },
  multiline: { minHeight: 72, paddingTop: 12, textAlignVertical: 'top' },
  icoRow: { flexDirection: 'row', gap: 8 },
  ico: { flex: 1 },
  ares: { minHeight: 48, minWidth: 130, paddingHorizontal: 12, borderRadius: radii.card, borderWidth: 1, borderColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  off: { opacity: 0.4 },
  aresText: { color: colors.accent, fontFamily: fonts.bodySemiBold, fontSize: fs(14) },
  results: { borderWidth: 1, borderColor: colors.border, borderRadius: radii.card, overflow: 'hidden' },
  resultsHead: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, minHeight: MIN_TOUCH },
  town: { flex: 1, minHeight: MIN_TOUCH, color: colors.text, fontFamily: fonts.body, fontSize: fs(14) },
  close: { color: colors.textMuted, fontSize: fs(18) },
  result: { paddingHorizontal: 12, paddingVertical: 8, minHeight: MIN_TOUCH, justifyContent: 'center', borderTopWidth: 1, borderTopColor: colors.border },
  resultName: { color: colors.text, fontFamily: fonts.bodySemiBold, fontSize: fs(15) },
  resultSub: { color: colors.textMuted, fontFamily: fonts.body, fontSize: fs(13), marginTop: 2 },
  note: { color: colors.textMuted, fontFamily: fonts.body, fontSize: fs(13), padding: 12, borderTopWidth: 1, borderTopColor: colors.border },
  hint: { color: colors.textMuted, fontFamily: fonts.body, fontSize: fs(12) },
});
