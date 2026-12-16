// Upomínka k faktuře po splatnosti: upravitelný text ze šablony, volitelně
// PDF faktury a obrázek QR platby, pak systémové sdílení. Do historie
// faktury se zapíše jen dokončené sdílení (zavřený list = neodesláno).
//
// Některé appky (WhatsApp) při sdílení souborů text zahodí - s přílohou se
// proto text navíc zkopíruje do schránky.

import { useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Text, TextInput } from 'react-native';

import DochazkaNative from '@/modules/dochazka-native/src/DochazkaNative';
import { KEYBOARD_ACCESSORY_ID } from './KeyboardDoneAccessory';
import ScreenModal, { ModalBarButton } from './ScreenModal';
import ToggleRow from './ToggleRow';
import { currentInvoicePdf } from '@/lib/invoicePdf';
import { addInvoiceReminder } from '@/lib/invoices';
import { qrPng } from '@/lib/qrPng';
import { cacheFile, shareFiles } from '@/lib/shareFile';
import { invoiceSpayd } from '@/lib/spayd';
import type { Invoice } from '@/lib/types';
import { colors, fonts, fs, radii } from '@/theme';

interface Props {
  invoice: Invoice;
  initialText: string | null; // null = zavřeno
  onClose: () => void;
  onSent: () => void;
}

// `key` podle textu -> každé otevření začíná znovu ze šablony.
export default function InvoiceReminderModal(props: Props) {
  return <Content key={props.initialText ?? ''} {...props} />;
}

function Content({ invoice, initialText, onClose, onSent }: Props) {
  const [text, setText] = useState(initialText ?? '');
  const [withPdf, setWithPdf] = useState(false);
  const [withQr, setWithQr] = useState(false);
  const [busy, setBusy] = useState(false);
  const spayd = invoiceSpayd(invoice);
  const attached = withPdf || (withQr && spayd !== null);

  const send = async () => {
    if (!text.trim()) {
      Alert.alert('Upomínka', 'Text zprávy je prázdný.');
      return;
    }
    setBusy(true);
    try {
      const files = [];
      if (withPdf) files.push(await currentInvoicePdf(invoice.id as number));
      if (withQr && spayd) files.push(cacheFile(qrPng(spayd), `QR_platba_${invoice.number}.png`));
      if (files.length > 0) DochazkaNative.copyText(text.trim());
      if (await shareFiles(files, text.trim())) {
        await addInvoiceReminder(invoice.id as number, text.trim(), withPdf, withQr && spayd !== null);
        onSent();
      }
    } catch (err) {
      Alert.alert('Sdílení se nepovedlo', err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScreenModal
      visible={initialText !== null}
      onClose={onClose}
      title={`UPOMÍNKA K FAKTUŘE ${invoice.number}`}
      footer={
        <>
          <ModalBarButton label="Zavřít" onPress={onClose} disabled={busy} />
          <ModalBarButton label="SDÍLET" onPress={send} primary disabled={busy} />
        </>
      }
    >
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
        <TextInput style={styles.input} value={text} onChangeText={setText} multiline scrollEnabled={false} inputAccessoryViewID={KEYBOARD_ACCESSORY_ID} accessibilityLabel="Text upomínky" />
        <ToggleRow label="Přiložit PDF faktury" value={withPdf} onValueChange={setWithPdf} disabled={busy} />
        <ToggleRow
          label="Přiložit QR platbu"
          description={spayd ? 'Obrázek s QR kódem' : 'Faktura nemá číslo účtu nebo je hotově'}
          value={withQr && spayd !== null}
          onValueChange={setWithQr}
          disabled={busy || spayd === null}
        />
        {attached && <Text style={styles.hint}>Text se zkopíruje i do schránky - některé aplikace (např. WhatsApp) u příloh text nepřevezmou, tak ho tam jen vlož.</Text>}
        <Text style={styles.hint}>Výchozí text změníš v Nastavení › Moje údaje.</Text>
        {busy && <ActivityIndicator color={colors.accent} />}
      </ScrollView>
    </ScreenModal>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 32 },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.card,
    backgroundColor: colors.card,
    color: colors.text,
    fontFamily: fonts.body,
    fontSize: fs(16),
    lineHeight: fs(23),
    minHeight: 200,
    padding: 12,
    marginBottom: 12,
    textAlignVertical: 'top',
  },
  hint: { color: colors.textMuted, fontFamily: fonts.body, fontSize: fs(13), lineHeight: fs(18), marginBottom: 8 },
});
