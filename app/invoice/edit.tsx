// Faktura (koncept / vystavená / zrušená) - podle předlohy predloha-faktura.html:
// odběratel, co se fakturuje, číslo faktury = VS, datum vystavení,
// splatnost (dny + 7/14/30), forma úhrady, příloha "výpis prací po dnech",
// náhled PDF, sdílení, uložení konceptu a vystavení.
//
// Sdílení konceptu nic nemění (PDF s nápisem KONCEPT). Teprve "Vystavit
// fakturu" fakturu zamkne, přidělí číslo z řady a odečte práci
// z Nevyfakturováno; při nižších hodinách se zeptá, co se zbytkem.
//
// „Opravit fakturu“ u vystavené: stejný formulář (kromě čísla), uložení =
// nová verze; starší verze jsou dole v Historii a jdou otevřít a sdílet.
//
// Parametry: ?id= (uložená faktura), ?orderId= (nová ze zakázky - když už
// koncept ze zakázky existuje, otevře se ten), bez parametrů = bez zakázky.

import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';

import ClientFields from '@/components/ClientFields';
import DatePickerSheet from '@/components/DatePickerSheet';
import InvoiceReminderModal from '@/components/InvoiceReminderModal';
import InvoiceItemsEditor, { itemToRow, rowToItem, type ItemRow } from '@/components/InvoiceItemsEditor';
import PdfPreview from '@/components/PdfPreview';
import SafeScreen from '@/components/SafeScreen';
import { KEYBOARD_ACCESSORY_ID } from '@/components/KeyboardDoneAccessory';
import ScreenHeader from '@/components/ScreenHeader';
import ToggleRow from '@/components/ToggleRow';
import { addDaysIso, czDate, daysBetweenIso, formatDecimal, hoursMismatch, invoiceTotal, missingExtras, purchasesSplit, switchPurchases, issueDateQuestion, issueDates, isValidInvoiceNumber, itemTotal, parseCzDate, parseDecimal } from '@/lib/invoiceCalc';
import { todayIso, toIsoDate } from '@/lib/format';
import { versionLabel } from '@/lib/invoiceFiles';
import { invoiceFontsCss } from '@/lib/invoiceFonts';
import { renderInvoicePdf, storeMissingPdfs, versionPdfFile } from '@/lib/invoicePdf';
import { daysOverdue, overdueLabel } from '@/lib/invoiceFilter';
import { reminderText } from '@/lib/invoiceReminderText';
import { syncInvoiceReminders } from '@/lib/invoiceReminders';
import { hasWorkLog, invoiceHtml, kcInvoice } from '@/lib/invoiceReport';
import {
  cancelInvoice,
  clientParty,
  correctInvoice,
  correctionRemainder,
  deleteDraft,
  ensureFirstVersion,
  findDraftForOrder,
  getInvoice,
  getVersionInvoice,
  invoiceNumberTaken,
  issueInvoice,
  listInvoiceReminders,
  listInvoiceVersions,
  newInvoice,
  openDraft,
  prepareIssue,
  saveInvoice,
  setInvoicePaid,
  startCorrection,
  suggestInvoiceNumber,
} from '@/lib/invoices';
import { listClients, saveClient } from '@/lib/orders';
import { getSettings, updateSettings } from '@/lib/db';
import { getIssuer } from '@/lib/issuer';
import { ensureNotificationPermission } from '@/lib/reminders';
import { sharePdf } from '@/lib/shareFile';
import type { Client, DayOrder, Invoice, InvoiceParty, InvoicePayment, InvoiceRemainder, InvoiceReminder, InvoiceVersion, RemainderMode } from '@/lib/types';
import { colors, fonts, fs, MIN_TOUCH, radii } from '@/theme';

const DUE_CHOICES = [7, 14, 30];
const STATUS_LABEL = { draft: 'KONCEPT', issued: 'VYSTAVENO', paid: 'ZAPLACENO', cancelled: 'ZRUŠENÁ' } as const;

export default function InvoiceEditScreen() {
  const params = useLocalSearchParams<{ id?: string; orderId?: string }>();
  const [inv, setInv] = useState<Invoice | null>(null);
  const [clients, setClients] = useState<Client[]>([]);
  const [issueText, setIssueText] = useState('');
  const [daysText, setDaysText] = useState('');
  const [takenNumbers, setTakenNumbers] = useState<Record<string, boolean>>({});
  const [previewHtml, setPreviewHtml] = useState<string | null>(null);
  const [previewDoc, setPreviewDoc] = useState<Invoice | null>(null);
  // Poznámky ke dnům ve výpisu prací - volba v náhledu, při každém otevření
  // vypnuto (faktura jde ven, nic se nepřidá samo).
  const [withNotes, setWithNotes] = useState(false);
  // Řazení dnů výpisu prací - poslední volba se pamatuje (zvlášť od výkazů).
  const [dayOrder, setDayOrder] = useState<DayOrder>('asc');
  const [previewBusy, setPreviewBusy] = useState(false);
  const [duePickerOpen, setDuePickerOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState<ItemRow[]>([]);
  const [newClient, setNewClient] = useState<InvoiceParty | null>(null);
  // Oprava vystavené faktury: původní stav (pro „Zahodit změny“), null = neopravuje se.
  const [original, setOriginal] = useState<Invoice | null>(null);
  const [versions, setVersions] = useState<InvoiceVersion[]>([]);
  const [reminders, setReminders] = useState<InvoiceReminder[]>([]);
  const [reminderDraft, setReminderDraft] = useState<string | null>(null);
  const [previewVersion, setPreviewVersion] = useState<InvoiceVersion | null>(null);

  // Faktury vystavuje jen jedno zařízení (Nastavení -> Přenos do počítače).
  const [canIssue, setCanIssue] = useState(true);

  const showInvoice = (next: Invoice) => {
    setInv(next);
    setRows(next.items.map(itemToRow));
    setIssueText(czDate(next.issueDate));
    setDaysText(String(next.dueDays));
  };

  // Načte se jednou při otevření (ne při každém návratu na obrazovku -
  // přepsalo by to rozepsané úpravy).
  useEffect(() => {
    (async () => {
      setCanIssue((await getIssuer()).role === 'me');
      setClients(await listClients());
      let loaded: Invoice | null = null;
      if (params.id) loaded = await getInvoice(Number(params.id));
      else if (params.orderId) {
        const draftId = await findDraftForOrder(Number(params.orderId));
        loaded = draftId !== null ? await getInvoice(draftId) : await newInvoice(Number(params.orderId));
      } else loaded = await newInvoice(null);
      if (!loaded) {
        Alert.alert('Faktura nenalezena');
        router.back();
        return;
      }
      if (loaded.id !== null) loaded = await openDraft(loaded);
      await ensureFirstVersion(loaded);
      if (loaded.id !== null) {
        setVersions(await listInvoiceVersions(loaded.id));
        setReminders(await listInvoiceReminders(loaded.id));
      }
      showInvoice(loaded);
    })();
  }, [params.id, params.orderId]);

  // Seznam odběratelů znovu po návratu ze "Spravovat odběratele"; údaje
  // vybraného odběratele se v rozepsané faktuře dorovnají podle seznamu.
  const correcting = original !== null;
  useFocusEffect(
    useCallback(() => {
      listClients().then((list) => {
        setClients(list);
        setInv((v) => {
          const c = v && (v.status === 'draft' || correcting) ? list.find((x) => x.id === v.clientId) : undefined;
          return v && c ? { ...v, client: clientParty(c) } : v;
        });
      });
    }, [correcting])
  );

  // Duplicita ručně zadaného čísla - hlídá se průběžně (výsledek podle čísla).
  const checkNumber = inv && inv.status === 'draft' && inv.numberManual && isValidInvoiceNumber(inv.number) ? inv.number : null;
  const invId = inv?.id ?? null;
  useEffect(() => {
    if (checkNumber === null) return;
    let live = true;
    invoiceNumberTaken(checkNumber, invId).then((t) => live && setTakenNumbers((m) => ({ ...m, [checkNumber]: t })));
    return () => {
      live = false;
    };
  }, [checkNumber, invId]);

  const changeRows = (next: ItemRow[]) => {
    setRows(next);
    setInv((v) => (v ? { ...v, items: next.map(rowToItem) } : v));
  };

  const update = useCallback((patch: Partial<Invoice>) => setInv((v) => (v ? { ...v, ...patch } : v)), []);

  if (!inv) {
    return (
      <SafeScreen style={styles.container}>
        <ActivityIndicator color={colors.accent} style={styles.loading} />
      </SafeScreen>
    );
  }

  const draft = inv.status === 'draft';
  const overdue = daysOverdue(inv, todayIso());
  const editable = draft || correcting;
  const fromOrder = inv.orderId !== null;
  const total = invoiceTotal(inv.items);
  const numberOk = isValidInvoiceNumber(inv.number);
  const numberTaken = draft && inv.numberManual && numberOk && takenNumbers[inv.number] === true;
  const issueOk = parseCzDate(issueText) !== null;
  const dueDate = addDaysIso(inv.issueDate, inv.dueDays);
  const noAccount = inv.payment === 'transfer' && !inv.supplier.iban;
  const mismatch = fromOrder ? hoursMismatch(inv.items, inv.workLog, inv.carries, inv.workExtras) : null;
  // Nákupy a položky zakázky: rozepsání a co na faktuře chybí.
  const purchases = draft && fromOrder ? (inv.workExtras?.purchases ?? []) : [];
  const split = purchasesSplit(inv.items, purchases);
  const missing = draft && fromOrder ? missingExtras(inv.items, inv.workExtras) : [];
  const current = (): Invoice => ({ ...inv, dueDate, totalKc: total });

  // Nový odběratel z faktury se uloží do seznamu odběratelů.
  const withClient = async (): Promise<Invoice> => {
    if (!newClient || !newClient.name.trim()) return current();
    const party = { name: newClient.name.trim(), address: newClient.address.trim(), ico: newClient.ico.trim(), dic: newClient.dic.trim() };
    const clientId = await saveClient({ ...party, note: '' });
    setClients(await listClients());
    setNewClient(null);
    const next = { ...current(), clientId, client: party };
    setInv(next);
    return next;
  };

  const setIssue = (text: string) => {
    setIssueText(text);
    const iso = parseCzDate(text);
    if (iso) update({ issueDate: iso });
  };
  // Splatnost: zdrojem je počet dní (datum vystavení + dny), takže změna
  // data vystavení posune splatnost a dny zůstanou. Přímo zvolené datum
  // splatnosti se přepočte na dny od data vystavení.
  const setDays = (text: string) => {
    const t = text.replace(/\D/g, '').slice(0, 3);
    setDaysText(t);
    if (t !== '') update({ dueDays: Number(t) });
  };
  const setDueDate = (iso: string) => {
    const days = daysBetweenIso(inv.issueDate, iso);
    if (days < 0) {
      Alert.alert('Datum splatnosti', 'Splatnost nesmí být před datem vystavení.');
      return;
    }
    setDuePickerOpen(false);
    setDays(String(days));
  };

  const validate = (forIssue: boolean): boolean => {
    if (!numberOk) {
      Alert.alert('Číslo faktury', 'Číslo faktury (variabilní symbol) smí mít jen číslice, nejvýš 10.');
      return false;
    }
    if (numberTaken) {
      Alert.alert('Číslo faktury', `Faktura č. ${inv.number} už byla vystavená (i zrušená čísla se znovu nepoužívají) - zvol jiné.`);
      return false;
    }
    if (rows.some((r) => parseDecimal(r.quantity) === null || parseDecimal(r.unitPrice) === null)) {
      Alert.alert('Položky', 'Množství a cena musí být číslo (desetinná čárka), např. 6,5.');
      return false;
    }
    if (!issueOk) {
      Alert.alert('Datum vystavení', 'Zadej datum ve tvaru d. m. rrrr, např. 28. 10. 2026.');
      return false;
    }
    if (!(inv.dueDays >= 0) || dueDate < inv.issueDate) {
      Alert.alert('Datum splatnosti', 'Splatnost nesmí být před datem vystavení.');
      return false;
    }
    if (forIssue && !(newClient?.name ?? inv.client?.name ?? '').trim()) {
      Alert.alert('Odběratel', 'Vyber odběratele faktury.');
      return false;
    }
    if (forIssue && inv.items.filter((i) => i.name.trim()).length === 0) {
      Alert.alert('Položky', 'Faktura nemá žádnou položku.');
      return false;
    }
    return true;
  };

  const saveDraft = async () => {
    if (!validate(false)) return;
    setBusy(true);
    try {
      const id = await saveInvoice(await withClient());
      update({ id });
      Alert.alert('Koncept uložen', 'Koncept faktury je uložený. Číslo se přidělí až při vystavení.');
    } finally {
      setBusy(false);
    }
  };

  const html = async (doc: Invoice, notes: boolean, order: DayOrder) =>
    invoiceHtml(doc, { mode: 'preview', fontsCss: await invoiceFontsCss(), withNotes: notes, dayOrder: order });

  const draftDoc = () => {
    const party = newClient && newClient.name.trim() ? newClient : inv.client;
    return editable ? { ...current(), client: party } : inv;
  };
  const latest = versions.length > 0 ? versions[versions.length - 1] : null;

  // Sdílení vždy přes náhled: teprve „Sdílet“ v náhledu otevře systémové sdílení.
  const showPreview = async (doc: Invoice, version: InvoiceVersion | null) => {
    setBusy(true);
    try {
      setWithNotes(false);
      setPreviewDoc(doc);
      setPreviewVersion(version);
      const order = (await getSettings()).invoiceDayOrder;
      setDayOrder(order);
      setPreviewHtml(await html(doc, false, order));
    } finally {
      setBusy(false);
    }
  };
  const openPreview = () => showPreview(draftDoc(), editable ? null : latest);
  const openVersion = async (v: InvoiceVersion) => {
    const doc = await getVersionInvoice(v.id);
    if (doc) await showPreview(doc, v);
  };

  // Volby v náhledu mění PDF hned. Příloha se u konceptu přepne i ve
  // faktuře (i u opravy), u vystavené platí jen pro tohle sdílení.
  const changePreview = async (change: { notes?: boolean; workLog?: boolean; order?: DayOrder }) => {
    if (!previewDoc) return;
    const notes = change.notes ?? withNotes;
    const order = change.order ?? dayOrder;
    const doc = change.workLog === undefined ? previewDoc : { ...previewDoc, withWorkLog: change.workLog };
    setWithNotes(notes);
    setPreviewDoc(doc);
    if (change.workLog !== undefined && editable) update({ withWorkLog: change.workLog });
    setDayOrder(order);
    setPreviewBusy(true);
    try {
      if (change.order) await updateSettings({ invoiceDayOrder: change.order });
      setPreviewHtml(await html(doc, notes, order));
    } finally {
      setPreviewBusy(false);
    }
  };

  const closePreview = () => {
    setPreviewHtml(null);
    setPreviewDoc(null);
    setPreviewVersion(null);
  };

  // PDF z náhledu (koncept s nápisem KONCEPT). Verze beze změny voleb se
  // sdílí z uloženého PDF, jinak se vytvoří PDF jen pro tohle sdílení.
  const sharePreviewed = async (doc: Invoice, notes: boolean, version: InvoiceVersion | null) => {
    setBusy(true);
    try {
      const saved = version && !notes ? await getVersionInvoice(version.id) : null;
      const file = version && saved && saved.withWorkLog === doc.withWorkLog ? await versionPdfFile(version.id) : await renderInvoicePdf(doc, notes);
      await sharePdf(file, `Faktura č. ${doc.number}`);
    } catch (err) {
      Alert.alert('Sdílení se nepovedlo', err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  // Datum vystavení není dnešek -> aktualizovat / nechat (např. oprava kvůli
  // zákazníkovi bez posunu splatnosti) / zpět.
  const askIssueDate = (next: (dates: ReturnType<typeof issueDates>) => void) => {
    const question = issueDateQuestion(inv.issueDate, todayIso());
    const keep = issueDates(inv.issueDate, inv.dueDays);
    if (!question) {
      next(keep);
      return;
    }
    Alert.alert('Datum vystavení', question, [
      {
        text: 'Aktualizovat na dnešek',
        onPress: () => {
          const dates = issueDates(todayIso(), inv.dueDays);
          update(dates);
          setIssueText(czDate(dates.issueDate));
          next(dates);
        },
      },
      { text: 'Ponechat původní data', onPress: () => next(keep) },
      { text: 'Zpět', style: 'cancel' },
    ]);
  };

  // Vystavení: datum? -> (zbytek hodin?) -> potvrzení -> vystavit -> nabídnout sdílení.
  const issue = () => {
    if (!validate(true)) return;
    closePreview();
    askIssueDate((dates) => {
      issueWith(dates).catch((err) => Alert.alert('Faktura se nevystavila', err instanceof Error ? err.message : String(err)));
    });
  };

  const issueWith = async (dates: ReturnType<typeof issueDates>) => {
    const party = newClient && newClient.name.trim() ? newClient : inv.client;
    const { invoice: ready, remainder } = await prepareIssue({ ...current(), ...dates, client: party });
    const amount = kcInvoice(invoiceTotal(ready.items));

    const go = async (mode: RemainderMode | null) => {
      setBusy(true);
      try {
        const base = await withClient();
        const issued = await issueInvoice({ ...base, ...dates, items: ready.items }, mode);
        await afterSave(issued, `Faktura č. ${issued.number} je vystavená`);
      } catch (err) {
        Alert.alert('Faktura se nevystavila', err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    };

    askRemainder(remainder, ready, (mode) => {
      const extra = [
        fromOrder ? 'Práce, jízdy, nákupy a položky ze zakázky se odečtou z „Nevyfakturováno“.' : '',
        missing.length > 0 ? `Na faktuře chybí: ${missing.map((m) => m.name).join(', ')}. Přesto se to označí jako vyfakturované.` : '',
        mode === 'carry' && remainder ? `Zbytek ${formatDecimal(remainder.hours)} h zůstane k fakturaci později.` : '',
        mode === 'writeoff' && remainder ? `Zbytek ${formatDecimal(remainder.hours)} h se odepíše (sleva).` : '',
        noAccount ? 'Chybí číslo účtu - faktura bude bez QR Platby.' : '',
      ].filter(Boolean);
      Alert.alert(`Vystavit fakturu č. ${ready.number} na ${amount}?`, ['Potom půjde změnit jen přes „Opravit fakturu“ (uloží se nová verze).', ...extra].join('\n\n'), [
        { text: 'Zrušit', style: 'cancel' },
        { text: 'Vystavit', onPress: () => go(mode) },
      ]);
    });
  };

  // Fakturuje se míň hodin, než je odpracováno -> co se zbytkem.
  const askRemainder = (remainder: Omit<InvoiceRemainder, 'mode'> | null, doc: Invoice, next: (mode: RemainderMode | null) => void) => {
    if (!remainder) {
      next(null);
      return;
    }
    const itemHours = hoursMismatch(doc.items, doc.workLog, doc.carries, doc.workExtras)?.itemHours ?? 0;
    Alert.alert(`Odpracováno ${formatDecimal(remainder.hours + itemHours)} h, fakturuješ ${formatDecimal(itemHours)} h.`, `Co se zbytkem ${formatDecimal(remainder.hours)} h?`, [
      { text: 'Nechat k fakturaci později', onPress: () => next('carry') },
      { text: 'Odepsat (sleva)', onPress: () => next('writeoff') },
      { text: 'Zpět', style: 'cancel' },
    ]);
  };

  // Po vystavení / uložení opravy: zamknout, uložit PDF verze, nabídnout sdílení.
  const afterSave = async (saved: Invoice, title: string) => {
    setOriginal(null);
    showInvoice(saved);
    const list = await listInvoiceVersions(saved.id as number);
    setVersions(list);
    storeMissingPdfs();
    // Poprvé se zeptá na povolení upozornění (hlídání splatnosti).
    if ((await getSettings()).invoiceOverdueReminders) await ensureNotificationPermission();
    syncInvoiceReminders();
    Alert.alert(title, 'Poslat PDF odběrateli?', [
      { text: 'Později', style: 'cancel' },
      { text: 'Náhled a sdílet', onPress: () => showPreview(saved, list[list.length - 1] ?? null) },
    ]);
  };

  // --- oprava vystavené faktury ---

  const beginCorrection = async () => {
    const next = await startCorrection(inv);
    setOriginal(inv);
    showInvoice(next);
  };

  const correct = () => {
    if (inv.status !== 'paid') {
      beginCorrection();
      return;
    }
    Alert.alert('Faktura je označená jako zaplacená. Opravdu upravit?', undefined, [
      { text: 'Ne', style: 'cancel' },
      { text: 'Upravit', onPress: beginCorrection },
    ]);
  };

  const discardCorrection = () =>
    Alert.alert('Zahodit změny?', 'Faktura zůstane, jak byla.', [
      { text: 'Pokračovat v opravě', style: 'cancel' },
      {
        text: 'Zahodit',
        style: 'destructive',
        onPress: () => {
          if (original) showInvoice(original);
          setNewClient(null);
          setOriginal(null);
        },
      },
    ]);

  // Uložení opravy: datum? -> (zbytek hodin, když se změnily?) -> nová verze.
  const saveCorrection = () => {
    if (!validate(true)) return;
    closePreview();
    askIssueDate(async (dates) => {
      const doc = { ...current(), ...dates };
      const { remainder, ask } = await correctionRemainder(doc);
      askRemainder(ask ? remainder : null, doc, async (mode) => {
        setBusy(true);
        try {
          const saved = await correctInvoice({ ...(await withClient()), ...dates }, mode);
          await afterSave(saved, `Oprava faktury č. ${saved.number} je uložená`);
        } catch (err) {
          Alert.alert('Oprava se neuložila', err instanceof Error ? err.message : String(err));
        } finally {
          setBusy(false);
        }
      });
    });
  };

  const resetNumber = async () => update({ numberManual: false, number: await suggestInvoiceNumber(inv.issueDate) });

  const remove = () => {
    if (draft) {
      Alert.alert('Smazat koncept?', undefined, [
        { text: 'Ne', style: 'cancel' },
        {
          text: 'Smazat',
          style: 'destructive',
          onPress: async () => {
            await deleteDraft(inv);
            router.back();
          },
        },
      ]);
      return;
    }
    Alert.alert(
      `Zrušit fakturu č. ${inv.number}?`,
      ['Faktura zůstane v seznamu jako zrušená, její číslo se už nepoužije.', fromOrder ? 'Práce ze zakázky bude zase nevyfakturovaná.' : ''].filter(Boolean).join('\n\n'),
      [
        { text: 'Ne', style: 'cancel' },
        {
          text: 'Zrušit fakturu',
          style: 'destructive',
          onPress: async () => {
            await cancelInvoice(inv);
            syncInvoiceReminders();
            const fresh = inv.id !== null ? await getInvoice(inv.id) : null;
            if (fresh) setInv(fresh);
          },
        },
      ]
    );
  };

  const openReminder = async () => setReminderDraft(reminderText((await getSettings()).invoiceReminderTemplate, inv));
  const reminderSent = async () => {
    setReminderDraft(null);
    setReminders(await listInvoiceReminders(inv.id as number));
  };

  const togglePaid = async () => {
    await setInvoicePaid(inv, inv.status !== 'paid');
    syncInvoiceReminders();
    const fresh = inv.id !== null ? await getInvoice(inv.id) : null;
    if (fresh) setInv(fresh);
  };

  const pickClient = (c: Client) => {
    setNewClient(null);
    update({ clientId: c.id, client: clientParty(c) });
  };

  return (
    <SafeScreen style={styles.container}>
      <ScreenHeader
        title="FAKTURA"
        subtitle={fromOrder ? `Ze zakázky ${inv.orderName ?? ''}` : 'Bez zakázky'}
        right={<Text style={[styles.status, inv.status === 'paid' && styles.statusPaid, inv.status === 'cancelled' && styles.statusCancelled]}>{correcting ? 'OPRAVA' : STATUS_LABEL[inv.status]}</Text>}
      />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {inv.status === 'cancelled' && <Text style={styles.cancelled}>Faktura je zrušená - její číslo se už nepoužije. PDF jde sdílet s nápisem ZRUŠENO.</Text>}
        {overdue > 0 && !correcting && <Text style={styles.cancelled}>{overdueLabel(overdue)}</Text>}
        {correcting && <Text style={styles.hint}>Oprava vystavené faktury - uložením vznikne nová verze, původní zůstane v historii. Tvoje údaje a číslo účtu se berou z Nastavení.</Text>}
        {!canIssue && draft && <Text style={styles.hint}>Faktury teď vystavuje počítač. Ulož koncept a pošli ho tam, nebo to změň v Nastavení › Přenos do počítače.</Text>}
        {inv.remainder && (
          <Text style={styles.hint}>
            Zbytek {formatDecimal(inv.remainder.hours)} h: {inv.remainder.mode === 'carry' ? 'ponechán k fakturaci později' : 'odepsán (sleva)'}.
          </Text>
        )}

        <Text style={styles.section}>ODBĚRATEL</Text>
        <View style={styles.group}>
          {editable ? (
            <View style={styles.chips}>
              {clients.map((c) => {
                const on = inv.clientId === c.id;
                return (
                  <TouchableOpacity key={c.id} style={[styles.chip, on && styles.chipOn]} onPress={() => pickClient(c)}>
                    <Text style={[styles.chipText, on && styles.chipTextOn]}>{c.name}</Text>
                  </TouchableOpacity>
                );
              })}
              <TouchableOpacity
                style={[styles.chip, newClient !== null && styles.chipOn]}
                onPress={() => setNewClient((c) => c ?? { name: '', address: '', ico: '', dic: '' })}
              >
                <Text style={[styles.chipText, newClient !== null && styles.chipTextOn]}>+ Nový odběratel</Text>
              </TouchableOpacity>
            </View>
          ) : null}
          {editable && newClient && (
            <View style={styles.newClient}>
              <ClientFields value={newClient} onChange={(patch) => setNewClient((c) => (c ? { ...c, ...patch } : c))} />
              <Text style={styles.hintInline}>Uloží se do seznamu odběratelů s fakturou.</Text>
            </View>
          )}
          {inv.client && !newClient && (
            <Text style={styles.party}>
              {[inv.client.name, inv.client.address, inv.client.ico ? `IČO ${inv.client.ico}` : '', inv.client.dic ? `DIČ ${inv.client.dic}` : ''].filter(Boolean).join(' · ')}
            </Text>
          )}
        </View>
        {editable && (
          <TouchableOpacity onPress={() => router.push('/invoice/clients')} hitSlop={6}>
            <Text style={styles.link}>Spravovat odběratele ›</Text>
          </TouchableOpacity>
        )}

        <Text style={styles.section}>CO SE FAKTURUJE</Text>
        <View style={styles.group}>
          {editable && <InvoiceItemsEditor rows={rows} onChange={changeRows} />}
          {!editable && inv.items.map((i, idx) => (
            <View key={idx} style={[styles.itemRow, idx > 0 && styles.itemBorder]}>
              <View style={styles.itemText}>
                <Text style={styles.itemName}>{i.name || '—'}</Text>
                <Text style={styles.itemSub}>
                  {formatDecimal(i.quantity)} {i.unit} × {kcInvoice(i.unitPriceKc)}
                  {i.description ? ` · ${i.description}` : ''}
                </Text>
              </View>
              <Text style={styles.itemTotal}>{kcInvoice(itemTotal(i))}</Text>
            </View>
          ))}
          {purchases.length > 0 && split !== null && (
            <ToggleRow
              label="Rozepsat nákupy"
              description={split ? 'Každý nákup je samostatná položka' : 'Nákupy jsou jedna položka „Materiál a nákupy“'}
              value={split}
              onValueChange={(on) => {
                const next = switchPurchases(inv.items, purchases, on);
                if (next) changeRows(next.map(itemToRow));
                updateSettings({ invoicePurchasesSplit: on });
              }}
            />
          )}
          {purchases.length > 0 && split === null && missing.length === 0 && <Text style={styles.itemSub}>Nákupy máš v položkách upravené, přepnout na rozepsané už nejde.</Text>}
          {missing.length > 0 && (
            <TouchableOpacity onPress={() => changeRows([...rows, ...missing.map(itemToRow)])}>
              <Text style={styles.warn}>
                V zakázce je navíc: {missing.map((m) => `${m.name} (${kcInvoice(itemTotal(m))})`).join(', ')}. Vystavením se to označí jako vyfakturované. Ťukni a doplní se do položek.
              </Text>
            </TouchableOpacity>
          )}
          {mismatch && (
            <Text style={styles.warn}>
              Ve zakázce je odpracováno {formatDecimal(mismatch.workHours)} h, na faktuře {formatDecimal(mismatch.itemHours)} h. Výpis prací ukazuje skutečné hodiny.
            </Text>
          )}
          <View style={styles.totalRow}>
            <Text style={styles.totalLabel}>Celkem</Text>
            <Text style={styles.totalValue}>{kcInvoice(total)}</Text>
          </View>
        </View>

        <Text style={styles.section}>ÚDAJE FAKTURY</Text>
        <View style={styles.group}>
          <View style={styles.field}>
            <Text style={styles.fieldLabel}>Číslo faktury / VS</Text>
            <TextInput
              style={styles.fieldInput}
              value={inv.number}
              onChangeText={(t) => update({ number: t.trim(), numberManual: true })}
              keyboardType="number-pad"
              maxLength={10}
              editable={draft}
              inputAccessoryViewID={KEYBOARD_ACCESSORY_ID}
            />
          </View>
          {!numberOk && <Text style={styles.error}>Jen číslice, nejvýš 10.</Text>}
          {draft && !inv.numberManual && <Text style={styles.hint}>Přidělí se při vystavení - další volné číslo z řady.</Text>}
          {draft && inv.numberManual && (
            <TouchableOpacity onPress={resetNumber} hitSlop={6}>
              <Text style={[styles.hint, styles.linkText]}>Vlastní číslo · vrátit automatické z řady ›</Text>
            </TouchableOpacity>
          )}
          {numberOk && numberTaken && <Text style={styles.error}>Faktura s tímto číslem už existuje.</Text>}
          <View style={[styles.field, styles.fieldBorder]}>
            <Text style={styles.fieldLabel}>Datum vystavení</Text>
            <TextInput
              style={styles.fieldInput}
              value={issueText}
              onChangeText={setIssue}
              placeholder="d. m. rrrr"
              placeholderTextColor={colors.textMuted}
              keyboardType="numbers-and-punctuation"
              editable={editable}
              inputAccessoryViewID={KEYBOARD_ACCESSORY_ID}
            />
          </View>
          {!issueOk && <Text style={styles.error}>Datum ve tvaru d. m. rrrr.</Text>}
        </View>

        <Text style={styles.section}>SPLATNOST</Text>
        <View style={styles.group}>
          <View style={styles.field}>
            <Text style={styles.fieldLabel}>Počet dní</Text>
            <TextInput
              style={[styles.fieldInput, styles.daysInput]}
              value={daysText}
              onChangeText={setDays}
              onBlur={() => daysText === '' && setDays(String(inv.dueDays))}
              keyboardType="number-pad"
              editable={editable}
              inputAccessoryViewID={KEYBOARD_ACCESSORY_ID}
            />
          </View>
          {editable && (
            <View style={[styles.chips, styles.fieldBorder]}>
              {DUE_CHOICES.map((d) => {
                const on = inv.dueDays === d;
                return (
                  <TouchableOpacity key={d} style={[styles.chip, on && styles.chipOn]} onPress={() => setDays(String(d))}>
                    <Text style={[styles.chipText, on && styles.chipTextOn]}>{d} dní</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          )}
          <TouchableOpacity
            style={[styles.field, styles.fieldBorder]}
            onPress={() => setDuePickerOpen(true)}
            disabled={!editable}
            accessibilityLabel="Datum splatnosti"
          >
            <Text style={styles.fieldLabel}>Datum splatnosti</Text>
            <Text style={styles.dueValue}>
              {czDate(dueDate)}
              {editable ? ' ›' : ''}
            </Text>
          </TouchableOpacity>
          <Text style={styles.hint}>Počet dní a datum se přepočítávají navzájem; při změně data vystavení zůstane počet dní.</Text>
        </View>

        <Text style={styles.section}>FORMA ÚHRADY</Text>
        <View style={styles.group}>
          <View style={styles.chips}>
            {(['transfer', 'cash'] as InvoicePayment[]).map((p) => {
              const on = inv.payment === p;
              return (
                <TouchableOpacity key={p} style={[styles.chip, on && styles.chipOn]} disabled={!editable} onPress={() => update({ payment: p })}>
                  <Text style={[styles.chipText, on && styles.chipTextOn]}>{p === 'transfer' ? 'Převodem' : 'Hotově'}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
          {noAccount ? (
            <TouchableOpacity onPress={() => router.push('/settings/odberatele')} disabled={!editable}>
              <Text style={styles.warn}>Doplň číslo účtu v Nastavení › Moje údaje - bez něj faktura nebude mít QR Platbu.</Text>
            </TouchableOpacity>
          ) : (
            <Text style={styles.hint}>{inv.payment === 'transfer' ? 'Na faktuře bude číslo účtu a QR Platba.' : 'Bez čísla účtu a QR kódu.'}</Text>
          )}
        </View>

        {fromOrder && (
          <>
            <Text style={styles.section}>PŘÍLOHA</Text>
            <ToggleRow
              label="Přiložit výpis prací"
              description={hasWorkLog(inv) ? 'Přidá další stranu s rozpisem po dnech' : 'Zakázka nemá nevyfakturovanou práci'}
              value={inv.withWorkLog && hasWorkLog(inv)}
              disabled={!editable || !hasWorkLog(inv)}
              onValueChange={(v) => update({ withWorkLog: v })}
            />
          </>
        )}

        {versions.length > 0 && !correcting && (
          <>
            <Text style={styles.section}>HISTORIE</Text>
            <View style={styles.group}>
              {[...versions].reverse().map((v, idx) => (
                <TouchableOpacity key={v.id} style={[styles.field, idx > 0 && styles.fieldBorder]} onPress={() => openVersion(v)} disabled={busy}>
                  <View style={styles.itemText}>
                    <Text style={styles.itemName}>{versionLabel(v)}</Text>
                    <Text style={styles.itemSub}>
                      {kcInvoice(v.totalKc)}
                      {versions.length > 1 ? (idx === 0 ? ' · platná' : ' · nahrazená') : ''}
                    </Text>
                  </View>
                  <Text style={styles.linkText}>PDF ›</Text>
                </TouchableOpacity>
              ))}
            </View>
          </>
        )}

        {reminders.length > 0 && !correcting && (
          <>
            <Text style={styles.section}>UPOMÍNKY</Text>
            <View style={styles.group}>
              {reminders.map((r, idx) => (
                <TouchableOpacity key={r.id} style={[styles.field, idx > 0 && styles.fieldBorder]} onPress={() => Alert.alert(`Upomínka ${czDate(toIsoDate(new Date(r.sentAt)))}`, r.text)}>
                  <View style={styles.itemText}>
                    <Text style={styles.itemName}>Upomínka odeslána {czDate(toIsoDate(new Date(r.sentAt)))}</Text>
                    {(r.withPdf || r.withQr) && <Text style={styles.itemSub}>S přílohou: {[r.withPdf && 'PDF faktury', r.withQr && 'QR platba'].filter(Boolean).join(', ')}</Text>}
                  </View>
                  <Text style={styles.linkText}>Text ›</Text>
                </TouchableOpacity>
              ))}
            </View>
          </>
        )}

        <View style={styles.buttons}>
          {overdue > 0 && !correcting && (
            <TouchableOpacity style={styles.secondary} onPress={openReminder} disabled={busy}>
              <Text style={styles.secondaryText}>POSLAT UPOMÍNKU</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity style={styles.secondary} onPress={openPreview} disabled={busy}>
            <Text style={styles.secondaryText}>NÁHLED PDF</Text>
          </TouchableOpacity>
          {draft && (
            <>
              <TouchableOpacity style={styles.secondary} onPress={openPreview} disabled={busy}>
                <Text style={styles.secondaryText}>SDÍLET KONCEPT (PDF)</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.secondary} onPress={saveDraft} disabled={busy}>
                <Text style={styles.secondaryText}>ULOŽIT KONCEPT</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.primary, !canIssue && styles.off]} onPress={issue} disabled={busy || !canIssue}>
                {busy ? <ActivityIndicator color={colors.onAccent} /> : <Text style={styles.primaryText}>VYSTAVIT FAKTURU</Text>}
              </TouchableOpacity>
            </>
          )}
          {correcting && (
            <>
              <TouchableOpacity style={styles.primary} onPress={saveCorrection} disabled={busy}>
                {busy ? <ActivityIndicator color={colors.onAccent} /> : <Text style={styles.primaryText}>ULOŽIT OPRAVU</Text>}
              </TouchableOpacity>
              <TouchableOpacity style={styles.danger} onPress={discardCorrection} disabled={busy}>
                <Text style={styles.dangerText}>Zahodit změny</Text>
              </TouchableOpacity>
            </>
          )}
          {!editable && (
            <TouchableOpacity style={styles.primary} onPress={openPreview} disabled={busy}>
              {busy ? <ActivityIndicator color={colors.onAccent} /> : <Text style={styles.primaryText}>SDÍLET (PDF)</Text>}
            </TouchableOpacity>
          )}
          {!correcting && canIssue && (inv.status === 'issued' || inv.status === 'paid') && (
            <TouchableOpacity style={styles.secondary} onPress={correct} disabled={busy}>
              <Text style={styles.secondaryText}>OPRAVIT FAKTURU</Text>
            </TouchableOpacity>
          )}
          {!correcting && (inv.status === 'issued' || inv.status === 'paid') && (
            <TouchableOpacity style={styles.secondary} onPress={togglePaid} disabled={busy}>
              <Text style={styles.secondaryText}>{inv.status === 'paid' ? 'OZNAČIT NEZAPLACENO' : 'OZNAČIT ZAPLACENO'}</Text>
            </TouchableOpacity>
          )}
          {!correcting && inv.id !== null && inv.status !== 'cancelled' && (
            <TouchableOpacity style={styles.danger} onPress={remove} disabled={busy}>
              <Text style={styles.dangerText}>{draft ? 'Smazat koncept' : 'Zrušit fakturu'}</Text>
            </TouchableOpacity>
          )}
        </View>
      </ScrollView>

      <DatePickerSheet
        visible={duePickerOpen}
        title="DATUM SPLATNOSTI"
        valueIso={dueDate}
        minIso={inv.issueDate}
        onSelect={setDueDate}
        onClose={() => setDuePickerOpen(false)}
      />

      <InvoiceReminderModal invoice={inv} initialText={reminderDraft} onClose={() => setReminderDraft(null)} onSent={reminderSent} />

      <PdfPreview
        html={previewHtml}
        title={
          previewDoc?.status === 'draft'
            ? 'KONCEPT FAKTURY'
            : `${correcting ? 'OPRAVA' : 'FAKTURA'} ${previewDoc?.number ?? ''}${previewVersion && versions.length > 1 ? ` · VERZE ${previewVersion.version}` : ''}`
        }
        busy={previewBusy}
        dayOrder={previewDoc && previewDoc.withWorkLog && hasWorkLog(previewDoc) ? { value: dayOrder, onChange: (v) => changePreview({ order: v }) } : undefined}
        options={
          previewDoc && hasWorkLog(previewDoc)
            ? [
                { label: 'Přiložit výpis prací', value: previewDoc.withWorkLog, onChange: (v) => changePreview({ workLog: v }) },
                ...(previewDoc.withWorkLog && (previewDoc.workNotes?.length ?? 0) > 0
                  ? [{ label: 'Zahrnout poznámky ke dnům', value: withNotes, onChange: (v: boolean) => changePreview({ notes: v }) }]
                  : []),
              ]
            : []
        }
        actions={
          !previewDoc
            ? []
            : previewDoc.status === 'draft'
              ? [
                  { label: 'Sdílet koncept', onPress: () => sharePreviewed(previewDoc, withNotes, null) },
                  ...(canIssue ? [{ label: 'VYSTAVIT', onPress: issue, primary: true }] : []),
                ]
              : correcting
                ? [{ label: 'ULOŽIT OPRAVU', onPress: saveCorrection, primary: true }]
                : [{ label: 'SDÍLET', onPress: () => sharePreviewed(previewDoc, withNotes, previewVersion), primary: true }]
        }
        onClose={closePreview}
      />
    </SafeScreen>
  );
}

// Rozměry podle předlohy (.grp, .fld, .chip, .btn, .warn, .gtot).
const styles = StyleSheet.create({
  off: { opacity: 0.4 },
  container: { flex: 1, backgroundColor: colors.background },
  loading: { marginTop: 40 },
  content: { paddingHorizontal: 16, paddingBottom: 32, gap: 8 },
  status: { color: colors.textMuted, fontFamily: fonts.headingBold, fontSize: fs(13), letterSpacing: 1 },
  statusPaid: { color: '#4CAF78' },
  statusCancelled: { color: colors.danger },
  cancelled: { color: colors.danger, fontFamily: fonts.bodySemiBold, fontSize: fs(13), marginTop: 6 },
  linkText: { color: colors.accent },
  section: { color: colors.textMuted, fontFamily: fonts.headingBold, fontSize: fs(15), letterSpacing: 1.2, marginTop: 10 },
  group: { backgroundColor: colors.card, borderRadius: radii.card, overflow: 'hidden' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingHorizontal: 14, paddingVertical: 10 },
  chip: { minHeight: 40, paddingHorizontal: 14, borderRadius: radii.card, borderWidth: 1, borderColor: colors.border, justifyContent: 'center' },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { color: colors.text, fontFamily: fonts.bodySemiBold, fontSize: fs(14) },
  chipTextOn: { color: colors.onAccent },
  newClient: { paddingHorizontal: 14, paddingBottom: 12, gap: 8 },
  hintInline: { color: colors.textMuted, fontFamily: fonts.body, fontSize: fs(12) },
  link: { color: colors.accent, fontFamily: fonts.bodySemiBold, fontSize: fs(13), paddingVertical: 4 },
  party: { color: colors.text, fontFamily: fonts.body, fontSize: fs(14), paddingHorizontal: 14, paddingBottom: 12 },
  hint: { color: colors.textMuted, fontFamily: fonts.body, fontSize: fs(13), paddingHorizontal: 14, paddingBottom: 12, paddingTop: 2 },
  hintStrong: { color: colors.text, fontFamily: fonts.bodySemiBold },
  dueValue: { color: colors.text, fontFamily: fonts.bodySemiBold, fontSize: fs(17) },
  warn: { color: colors.accent, fontFamily: fonts.body, fontSize: fs(13), paddingHorizontal: 14, paddingVertical: 10, borderTopWidth: 1, borderTopColor: colors.border },
  error: { color: colors.danger, fontFamily: fonts.body, fontSize: fs(13), paddingHorizontal: 14, paddingBottom: 10 },
  field: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, minHeight: 54, paddingHorizontal: 14, paddingVertical: 4 },
  fieldBorder: { borderTopWidth: 1, borderTopColor: colors.border },
  fieldLabel: { color: colors.text, fontFamily: fonts.bodySemiBold, fontSize: fs(15) },
  fieldInput: { minWidth: 150, minHeight: MIN_TOUCH, textAlign: 'right', color: colors.text, fontFamily: fonts.bodySemiBold, fontSize: fs(17) },
  daysInput: { minWidth: 90 },
  itemRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 10 },
  itemBorder: { borderTopWidth: 1, borderTopColor: colors.border },
  itemText: { flex: 1 },
  itemName: { color: colors.text, fontFamily: fonts.bodySemiBold, fontSize: fs(15) },
  itemSub: { color: colors.textMuted, fontFamily: fonts.body, fontSize: fs(13), marginTop: 2 },
  itemTotal: { color: colors.text, fontFamily: fonts.headingBold, fontSize: fs(18) },
  totalRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', paddingHorizontal: 14, paddingVertical: 12, borderTopWidth: 1, borderTopColor: colors.border },
  totalLabel: { color: colors.text, fontFamily: fonts.bodySemiBold, fontSize: fs(15) },
  totalValue: { color: colors.accent, fontFamily: fonts.headingBold, fontSize: fs(26) },
  buttons: { gap: 8, marginTop: 12 },
  primary: { height: 52, borderRadius: radii.card, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  primaryText: { color: colors.onAccent, fontFamily: fonts.headingBold, fontSize: fs(19), letterSpacing: 0.95 },
  secondary: { height: 52, borderRadius: radii.card, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  secondaryText: { color: colors.text, fontFamily: fonts.headingBold, fontSize: fs(19), letterSpacing: 0.95 },
  danger: { minHeight: MIN_TOUCH, alignItems: 'center', justifyContent: 'center' },
  dangerText: { color: colors.danger, fontFamily: fonts.bodySemiBold, fontSize: fs(15) },
});
