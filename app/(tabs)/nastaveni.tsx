// ČÁST 3 - Nastavení je teď rozcestník (vizuální směr "A · Stavba"),
// obsah jednotlivých sekcí žije ve vlastních podobrazovkách pod
// app/settings/*.tsx (šipka zpět, stejný styl).

import { ScrollView, StyleSheet, Text } from 'react-native';
import { router } from 'expo-router';

import SafeScreen from '@/components/SafeScreen';
import SettingsRow from '@/components/SettingsRow';
import { colors, fonts, fs } from '@/theme';

export default function SettingsHubScreen() {
  return (
    <SafeScreen style={styles.container} tab>
      <Text style={styles.screenTitle}>NASTAVENÍ</Text>

      <ScrollView contentContainerStyle={styles.list}>
        <SettingsRow
          icon="wrench.and.screwdriver"
          title="Stroje a kategorie"
          description="Seznam, sazby h/den/km, příplatky, barvy"
          onPress={() => router.push('/settings/categories')}
        />
        <SettingsRow
          icon="person.2"
          title="Pracovníci"
          description="Kolegové a řidiči, výchozí sazba, fakturovat / jen evidence"
          onPress={() => router.push('/settings/pracovnici')}
        />
        <SettingsRow
          icon="clock"
          title="Zápisy"
          description="Délka dne, zaokrouhlení, výchozí položky, připomenutí"
          onPress={() => router.push('/settings/zapisy')}
        />
        <SettingsRow
          icon="location"
          title="Poloha a trasy"
          description="Záznam na pozadí, trasy jízd, uložená místa"
          onPress={() => router.push('/settings/poloha')}
        />
        <SettingsRow
          icon="lock.shield"
          title="Záloha"
          description="Automatická šifrovaná záloha, obnova"
          onPress={() => router.push('/settings/zaloha')}
        />
        <SettingsRow
          icon="laptopcomputer"
          title="Přenos do počítače"
          description="Poslat do počítače, načíst zpátky, kdo vystavuje faktury"
          onPress={() => router.push('/settings/prenos')}
        />
        <SettingsRow
          icon="clock.arrow.circlepath"
          title="Záznam změn"
          description="Co se kdy upravilo a jaká byla předchozí hodnota"
          onPress={() => router.push('/settings/zmeny')}
        />
        <SettingsRow
          icon="checkmark.seal"
          title="Stav záznamu"
          description="Oprávnění, podpis appky, poslední událost"
          onPress={() => router.push('/settings/stav')}
        />
        <SettingsRow
          icon="doc.text"
          title="Výkaz pro šéfa"
          description="PDF a Excel za období, odeslání"
          onPress={() => router.push('/settings/vykaz')}
        />
        <SettingsRow
          icon="person"
          title="Moje údaje"
          description="Jméno, IČO, adresa, účet, splatnost - výkaz a faktura"
          onPress={() => router.push('/settings/odberatele')}
        />
        <SettingsRow
          icon="building.2"
          title="Odběratelé"
          description="Jméno/firma, adresa, IČO, DIČ - pro zakázky a faktury"
          onPress={() => router.push('/invoice/clients')}
        />
        <SettingsRow
          icon="banknote"
          title="Příležitostné příjmy"
          description="Zapnout nebo vypnout, zámek, roční hranice"
          onPress={() => router.push('/settings/prijmy')}
        />
        <SettingsRow
          icon="gearshape"
          title="Aplikace"
          description="Písmo, ladicí deník, reset"
          onPress={() => router.push('/settings/aplikace')}
        />
      </ScrollView>
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background, paddingHorizontal: 16 },
  screenTitle: {
    color: colors.text,
    fontFamily: fonts.headingBold,
    fontSize: fs(20),
    letterSpacing: 1,
    marginTop: 8,
    marginBottom: 16,
  },
  list: { marginTop: 4, paddingBottom: 24 },
});
