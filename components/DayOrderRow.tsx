// Přepínač „Řazení: Od nejstaršího / Od nejnovějšího“ - náhled PDF, výkaz
// pro šéfa a export zakázky (lib/dayOrder.ts).

import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';

import { DAY_ORDER_LABEL } from '@/lib/dayOrder';
import type { DayOrder } from '@/lib/types';
import { colors, fonts, fs, MIN_TOUCH, radii } from '@/theme';

interface Props {
  value: DayOrder;
  onChange: (next: DayOrder) => void;
  disabled?: boolean;
}

export default function DayOrderRow({ value, onChange, disabled = false }: Props) {
  return (
    <View style={styles.row}>
      <Text style={styles.label}>Řazení</Text>
      {(['asc', 'desc'] as const).map((o) => {
        const on = value === o;
        return (
          <TouchableOpacity
            key={o}
            style={[styles.choice, on && styles.choiceOn]}
            onPress={() => !on && onChange(o)}
            disabled={disabled}
            accessibilityRole="radio"
            accessibilityState={{ checked: on, disabled }}
          >
            <Text style={[styles.text, on && styles.textOn]}>{DAY_ORDER_LABEL[o]}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 4 },
  label: { color: colors.text, fontFamily: fonts.bodySemiBold, fontSize: fs(15), marginRight: 6 },
  choice: { flex: 1, minHeight: MIN_TOUCH, paddingHorizontal: 6, borderRadius: radii.card, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  choiceOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  text: { color: colors.text, fontFamily: fonts.bodySemiBold, fontSize: fs(13), textAlign: 'center' },
  textOn: { color: colors.onAccent },
});
