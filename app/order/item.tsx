// Rozklik položky zakázky (?id=&item=&worker=): ze kterých zápisů, jízd,
// tankování nebo výdajů se řádek skládá. Výpočet i texty jsou z jádra
// (packages/core/orderItems.ts). Zakázka pod touhle obrazovkou zůstává
// otevřená, takže „zpět“ se vrátí na stejné místo i se stejným filtrem.

import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Image, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';

import OrderEntrySheet, { type EntryTarget } from '@/components/OrderEntrySheet';
import SafeScreen from '@/components/SafeScreen';
import ScreenHeader from '@/components/ScreenHeader';
import ScreenModal, { ModalBarButton } from '@/components/ScreenModal';
import { sortDays } from '@/lib/dayOrder';
import { formatDayLabel, formatKc, formatKcExact } from '@/lib/format';
import { getPhotoBase64 } from '@/lib/machines';
import { getOrderItem, isCostItem, ITEM_FUEL, itemSummary, itemTotals, kmMismatch, rowAmount, rowQuantity, rowRate, tripKmText, type ItemRow, type ItemTrip, type OrderItem } from '@/lib/orderItems';
import { NO_LOCATION_LABEL } from '@/lib/orderWork';
import { colors, fonts, fs, MIN_TOUCH, radii } from '@/theme';

export default function OrderItemScreen() {
  const { id, item, worker } = useLocalSearchParams<{ id: string; item: string; worker?: string }>();
  const [data, setData] = useState<OrderItem | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const [target, setTarget] = useState<EntryTarget | null>(null); // úprava ručního záznamu

  const load = useCallback(() => {
    getOrderItem(Number(id), item, worker ? Number(worker) : null)
      .then((d) => (d ? setData(d) : router.back()))
      .catch((e) => Alert.alert('Rozpis se nenačetl', e instanceof Error ? e.message : String(e)));
  }, [id, item, worker]);
  useFocusEffect(load);

  if (!data) {
    return (
      <SafeScreen style={styles.container}>
        <ScreenHeader title="" />
        <ActivityIndicator color={colors.accent} style={styles.loading} />
      </SafeScreen>
    );
  }

  const person = item.startsWith('clovek');
  const totals = itemTotals(data);
  const openTrip = (t: ItemTrip) => router.push(`/day/${t.date}?trip=${t.id}`);
  // Ruční jízda, nákup a položka se otevřou k úpravě, ostatní v detailu dne.
  const editTarget = (r: ItemRow): EntryTarget | null =>
    r.trip?.manual ? { kind: 'trip', id: r.id } : r.kind === 'expense' || r.kind === 'purchase' ? { kind: 'purchase', id: r.id } : r.kind === 'item' ? { kind: 'item', id: r.id } : null;
  const open = (r: ItemRow) => editTarget(r) ? setTarget(editTarget(r)) : (r.trip ? openTrip(r.trip) : router.push(r.kind === 'record' ? `/day/${r.date}?record=${r.id}` : `/day/${r.date}`));
  const showPhoto = async (photoId: number) => {
    const p = await getPhotoBase64(photoId).catch(() => null);
    if (p) setPhoto(p);
    else Alert.alert('Účtenka', 'Fotka účtenky v telefonu není.');
  };

  const row = (r: ItemRow) => {
    const mismatch = kmMismatch(r);
    const title = r.trip ? `${r.trip.from} → ${r.trip.to}` : r.kind === 'record' && !person ? r.place : r.what;
    const numbers = [r.trip ? tripKmText(r.trip) : rowQuantity(r), rowRate(r)].filter(Boolean).join(' × ');
    return (
      <TouchableOpacity style={styles.row} onPress={() => open(r)} accessibilityHint={editTarget(r) ? 'Otevře úpravu' : 'Otevře detail dne'}>
        <View style={styles.head}>
          <Text style={styles.date}>
            {r.date ? formatDayLabel(r.date) : 'bez data'}
            {r.time ? <Text style={styles.sub}>  {r.time}</Text> : null}
          </Text>
          <Text style={styles.amount}>{rowAmount(r)} ›</Text>
        </View>
        {!!title && <Text style={styles.text}>{title}</Text>}
        {(person || r.kind === 'purchase') && !!r.place && <Text style={styles.sub}>{r.place}</Text>}
        {!!(numbers || (r.who && !person)) && <Text style={styles.sub}>{[person ? '' : r.who, numbers].filter(Boolean).join(' · ')}</Text>}
        {r.trip && <Text style={styles.sub}>{[r.what, r.why].join(' · ')}</Text>}
        {r.noLocation && <Text style={styles.tag}>{NO_LOCATION_LABEL}</Text>}
        {!!r.note && <Text style={styles.tag}>{r.note}</Text>}
        {r.trips.map((t) => (
          <TouchableOpacity key={t.id} style={styles.trip} onPress={() => openTrip(t)} accessibilityHint="Ukáže jízdu na mapě dne">
            <Text style={styles.link}>
              {t.from} → {t.to}
            </Text>
            <Text style={styles.sub}>
              {t.time} · {tripKmText(t)} ›
            </Text>
          </TouchableOpacity>
        ))}
        {r.unit === 'km' && !r.trip && <Text style={styles.tag}>{r.trips.length > 0 ? 'Km těchto jízd jsou zapsané v práci, účtují se tady.' : 'Km zapsané ručně, bez jízdy.'}</Text>}
        {mismatch && <Text style={styles.warn}>{mismatch}</Text>}
        {r.photoId !== null && (
          <TouchableOpacity style={styles.trip} onPress={() => showPhoto(r.photoId as number)}>
            <Text style={styles.link}>Ukázat účtenku</Text>
          </TouchableOpacity>
        )}
        {r.invoiced && <Text style={styles.sub}>vyfakturováno</Text>}
      </TouchableOpacity>
    );
  };

  return (
    <SafeScreen style={styles.container}>
      <ScreenHeader title={data.name.toUpperCase()} subtitle={[data.order.name, data.workerName && !person ? data.workerName : null].filter(Boolean).join(' · ')} />
      <FlatList
        data={sortDays(data.rows, 'desc')}
        keyExtractor={(r) => r.key}
        renderItem={({ item: r }) => row(r)}
        contentContainerStyle={styles.list}
        ListHeaderComponent={
          <View style={styles.summary}>
            <Text style={styles.total}>{itemSummary(data)}</Text>
            {data.calc.map((c) => (
              <Text key={c} style={styles.calc}>
                {c}
              </Text>
            ))}
            {data.hint && <Text style={styles.sub}>{data.hint}</Text>}
          </View>
        }
        ListEmptyComponent={<Text style={styles.empty}>{worker ? 'Vybraná osoba tu nic nemá.' : 'Žádné záznamy.'}</Text>}
        ListFooterComponent={
          data.rows.length > 0 ? (
            <View style={styles.foot}>
              <Text style={styles.calc}>{item === ITEM_FUEL ? 'Tankování stroje celkem' : ['Celkem', totals.quantity].filter(Boolean).join(' · ')}</Text>
              <Text style={styles.footKc}>{formatKcExact(totals.amountKc)}</Text>
              {isCostItem(item) && item === ITEM_FUEL && <Text style={[styles.sub, styles.full]}>Z toho na tuhle zakázku připadá {formatKc(-data.totalKc)}.</Text>}
            </View>
          ) : null
        }
      />
      <OrderEntrySheet orderId={data.order.id} target={target} onClose={() => setTarget(null)} onSaved={load} />
      <ScreenModal visible={photo !== null} onClose={() => setPhoto(null)} footer={<ModalBarButton label="Zavřít" onPress={() => setPhoto(null)} primary />}>
        {photo && <Image source={{ uri: `data:image/jpeg;base64,${photo}` }} style={StyleSheet.absoluteFill} resizeMode="contain" />}
      </ScreenModal>
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  loading: { marginTop: 40 },
  list: { paddingHorizontal: 16, paddingBottom: 24, gap: 8 },
  summary: { backgroundColor: colors.card, borderRadius: radii.card, padding: 14, gap: 4, marginBottom: 4 },
  total: { color: colors.accent, fontFamily: fonts.headingBold, fontSize: fs(20) },
  calc: { color: colors.text, fontFamily: fonts.body, fontSize: fs(14) },
  row: { backgroundColor: colors.card, borderRadius: radii.card, paddingVertical: 10, paddingHorizontal: 12, gap: 2 },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  date: { color: colors.text, fontFamily: fonts.bodySemiBold, fontSize: fs(14), flexShrink: 1 },
  amount: { color: colors.accent, fontFamily: fonts.headingBold, fontSize: fs(17) },
  text: { color: colors.text, fontFamily: fonts.body, fontSize: fs(15) },
  sub: { color: colors.textMuted, fontFamily: fonts.body, fontSize: fs(13) },
  tag: { color: colors.textMuted, fontFamily: fonts.body, fontSize: fs(12), fontStyle: 'italic' },
  trip: { minHeight: MIN_TOUCH, justifyContent: 'center', borderTopWidth: 1, borderTopColor: colors.border, marginTop: 4 },
  link: { color: colors.accent, fontFamily: fonts.bodySemiBold, fontSize: fs(14) },
  warn: { color: colors.danger, fontFamily: fonts.bodySemiBold, fontSize: fs(12) },
  empty: { color: colors.textMuted, fontFamily: fonts.body, fontSize: fs(14), textAlign: 'center', marginTop: 24 },
  foot: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', borderTopWidth: 2, borderTopColor: colors.accent, paddingVertical: 10, paddingHorizontal: 12 },
  footKc: { color: colors.text, fontFamily: fonts.headingBold, fontSize: fs(18) },
  full: { width: '100%' },
});
