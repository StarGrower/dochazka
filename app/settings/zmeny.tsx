// Záznam změn: co kdo kdy upravil a jaká byla předchozí hodnota. Jen ke
// čtení; zapisují ho triggery v databázi (packages/core/changeLogSchema.ts).

import { useCallback, useState } from 'react';
import { ActivityIndicator, FlatList, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';

import SafeScreen from '@/components/SafeScreen';
import ScreenHeader from '@/components/ScreenHeader';
import { listChanges, type ChangeEntry } from '@/lib/changeLog';
import { formatDayLong } from '@/lib/format';
import { colors, fonts, fs, MIN_TOUCH, radii } from '@/theme';

const PAGE = 100;
const ACTION = { insert: 'přidáno', update: 'změněno', delete: 'smazáno' };

function when(iso: string): string {
  const d = new Date(iso);
  return `${d.getDate()}. ${d.getMonth() + 1}. ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export default function ZmenyScreen() {
  const [items, setItems] = useState<ChangeEntry[] | null>(null);
  const [more, setMore] = useState(false);

  const load = useCallback(async (offset: number) => {
    const next = await listChanges({ limit: PAGE, offset });
    setItems((old) => [...(offset > 0 ? (old ?? []) : []), ...next]);
    setMore(next.length === PAGE);
  }, []);

  // useCallback je NUTNÝ - bez něj se `load` spustí po každém překreslení (oprava 2).
  useFocusEffect(
    useCallback(() => {
      load(0);
    }, [load])
  );

  const value = (c: ChangeEntry, l: ChangeEntry['lines'][number]) =>
    c.action === 'update' ? `${l.before ?? 'prázdné'} → ${l.after ?? 'prázdné'}` : ((c.action === 'delete' ? l.before : l.after) ?? '');

  return (
    <SafeScreen style={styles.container}>
      <ScreenHeader title="ZÁZNAM ZMĚN" />
      {items === null ? (
        <ActivityIndicator color={colors.accent} style={styles.loading} />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(c) => String(c.id)}
          contentContainerStyle={styles.list}
          onEndReached={() => more && load(items.length)}
          ListHeaderComponent={<Text style={styles.muted}>Záznam nejde měnit ani mazat a přenáší se mezi telefonem a počítačem.</Text>}
          ListEmptyComponent={<Text style={styles.text}>Zatím žádná změna.</Text>}
          renderItem={({ item: c }) => (
            <View style={styles.card}>
              <Text style={styles.title}>{[c.kind, c.title].filter(Boolean).join(' · ')} - {ACTION[c.action]}</Text>
              <Text style={styles.muted}>{when(c.at)} · {c.who}</Text>
              {c.day && (
                <TouchableOpacity style={styles.day} onPress={() => router.push(`/day/${c.day}`)}>
                  <Text style={styles.link}>{formatDayLong(c.day)} ›</Text>
                </TouchableOpacity>
              )}
              {c.lines.map((l, i) => (
                <Text key={`${l.label}${i}`} style={styles.text}>
                  {l.label ? `${l.label}: ` : ''}
                  {value(c, l)}
                </Text>
              ))}
            </View>
          )}
        />
      )}
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  loading: { marginTop: 40 },
  list: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 40, gap: 8 },
  card: { backgroundColor: colors.card, borderRadius: radii.card, padding: 14, gap: 4 },
  title: { color: colors.text, fontFamily: fonts.bodySemiBold, fontSize: fs(15) },
  text: { color: colors.text, fontFamily: fonts.body, fontSize: fs(14), lineHeight: fs(19) },
  muted: { color: colors.textMuted, fontFamily: fonts.body, fontSize: fs(13), lineHeight: fs(18) },
  day: { minHeight: MIN_TOUCH, justifyContent: 'center' },
  link: { color: colors.accent, fontFamily: fonts.bodySemiBold, fontSize: fs(14) },
});
