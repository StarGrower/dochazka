// Sdílené typy datové vrstvy (viz lib/db.ts). Držené odděleně od DB
// kódu, ať je jde importovat i do UI komponent bez tažení SQLite kódu.

export type RateType = 'hourly' | 'daily';

// Oprava 2, C1 - jednotka sazby/položky. Stroj může mít vyplněné všechny
// tři sazby, jedna je výchozí; při zápisu do dne jde jednotku přepnout.
export type RateUnit = 'hour' | 'day' | 'km';

// Původ položky dne (B2): ruční zápis, potvrzený návrh výchozích
// položek, nebo potvrzený návrh z pobytů.
export type DayRecordSource = 'manual' | 'default' | 'suggestion' | 'trip' | 'reminder';

// ČÁST 3 (zadání "typ stroj/práce") - čistě informační rozlišení, na
// nic jiného (geometrii/cenu) nemá vliv - jen jiná ikona v Nastavení.
export type CategoryKind = 'machine' | 'labor';

export interface WorkCategory {
  id: number;
  name: string;
  rates: Record<RateUnit, number>; // Kč za hodinu / den / km
  defaultUnit: RateUnit;
  // Vlastní příplatek v % (C2): null = použij výchozí z Nastavení ->
  // Zápisy, 0 = bez příplatku.
  weekendPct: number | null;
  holidayPct: number | null;
  sortOrder: number;
  isDeleted: boolean;
  color: string; // hex - buď z theme.ts -> categoryPalette, nebo vlastní (viz components/ColorPicker.tsx)
  kind: CategoryKind;
}

export interface DayWorkRecord {
  id: number;
  date: string; // YYYY-MM-DD
  categoryId: number;
  placeId: number | null; // místo, ke kterému zápis patří (zápis pobytu, etapa 4)
  orderId: number | null; // zakázka (etapa 5): null = nepřiřazeno, -1 = ručně bez zakázky
  orderManual: boolean; // migrace v7: ruční volba zakázky - automatika ji nikdy nemění
  invoiceBatchId: number | null; // podklad k faktuře, ve kterém je položka vyúčtovaná
  quantity: number; // v jednotce `unit`
  unit: RateUnit;
  // Sazba a příplatek uložené v okamžiku zápisu (C1/C2) - pozdější
  // změna ceníku nemění staré dny.
  rateKc: number;
  surchargePct: number;
  source: DayRecordSource;
  // doplněk etapy 5 (migrace v6): kdo pracoval (people.id, 1 = já) a
  // volitelný čas od-do (HH:MM)
  workerId: number;
  timeFrom: string | null;
  timeTo: string | null;
  note: string; // migrace v11: poznámka jen pro zakázku záznamu ('' = žádná)
  noLocation: boolean; // migrace v15: práce přidaná v zakázce, bez místa a polohy
}

export interface DayWorkRecordWithCategory extends DayWorkRecord {
  categoryName: string;
  categoryDeleted: boolean;
  color: string;
}

export interface MonthDaySummary {
  hours: number;
  days: number;
  km: number;
}

// --- ČÁST B (etapa 2) - uložená místa, pobyty, ladicí deník ---

export interface Place {
  id: number;
  name: string;
  latitude: number;
  longitude: number;
  radiusM: number;
  orderLabel: string; // zakázka/odběratel - zatím jen text, viz PŘÍPRAVA NA FAKTURACI
  isHome: boolean; // domov - vždy zároveň soukromé místo
  // Oprava 2, A4: soukromé místo (domov a podobně) se nepočítá do
  // pracovní doby ani do "NAVRHNOUT Z POBYTŮ", v průběhu dne je tlumené.
  isPrivate: boolean;
  isDeleted: boolean;
  // migrace v6: hlídat geofence / pobyty (místa přidaná bez přítomnosti
  // se nehlídají - iOS umí jen 20 oblastí) a původ místa
  monitored: boolean;
  source: PlaceSource;
}

export type PlaceSource = 'visit' | 'search' | 'map';

// "clvisit"/"geofence" = úsporný režim (viz modules/visit-monitor),
// "continuous" = průběžný režim (odvozeno z bodů), "manual" = ručně
// upravené/vytvořené v Detailu dne.
export type VisitSource = 'clvisit' | 'geofence' | 'continuous' | 'manual';

export interface Visit {
  id: number;
  placeId: number | null; // null = neznámé místo
  unknownLatitude: number | null;
  unknownLongitude: number | null;
  startAt: string; // ISO datetime
  endAt: string | null; // null = pobyt ještě neskončil (probíhá)
  source: VisitSource;
  // Odjezd bez zachyceného příjezdu - začátek neznámý (startAt = endAt).
  startUncertain: boolean;
  isDeleted: boolean;
  // Kdo pobyt smazal: 'user' (ručně - při přepočtu se znovu neobjeví),
  // 'migration' (nahrazeno přepočtem z událostí, oprava 2), null.
  deletedBy: 'user' | 'migration' | null;
}

export interface VisitWithPlace extends Visit {
  placeName: string | null;
  placeRadiusM: number | null;
  placeIsHome: boolean;
  placeIsPrivate: boolean;
  placeLatitude: number | null;
  placeLongitude: number | null;
}

// --- etapa 3 - přejezdy ---

export type TripPrivacy = 'auto' | 'private' | 'business';

// Přejezd mezi dvěma pobyty. ODVOZENÝ z mezer mezi pobyty (lib/trips.ts
// -> reconcileTrips), ale je to trvalý řádek - nese ruční úpravy (km,
// soukromá jízda, vozidlo, smazání) a vazbu na položku práce.
export interface Trip {
  id: number;
  startAt: string; // ISO - odjezd
  endAt: string; // ISO - příjezd
  fromPlaceId: number | null;
  fromLatitude: number | null;
  fromLongitude: number | null;
  toPlaceId: number | null;
  toLatitude: number | null;
  toLongitude: number | null;
  distanceM: number; // z bodů GPS (mezi body vzdušnou čarou) nebo odhad - původní hodnota
  isEstimate: boolean; // žádné použitelné body
  // Dopočet po silnici (MKDirections) - mezery mezi body > 300 m, začátek
  // a konec; null = zatím nedopočítáno. Km přejezdu = ruční ?? silnice ?? GPS.
  roadDistanceM: number | null;
  roadStatus: 'pending' | 'done' | 'none' | null; // pending = čeká na síť
  roadNote: string | null; // rozpad dopočtu (deník, detail přejezdu)
  pointCount: number;
  kmOverride: number | null; // ručně opravené km
  isPrivate: boolean; // platný stav (ruční volba, jinak automatika) - soukromá se nepočítá do pracovních km
  privacy: TripPrivacy; // ruční volba (migrace v16)
  autoPrivate: boolean; // co by řekla automatika (tripKind.ts)
  vehicleCategoryId: number | null;
  workRecordId: number | null; // položka práce, do které se km přidaly
  gpsFirstPointAt: string | null;
  gpsNote: string | null; // proč chybí body (deník)
  isDeleted: boolean;
  // etapa 5
  orderId: number | null;
  orderManual: boolean; // migrace v7
  invoiceBatchId: number | null;
  // etapa 7 - kniha jízd
  purpose: string;
  driverId: number;
  vehicleSource: 'default' | 'learned' | 'bluetooth' | 'manual' | null;
  odoKm: number | null; // km opravené podle tachometru (původní zůstávají)
  editedAfterClose: boolean;
  // Migrace v18: jízda zapsaná rukou v zakázce - bez polohy, trasy a času
  // (start = konec = poledne dne), odkud a kam jen textem, km v kmOverride.
  isManual: boolean;
  fromText: string;
  toText: string;
}

// --- etapa 5 - zakázky ---

export type OrderStatus = 'preparing' | 'running' | 'done' | 'invoiced' | 'paid';
export type OrderPriceMode = 'rates' | 'fixed' | 'budget';
export type ExpenseCategory = 'material' | 'transport' | 'subcontract' | 'other';

export interface Client {
  id: number;
  name: string;
  ico: string;
  dic: string;
  address: string;
  note: string;
}

export interface Order {
  id: number;
  name: string;
  clientId: number | null;
  clientName: string | null;
  status: OrderStatus;
  priceMode: OrderPriceMode;
  fixedPriceKc: number | null;
  budgetKc: number | null;
  dateFrom: string | null; // YYYY-MM-DD
  dateTo: string | null;
  note: string;
  placeIds: number[];
  createdAt: string; // ISO čas vytvoření zakázky
}

export interface OrderExpense {
  id: number;
  orderId: number;
  date: string;
  amountKc: number;
  description: string;
  category: ExpenseCategory;
  invoiceBatchId: number | null;
  // migrace v18
  shop: string;
  docNumber: string;
  paidBy: number | null; // people.id, null = neuvedeno
  note: string;
  rebill: boolean; // přeúčtovat zákazníkovi (jinak jen náklad)
  markupPct: number;
}

// Vlastní položka zakázky (migrace v18): cokoli mimo práci, jízdy a nákupy.
export interface CustomItem {
  id: number;
  orderId: number;
  date: string | null;
  description: string;
  quantity: number;
  unit: string; // ITEM_UNITS
  unitPriceKc: number;
  note: string;
  invoiceBatchId: number | null;
}
export const ITEM_UNITS = ['ks', 'h', 'km', 'den', 'm³', 't', 'jízda', 'paušál'] as const;

export interface InvoiceBatch {
  id: number;
  orderId: number;
  createdAt: string;
  totalKc: number;
  note: string;
  status: 'invoiced' | 'paid';
  paidAt: string | null;
}

// --- fakturace (migrace v9) ---

export type InvoiceStatus = 'draft' | 'issued' | 'paid' | 'cancelled';

// Co se zbytkem hodin, když faktura ze zakázky fakturuje méně hodin, než
// je odpracováno: nechat k fakturaci později / odepsat (sleva).
export type RemainderMode = 'carry' | 'writeoff';

export interface InvoiceRemainder {
  mode: RemainderMode;
  hours: number;
  rateKc: number; // průměrná hodinová sazba odpracovaných hodin
  work: string; // druh práce (víc druhů = "Práce")
}

// Zbytek z dřívější faktury převzatý touto fakturou.
export interface InvoiceCarry {
  invoiceId: number;
  number: string;
  hours: number;
  rateKc: number;
  work: string;
}
export type InvoicePayment = 'transfer' | 'cash';

export const INVOICE_UNITS = ['h', 'ks', 'km', 'den', 'Mth', 'm³', 't', 'jízda', 'paušál'] as const;

export interface InvoiceItem {
  name: string;
  description: string;
  quantity: number;
  unit: string; // INVOICE_UNITS (starší/vlastní text se jen zobrazí)
  unitPriceKc: number;
}

export interface InvoiceParty {
  name: string;
  address: string;
  ico: string;
  dic: string;
}

// Snímek dodavatele v okamžiku uložení (Nastavení -> Moje údaje).
export interface InvoiceSupplier extends InvoiceParty {
  phone: string;
  email: string;
  registryText: string;
  vatPayer: boolean;
  bankAccount: string; // '' = nevyplněno
  iban: string | null;
}

// Řádek výpisu prací: den × druh práce × pracovník (× jednotka).
export interface WorkLogRow {
  date: string; // YYYY-MM-DD
  work: string;
  worker: string;
  quantity: number;
  unit: RateUnit;
  amountKc: number;
  trip?: true; // jízda (starší snímky příznak nemají)
  detail?: string; // odkud → kam u ruční jízdy
}

// Nákupy k přeúčtování a vlastní položky ve výpisu prací (migrace v18).
// Nákup nese jen účtovanou částku: obchod ani přirážka zákazníkovi nepatří.
export interface WorkExtras {
  purchases: { date: string; name: string; amountKc: number }[];
  items: { date: string | null; name: string; quantity: number; unit: string; unitPriceKc: number; amountKc: number }[];
}

export interface WorkLogNote {
  date: string; // YYYY-MM-DD
  note: string;
}

export interface Invoice {
  id: number | null; // null = ještě neuložená
  number: string; // číslo faktury = variabilní symbol
  numberManual: boolean; // false = koncept dostane při vystavení další volné číslo z řady
  orderId: number | null;
  orderName: string | null;
  clientId: number | null;
  client: InvoiceParty | null;
  supplier: InvoiceSupplier;
  status: InvoiceStatus;
  issueDate: string; // YYYY-MM-DD
  dueDays: number;
  dueDate: string;
  payment: InvoicePayment;
  withWorkLog: boolean;
  workLog: WorkLogRow[] | null; // skutečná práce zakázky (null = bez zakázky)
  // Migrace v11: poznámky ke dnům výpisu (poznámka ke dni + poznámky
  // záznamů zakázky). Ve snímku vždy, na PDF jen se zapnutým přepínačem.
  workNotes?: WorkLogNote[];
  workExtras?: WorkExtras | null; // migrace v18
  items: InvoiceItem[];
  totalKc: number;
  invoiceBatchId: number | null;
  issuedAt: string | null;
  paidAt: string | null;
  cancelledAt: string | null;
  remainder: InvoiceRemainder | null; // volba při vystavení (null = hodiny seděly)
  carries: InvoiceCarry[]; // převzaté zbytky dřívějších faktur
}

// Verze vystavené faktury (migrace v12): 1 = vystavení, další = opravy.
export interface InvoiceVersion {
  id: number;
  invoiceId: number;
  version: number;
  kind: 'issued' | 'corrected';
  createdAt: string; // ISO
  issueDate: string; // YYYY-MM-DD
  totalKc: number;
  hasPdf: boolean;
}

export interface InvoiceReminder {
  id: number;
  sentAt: string; // ISO
  text: string;
  withPdf: boolean;
  withQr: boolean;
}

// Pracovník / řidič (etapy 5-7, doplněk "práce mimo moje pobyty").
export interface Person {
  id: number;
  name: string;
  isMe: boolean;
  rateHourKc: number | null; // výchozí sazba - null = sazba práce
  rateDayKc: number | null;
  billable: boolean; // vypnuto = jen evidence hodin (0 Kč)
}

export const ME_ID = 1; // people.id 1 = já (migrace v5)

export interface RoutePoint {
  timestamp: string;
  latitude: number;
  longitude: number;
  accuracyM: number | null;
  speedMps: number | null;
}

export type RouteQuality = 'economical' | 'precise';

export type DebugEventType =
  | 'arrival'
  | 'departure'
  | 'geofence_enter'
  | 'geofence_exit'
  | 'point'
  | 'app_wake'
  | 'significant_change'
  | 'permission'
  | 'error'
  | 'trip_start'
  | 'trip_end'
  | 'trip'
  | 'backup'
  | 'reminder'
  | 'geofence_register'
  | 'migration';

export interface DebugLogEntry {
  id: number;
  timestamp: string; // ISO
  eventType: DebugEventType;
  detail: string;
  batteryLevel: number | null; // 0-1, v čase události (null u opožděně doručených)
  latitude: number | null;
  longitude: number | null;
  // Opožděně doručená událost (iOS doručí CLVisit třeba až po hodinách):
  // kdy a s jakou baterií appka událost skutečně dostala.
  deliveredAt: string | null;
  deliveredBattery: number | null;
}

export type LocationTrackingMode = 'economical' | 'continuous';

// Aplikační nastavení (klíč-hodnota v SQLite, viz lib/db.ts ->
// getSettings/updateSettings). Jeden plochý objekt - sekce v UI
// (Nastavení -> Zápisy/Aplikace/...) jsou jen vizuální seskupení,
// datově je to jedna sada hodnot.
export type RoundingMinutes = 0 | 15 | 30 | 60;
export type RoundingMode = 'nearest' | 'down' | 'up';
export type NumpadStepHours = 0.25 | 0.5 | 1;
export type FontScale = 'normal' | 'large';

// Pořadí dnů ve výpisech: asc = od nejstaršího, desc = od nejnovějšího.
export type DayOrder = 'asc' | 'desc';

export interface AppSettings {
  // --- Zápisy ---
  defaultDayLengthHours: number; // 0 = proměnná pracovní doba (nic se nepředvyplňuje)
  roundingMinutes: RoundingMinutes;
  roundingMode: RoundingMode; // nejbližší / dolů / nahoru
  numpadStepHours: NumpadStepHours;
  autoSubtractBreak: boolean;
  breakMinutes: number;
  defaultCategoryIds: number[];
  defaultsOnlyWorkdays: boolean; // výchozí položky nabízet jen v pracovní dny (B2)
  weekendSurchargePct: number; // výchozí příplatek za víkend (C2)
  holidaySurchargePct: number; // výchozí příplatek za svátek (C2)
  dayNoteRequired: boolean;
  // --- Aplikace ---
  timeFormat24h: boolean;
  weekStartsMonday: boolean;
  fontScale: FontScale;
  debugLogEnabled: boolean;
  // --- Poloha a trasy (etapa 2, ČÁST B) ---
  locationTrackingEnabled: boolean;
  locationMode: LocationTrackingMode;
  continuousIntervalMinutes: number; // 5-10
  // Dny v týdnu, kdy se zaznamenává - 0=neděle..6=sobota (JS Date.getDay()).
  trackingDays: number[];
  trackingStartMinutes: number; // minut od půlnoci, např. 6:00 = 360
  trackingEndMinutes: number; // např. 19:00 = 1140
  minStayMinutes: number; // krátké pobyty pod tohle se ignorují
  // --- Připomenutí zápisu (etapa 4.3) ---
  reminderOnDeparture: boolean; // po odjezdu z pracovního místa
  reminderMinStayMinutes: number; // jen po pobytu aspoň tak dlouhém
  reminderUnknownMinStayMinutes: number; // neznámá místa - až od tak dlouhého pobytu
  logbookAllowanceKcPerKm: number; // etapa 7 - náhrada za služební km soukromým vozem (0 = nepočítat)
  reminderDelayMinutes: number; // odeslat až po tolika minutách (návrat = zrušit)
  reminderOnArriveHome: boolean; // po příjezdu domů souhrn nezapsaných pobytů
  reminderEvening: boolean; // večerní souhrn (jen když něco chybí)
  reminderEveningMinutes: number; // čas večerního souhrnu, minut od půlnoci
  remindersOnlyWorkdays: boolean;
  // --- Moje údaje (hlavička výkazu, etapa 4.4) ---
  profileName: string;
  profileIco: string;
  profileDic: string;
  profileAddress: string;
  profilePhone: string;
  profileEmail: string;
  // --- fakturace (Moje údaje) ---
  bankAccount: string; // [předčíslí-]číslo/kód banky, '' = nevyplněno (lib/bankAccount.ts)
  defaultDueDays: number; // výchozí splatnost faktury ve dnech
  vatPayer: boolean; // vypnuto = na faktuře "Nejsem plátce DPH."
  registryText: string; // zápis v rejstříku (pod dodavatelem na faktuře)
  reportDayOrder: DayOrder; // poslední volba řazení dnů ve výkazech
  invoiceDayOrder: DayOrder; // totéž pro výpis prací na faktuře
  purchaseMarkupPct: number; // výchozí přirážka k přeúčtovanému nákupu
  invoicePurchasesSplit: boolean; // nákupy na faktuře: rozepsat / jedna položka
  invoiceOverdueReminders: boolean; // upozornění den a 8 dní po splatnosti (lib/invoiceReminders.ts)
  invoiceReminderTemplate: string; // text upomínky se zástupnými {cislo}, {castka}, … (lib/invoiceReminderText.ts)
  // --- Příležitostné příjmy (sideIncome.ts) ---
  sideIncomeEnabled: boolean; // vypnuto = sekce není vidět, data zůstávají
  sideIncomeLock: boolean; // telefon: Face ID / kód při každém otevření
  sideIncomeLimitKc: number; // roční hranice, ověřit aktuální výši
  // --- Trasy jízd (etapa 3) ---
  routeTrackingEnabled: boolean; // GPS během přejezdu (jen úsporný režim)
  routeQuality: RouteQuality;
  minTripMeters: number; // kratší přejezd se nepočítá
  // --- interní (ne vlastní obrazovka v Nastavení) ---
  // Poslední vlastní (hex) barvy kategorií - viz components/ColorPicker.tsx,
  // "Naposledy použité".
  recentCustomColors: string[];
}

export const DEFAULT_SETTINGS: AppSettings = {
  sideIncomeEnabled: false,
  sideIncomeLock: false,
  sideIncomeLimitKc: 30000,
  defaultDayLengthHours: 8,
  roundingMinutes: 0,
  roundingMode: 'nearest',
  numpadStepHours: 0.5,
  autoSubtractBreak: false,
  breakMinutes: 30,
  defaultCategoryIds: [],
  defaultsOnlyWorkdays: true,
  weekendSurchargePct: 0,
  holidaySurchargePct: 0,
  dayNoteRequired: false,
  timeFormat24h: true,
  weekStartsMonday: true,
  fontScale: 'normal',
  debugLogEnabled: true,
  locationTrackingEnabled: false,
  locationMode: 'economical',
  continuousIntervalMinutes: 7,
  trackingDays: [1, 2, 3, 4, 5], // Po-Pá
  trackingStartMinutes: 360, // 6:00
  trackingEndMinutes: 1140, // 19:00
  minStayMinutes: 10,
  reminderOnDeparture: false,
  reminderMinStayMinutes: 30,
  reminderUnknownMinStayMinutes: 60,
  logbookAllowanceKcPerKm: 0,
  reminderDelayMinutes: 10,
  reminderOnArriveHome: false,
  reminderEvening: false,
  reminderEveningMinutes: 1140, // 19:00
  remindersOnlyWorkdays: true,
  profileName: '',
  profileIco: '',
  profileDic: '',
  profileAddress: '',
  profilePhone: '',
  profileEmail: '',
  bankAccount: '',
  defaultDueDays: 7,
  vatPayer: false,
  registryText: 'Fyzická osoba zapsaná v živnostenském rejstříku.',
  reportDayOrder: 'asc',
  invoiceDayOrder: 'asc',
  purchaseMarkupPct: 0,
  invoicePurchasesSplit: false,
  invoiceOverdueReminders: true,
  invoiceReminderTemplate:
    'Dobrý den, dovoluji si připomenout fakturu č. {cislo} na {castka} se splatností {splatnost}, kterou zatím neevidujeme jako uhrazenou. Číslo účtu {ucet}, VS {vs}. Pokud už je zaplaceno, považujte zprávu za bezpředmětnou. Děkuji, {jmeno}',
  routeTrackingEnabled: true,
  routeQuality: 'economical',
  minTripMeters: 300,
  recentCustomColors: [],
};
