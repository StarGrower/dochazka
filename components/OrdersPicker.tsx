// Výběr zakázek do výkazu: filtr odběratele a stavu, zaškrtávání, Vybrat vše.
// Vybrané zůstávají i po změně filtru (proto je u nich počet).

import { useState } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';

import { ORDER_STATUS_LABEL } from './OrderBadge';
import { filterOrders, orderFilterChoices, toggleAll, type OrderFilter } from '@/lib/ordersReport';
import type { Order } from '@/lib/types';
import { colors, fonts, fs, MIN_TOUCH, radii } from '@/theme';

interface Props {
  orders: Order[];
  selected: number[];
  onChange: (next: number[]) => void;
}

export default function OrdersPicker({ orders, selected, onChange }: Props) {
  const [filter, setFilter] = useState<OrderFilter>({ clientId: null, status: null });
  if (orders.length === 0) return <Text style={styles.hint}>Zatím nemáš žádnou zakázku.</Text>;

  const { clients, statuses } = orderFilterChoices(orders);
  const visible = filterOrders(orders, filter);
  const allOn = visible.length > 0 && visible.every((o) => selected.includes(o.id));
  const toggle = (id: number) => onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  const chip = (key: string, label: string, on: boolean, onPress: () => void) => (
    <TouchableOpacity key={key} style={[styles.chip, on && styles.chipOn]} onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: on }}>
      <Text style={[styles.chipText, on && styles.chipTextOn]}>{label}</Text>
    </TouchableOpacity>
  );

  return (
    <View style={styles.wrap}>
      {clients.length > 1 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          {chip('vsichni', 'Všichni odběratelé', filter.clientId === null, () => setFilter({ ...filter, clientId: null }))}
          {clients.map((c) => chip(String(c.id), c.name, filter.clientId === c.id, () => setFilter({ ...filter, clientId: c.id })))}
        </ScrollView>
      )}
      {statuses.length > 1 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          {chip('vse', 'Všechny stavy', filter.status === null, () => setFilter({ ...filter, status: null }))}
          {statuses.map((s) => chip(s, ORDER_STATUS_LABEL[s], filter.status === s, () => setFilter({ ...filter, status: s })))}
        </ScrollView>
      )}
      <View style={styles.head}>
        <Text style={styles.count}>Vybráno {selected.length}</Text>
        {visible.length > 0 && (
          <TouchableOpacity style={styles.all} onPress={() => onChange(toggleAll(selected, visible, !allOn))}>
            <Text style={styles.allText}>{allOn ? 'Zrušit výběr' : 'Vybrat vše'}</Text>
          </TouchableOpacity>
        )}
      </View>
      {visible.length === 0 && <Text style={styles.hint}>V tomhle výběru nic není.</Text>}
      {visible.map((o) => {
        const on = selected.includes(o.id);
        return (
          <TouchableOpacity key={o.id} style={styles.item} onPress={() => toggle(o.id)} accessibilityRole="checkbox" accessibilityState={{ checked: on }}>
            <View style={[styles.box, on && styles.boxOn]}>{on && <Text style={styles.tick}>✓</Text>}</View>
            <View style={styles.text}>
              <Text style={styles.name}>{o.name}</Text>
              <Text style={styles.sub}>{[o.clientName, ORDER_STATUS_LABEL[o.status]].filter(Boolean).join(' · ')}</Text>
            </View>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 8 },
  chips: { gap: 8 },
  chip: { minHeight: MIN_TOUCH, paddingHorizontal: 14, borderRadius: radii.card, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, justifyContent: 'center' },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { color: colors.text, fontFamily: fonts.bodySemiBold, fontSize: fs(14) },
  chipTextOn: { color: colors.onAccent },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  count: { color: colors.textMuted, fontFamily: fonts.bodySemiBold, fontSize: fs(13) },
  all: { minHeight: MIN_TOUCH, justifyContent: 'center', paddingLeft: 12 },
  allText: { color: colors.accent, fontFamily: fonts.bodySemiBold, fontSize: fs(14) },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, paddingHorizontal: 14, paddingVertical: 8, borderRadius: radii.card, backgroundColor: colors.card },
  box: { width: 24, height: 24, borderRadius: 4, borderWidth: 2, borderColor: colors.textMuted, alignItems: 'center', justifyContent: 'center' },
  boxOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  tick: { color: colors.onAccent, fontFamily: fonts.bodySemiBold, fontSize: fs(14) },
  text: { flex: 1 },
  name: { color: colors.text, fontFamily: fonts.bodySemiBold, fontSize: fs(15) },
  sub: { color: colors.textMuted, fontFamily: fonts.body, fontSize: fs(12), marginTop: 2 },
  hint: { color: colors.textMuted, fontFamily: fonts.body, fontSize: fs(13) },
});
