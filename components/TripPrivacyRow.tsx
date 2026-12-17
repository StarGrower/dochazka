// Služební / soukromá jízda: klepnutí = ruční volba, která má přednost před
// automatikou (packages/core/tripKind.ts); zpátky na automatiku odkazem.

import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';

import SegmentedControl from './SegmentedControl';
import { privacyNow } from '@/lib/tripKind';
import type { TripPrivacy } from '@/lib/types';
import { colors, fonts, fs } from '@/theme';

interface TripPrivacyRowProps {
  value: TripPrivacy;
  autoPrivate: boolean;
  orderId: number | null; // vybraná zakázka dělá z jízdy služební
  onChange: (next: TripPrivacy) => void;
}

export default function TripPrivacyRow({ value, autoPrivate, orderId, onChange }: TripPrivacyRowProps) {
  const auto = privacyNow('auto', autoPrivate, orderId) ? 'soukromá' : 'služební';
  return (
    <View>
      <SegmentedControl
        label="Druh jízdy"
        options={[
          { label: 'Služební', value: 'business' },
          { label: 'Soukromá', value: 'private' },
        ]}
        value={privacyNow(value, autoPrivate, orderId) ? 'private' : 'business'}
        onChange={onChange}
      />
      {value === 'auto' ? (
        <Text style={styles.hint}>
          {auto === 'soukromá' ? 'Automaticky: jízda nepatří k žádné práci ani zakázce. Do pracovních km se nepočítá.' : 'Automaticky: jízda patří k práci nebo zakázce.'}
        </Text>
      ) : (
        <TouchableOpacity onPress={() => onChange('auto')} hitSlop={8}>
          <Text style={styles.link}>Zvoleno ručně · vrátit na automatiku ({auto})</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  hint: { color: colors.textMuted, fontFamily: fonts.body, fontSize: fs(12), marginBottom: 8 },
  link: { color: colors.accent, fontFamily: fonts.bodySemiBold, fontSize: fs(12), marginBottom: 8 },
});
