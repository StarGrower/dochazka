// Nastavení -> Aplikace (ČÁST 3).
//
// NETRIVIÁLNÍ ROZHODNUTÍ - "formát času 24h" se ukládá, ale vizuální
// efekt zatím nemá (časy pobytů jsou vždy 24h; 12h formát v české
// appce nedává smysl - doplní se, kdyby byl důvod).
// "Velikost písma" (oprava 2, E) SKUTEČNĚ škáluje písmo na všech
// obrazovkách (theme.ts -> fs); po přepnutí se appka znovu načte.
// "První den týdne" SKUTEČNĚ ovládá kalendářní mřížku (MonthGrid).
// "Hmatová odezva" byla v opravě 2 úplně odstraněna (zadání E).

import { File, Paths } from 'expo-file-system';
import { useCallback, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { reloadAppAsync } from 'expo';
import Constants from 'expo-constants';
import Storage from 'expo-sqlite/kv-store';
import { router, useFocusEffect } from 'expo-router';

import BottomSheetModal from '@/components/BottomSheetModal';
import { KEYBOARD_ACCESSORY_ID } from '@/components/KeyboardDoneAccessory';
import SafeScreen from '@/components/SafeScreen';
import ScreenHeader from '@/components/ScreenHeader';
import SegmentedControl from '@/components/SegmentedControl';
import ToggleRow from '@/components/ToggleRow';
import { backupNow, isBackupConfigured } from '@/lib/backup';
import { getSettings, updateSettings, wipeAllData } from '@/lib/db';
import type { AppSettings, FontScale } from '@/lib/types';
import { runExclusive } from '@/lib/visits';
import DochazkaNative from '../../modules/dochazka-native/src/DochazkaNative';
import { colors, fonts, radii, MIN_TOUCH, fs, FONT_SCALE_STORAGE_KEY } from '@/theme';

export default function AplikaceSettingsScreen() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [wiping, setWiping] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [backupState, setBackupState] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setSettings(await getSettings());
  }, []);

  // useCallback je NUTNÝ - bez něj se `load` spustí po každém
  // překreslení a přepíše rozepsané hodnoty v polích (oprava 2).
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const patch = async (partial: Partial<AppSettings>) => {
    setSettings((s) => (s ? { ...s, ...partial } : s));
    await updateSettings(partial);
  };

  // Styly vznikají při startu (viz theme.ts) - nová velikost písma se
  // projeví až po znovunačtení appky.
  const handleFontScale = async (value: FontScale) => {
    if (!settings || value === settings.fontScale) return;
    await patch({ fontScale: value });
    try {
      Storage.setItemSync(FONT_SCALE_STORAGE_KEY, value);
    } catch {
      // bez kv-store zůstane písmo normální - nic dalšího se nerozbije
    }
    await reloadAppAsync('velikost písma').catch(() => {
      Alert.alert('Velikost písma', 'Změna se projeví po zavření a znovuotevření appky.');
    });
  };

  const canWipe = confirmText.trim().toUpperCase() === 'SMAZAT' && !busy;

  const openWipe = () => {
    setConfirmText('');
    setBackupState('');
    setWiping(true);
  };

  const handleBackup = async () => {
    if (!isBackupConfigured()) {
      setWiping(false);
      router.push('/settings/zaloha');
      return;
    }
    setBusy(true);
    setBackupState('Zálohuji…');
    try {
      await backupNow('před smazáním všech dat');
      setBackupState('Záloha je hotová.');
    } catch (err) {
      setBackupState(`Záloha se nepovedla: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleWipe = async () => {
    if (!canWipe) return;
    setBusy(true);
    try {
      // Ve frontě s přepočtem pobytů - ať událost polohy nezapisuje doprostřed.
      await runExclusive(() => wipeAllData());
    } catch (err) {
      setBusy(false);
      Alert.alert('Smazání se nepovedlo', `Data zůstala, jak byla.\n${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    try {
      for (const id of await DochazkaNative.pendingNotificationIds()) DochazkaNative.cancelNotification(id);
      Storage.setItemSync(FONT_SCALE_STORAGE_KEY, 'normal');
      // dřív sdílené výkazy, faktury a přenosy v dočasné složce
      for (const item of Paths.cache.list()) if (item instanceof File && /\.(pdf|xlsx|dprenos|zip|txt)$/i.test(item.name)) item.delete();
    } catch {
      // upozornění ani písmo nejsou důvod tvrdit, že se mazání nepovedlo
    }
    // Znovunačtení: hlídání polohy a obrazovky začnou z prázdné databáze.
    await reloadAppAsync('smazání všech dat').catch(() => {
      setBusy(false);
      setWiping(false);
      router.replace('/');
    });
  };

  if (!settings) return null;

  return (
    <SafeScreen style={styles.container}>
      <ScreenHeader title="APLIKACE" />

      <ScrollView contentContainerStyle={styles.content}>
        <ToggleRow label="Formát času 24 h" value={settings.timeFormat24h} onValueChange={(v) => patch({ timeFormat24h: v })} />

        <ToggleRow
          label="První den týdne pondělí"
          description="Vypnuté = týden začíná nedělí"
          value={settings.weekStartsMonday}
          onValueChange={(v) => patch({ weekStartsMonday: v })}
        />

        <SegmentedControl
          label="Velikost písma"
          value={settings.fontScale}
          onChange={handleFontScale}
          options={[
            { label: 'Normální', value: 'normal' },
            { label: 'Větší', value: 'large' },
          ]}
        />

        <Text style={styles.sectionHeader}>POLOHA - LADĚNÍ</Text>
        <ToggleRow
          label="Ladicí deník"
          description="Zapisuje události záznamu polohy pro testování v terénu"
          value={settings.debugLogEnabled}
          onValueChange={(v) => patch({ debugLogEnabled: v })}
        />
        <TouchableOpacity style={styles.row} onPress={() => router.push('/settings/debug-log')}>
          <Text style={styles.label}>Zobrazit ladicí deník</Text>
          <Text style={styles.value}>›</Text>
        </TouchableOpacity>

        <Text style={styles.sectionHeader}>DATA</Text>
        <TouchableOpacity style={styles.row} onPress={() => router.push('/settings/zaloha')}>
          <Text style={styles.label}>Záloha a obnova dat</Text>
          <Text style={styles.value}>›</Text>
        </TouchableOpacity>

        <TouchableOpacity style={styles.dangerButton} onPress={openWipe}>
          <Text style={styles.dangerButtonText}>SMAZAT VŠECHNA DATA</Text>
        </TouchableOpacity>

        <Text style={styles.sectionHeader}>O APLIKACI</Text>
        <View style={styles.row}>
          <Text style={styles.label}>Verze</Text>
          <Text style={styles.value}>{Constants.expoConfig?.version ?? '-'}</Text>
        </View>
      </ScrollView>

      <BottomSheetModal
        visible={wiping}
        onClose={() => !busy && setWiping(false)}
        footer={
          <View style={styles.footerRow}>
            <TouchableOpacity style={styles.footerCancel} onPress={() => setWiping(false)} disabled={busy}>
              <Text style={styles.value}>Zrušit</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.footerCta, !canWipe && styles.disabled]} onPress={handleWipe} disabled={!canWipe}>
              <Text style={styles.footerCtaText}>SMAZAT VŠE</Text>
            </TouchableOpacity>
          </View>
        }
      >
        <Text style={styles.modalTitle}>SMAZAT VŠECHNA DATA</Text>
        <Text style={styles.modalText}>
          Nevratně zmizí všechny dny, pobyty, trasy, stroje, tankování, zakázky, odběratelé, faktury i nastavení. Zůstanou jen zašifrované
          zálohy ve složce, kterou máš vybranou, a heslo pro přenos. Data v počítači se nezmění.
        </Text>
        <TouchableOpacity style={styles.backupButton} onPress={handleBackup} disabled={busy}>
          <Text style={styles.label}>Nejdřív zálohovat</Text>
        </TouchableOpacity>
        {!!backupState && <Text style={styles.modalText}>{backupState}</Text>}
        <Text style={styles.modalText}>Pro potvrzení napiš slovo SMAZAT.</Text>
        <TextInput
          style={styles.input}
          value={confirmText}
          onChangeText={setConfirmText}
          placeholder="SMAZAT"
          placeholderTextColor={colors.textMuted}
          autoCapitalize="characters"
          autoCorrect={false}
          inputAccessoryViewID={KEYBOARD_ACCESSORY_ID}
        />
      </BottomSheetModal>
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 32 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.card,
    borderRadius: radii.card,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 8,
  },
  label: { color: colors.text, fontFamily: fonts.bodySemiBold, fontSize: fs(15) },
  value: { color: colors.textMuted, fontFamily: fonts.body, fontSize: fs(14) },
  sectionHeader: {
    color: colors.textMuted,
    fontFamily: fonts.headingBold,
    fontSize: fs(12),
    letterSpacing: 1,
    marginTop: 12,
    marginBottom: 8,
  },
  dangerButton: {
    height: MIN_TOUCH,
    borderRadius: radii.card,
    borderWidth: 1,
    borderColor: colors.danger,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  modalTitle: { color: colors.text, fontFamily: fonts.headingBold, fontSize: fs(16), letterSpacing: 1, marginBottom: 10 },
  modalText: { color: colors.textMuted, fontFamily: fonts.body, fontSize: fs(14), lineHeight: fs(20), marginBottom: 10 },
  backupButton: { minHeight: MIN_TOUCH, borderRadius: radii.card, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center', marginBottom: 12 },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: radii.card, paddingHorizontal: 12, minHeight: 50, color: colors.text, fontFamily: fonts.bodySemiBold, fontSize: fs(16), backgroundColor: colors.background, marginBottom: 8 },
  footerRow: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  footerCancel: { height: 52, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center' },
  footerCta: { flex: 1, height: 52, borderRadius: radii.card, backgroundColor: colors.danger, alignItems: 'center', justifyContent: 'center' },
  footerCtaText: { color: colors.onAccent, fontFamily: fonts.headingBold, fontSize: fs(17), letterSpacing: 1 },
  disabled: { opacity: 0.4 },
  dangerButtonText: { color: colors.danger, fontFamily: fonts.headingBold, fontSize: fs(14), letterSpacing: 1 },
});
