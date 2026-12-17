# Docházka - poznámky k projektu

Osobní iPhone aplikace pro evidenci docházky, práce a strojů na stavbách.
Vyvíjí se na Windows/WSL2 (bez Macu), bez placených služeb.

## Stav

**Etapa 1 (kalendář, ruční zápis hodin, kategorie/stroje se sazbami) - HOTOVO.**
**Vizuální styl "A · Stavba" - HOTOVO.**
**Test na iPhonu, 3 části (klávesnice, barvy, přestavba Nastavení) - HOTOVO.**
**Etapa 2, ČÁST A (GitHub + sestavení) - HOTOVO, první build na GitHubu OVĚŘEN (13m59s, všechny kroky zelené, `.ipa` 14,7 MB).**
**Etapa 2, ČÁST B (záznam míst) - HOTOVO, build OVĚŘEN (15m42s, všechny kroky zelené vč. kompilace Swift modulu `visit-monitor`, `.ipa` ~14,5 MB, run 37043119315). Test v terénu proběhl 2.-4. 10. 2026.**
**Oprava 2 (po terénním testu etapy 2) - HOTOVO (skupiny A-F), build OVĚŘEN (run 37210061504, 13m21s, všechny kroky zelené vč. Swift modulu, `.ipa` ~15 MB). Čeká na test v telefonu - viz "Co otestovat v telefonu (oprava 2)".**

**Etapy 5-7 (zakázky, stroje, kniha jízd) + opravy po testu 5. 10. + zaokrouhlení / neznámá místa - HOTOVO jako jeden build (commit po každé etapě), viz sekce "Etapy 5-7" níž. Build OVĚŘEN (run 37425246274, 10m10s, vše zelené vč. Swift modulu, `.ipa` ~16,6 MB). Doplněk "práce mimo moje pobyty" (migrace v6) - build OVĚŘEN (run 37493427755, 18m36s, vše zelené vč. Swift modulu, `.ipa` ~16,6 MB). Oprava přiřazení k zakázce (migrace v7) - build OVĚŘEN (run 37503018105). Oprava duplicit / dopočtu zakázky / oken (migrace v8) + pevná lišta oken - build OVĚŘEN (run 37514431517, 17m17s, vše zelené, `.ipa` ~16,7 MB). Čeká na test.**
**Etapa 4 (záloha, stav záznamu, připomenutí, výkaz pro šéfa) - HOTOVO, build OVĚŘEN (run 37242592887, 16m52s, vše zelené vč. Swift modulu dochazka-native, `.ipa` ~15,8 MB). Čeká na test - viz "Etapa 4 - co testovat".**
**Plán etap 4-8: `PLAN_DALSI_ETAPY.md` (jen lokálně, v `.gitignore`), grafické předlohy v `private/` (predloha-pripominka.html, predloha-zakazky.html).**
**Etapa 3 (přejezdy, trasy, km, mapa) + ikona, logo a úvodní animace - HOTOVO, build OVĚŘEN (run 37218589500, 15m34s, vše zelené vč. react-native-maps a react-native-svg, `.ipa` ~15 MB). Čeká na test v terénu - viz "Etapa 3 - co testovat v terénu".**
- Etapa 4 (export, záloha) - nezačato.

## Počítačová appka (`desktop/`, plán v `PLAN_DESKTOP.md`)

### Etapa B - kostra, načtení z telefonu, přehled, detail dne (jen čtení)

- **Stavba:** Tauri 2 + React. Logika je v `packages/core` (společná s
  telefonem), Rust (`desktop/src-tauri/src`) jen otevírá SQLite, soubory,
  zálohy a Správce přihlašovacích údajů. Dešifruje WebCrypto v okně.
- **Data:** `%APPDATA%\Dochazka`: `spolecne.db` (seznam osob),
  `lide\<uuid>\dochazka.db` (každý člověk zvlášť, stejné schéma a migrace
  jako telefon), `zalohy\<uuid>\`. Jiná složka na zkoušení: proměnná
  `DOCHAZKA_SLOZKA`.
- **Import** (`transferMerge.ts`, `transferImport.ts`, `transferPreview.ts`):
  porovnání obsahu proti poslednímu společnému stavu, náhled, výběr verze u
  rozdílů, záloha, jedna transakce. Starší balíček nic nenačte. Vrácení =
  obnova zálohy z doby před načtením. Testy `npm run test:import`.
- **Zkoušení bez telefonu:** `npm run demo-dprenos` vyrobí vymyšlené
  balíčky do `private/demo`. `npm run dev` v `desktop/` pustí okno v
  prohlížeči s náhradou Rustu (`dev/backend.ts`); výběr souboru tam
  nahrazuje `balicek.txt` ve složce s daty.
- **Sestavení:** `.github/workflows/build-windows.yml` (testy v Rustu,
  `.msi` a `.exe` v artefaktu `Dochazka-Windows`). Lokálně jsou potřeba
  Visual Studio Build Tools (C++ a Windows SDK). Instalátor není podepsaný.
- **Mapa:** dlaždice OpenStreetMap se stahují jen pro zobrazený výřez a jdou
  vypnout; bez internetu zůstane trasa.

**Pro etapu C (přenos zpět):**

- `acks` z balíčku se zatím nepoužívají. Když obě strany znají jiný společný
  stav, musí z toho být rozdíl k výběru, ne tiché přepsání.
- Balíček bez poloh: pobyty a přejezdy mají v počítači polohu prázdnou.
  Zpáteční balíček s tím nesmí polohy v telefonu smazat.
## Etapy 5-7 - zakázky, stroje, kniha jízd (jeden build)

### Společná migrace v5 (`user_version` 4 -> 5)

Jedna migrace pro opravy po terénním testu etapy 3 (km po silnici) i
etapy 5-7, jen přidává. Záloha `dochazka-zaloha-pred-etapami-5-7.db` +
šifrovaná do složky.
- **Příprava na etapu 8:** `uuid`, `updated_at`, `author_id` u položek,
  přejezdů, pobytů, míst a strojů (uuid i u všech nových tabulek);
  doplnění stávajícím řádkům, triggery pro nové řádky (uuid při vložení,
  updated_at při změně). Tabulka `people` (id 1 = já, jméno z Mých údajů).
- **Etapa 5:** `clients`, `orders`, `order_places`, `order_expenses`,
  `invoice_batches`; `order_id` + `invoice_batch_id` u položek a přejezdů.
- **Etapa 6:** karta stroje = nové sloupce `work_categories` (výrobce,
  model, výr. číslo, rok, SPZ, počitadlo `counter_unit` mth/km/none +
  počáteční stav, šablona, název Bluetooth auta); `machine_templates`
  (4 vestavěné se servisním plánem), `counter_readings`, `service_items`,
  `service_records` (bez cen), `defects`, `fuel_entries`,
  `fuel_stock_moves`, `photos` (zmenšené JPEG přímo v DB - jsou tak v
  šifrované záloze). Počitadlo u stávajících strojů: výchozí jednotka km =
  km, jinak stroj = Mth, práce = jen datum.
- **Etapa 7:** u přejezdů `purpose`, `driver_id`, `vehicle_source`,
  `odo_km` (korekce podle tachometru), `edited_after_close`; tabulky
  `logbook_gaps` (jiný řidič / nezaznamenáno) a `logbook_months`.
Ověřeno lokálně (`private/migration-test.ts`): z v0/v2/v3 na v5,
opakovaně bez chyb, uuid u všech řádků, trigger u nového řádku.

### Etapa 5 - zakázky (HOTOVO)

- **Záložka Zakázky** (`app/(tabs)/zakazky.tsx`) a **detail**
  (`app/order/[id].tsx`) podle předlohy `private/predloha-zakazky.html`
  (rozměry z HTML, písma/barvy z theme): souhrn NEVYFAKTUROVÁNO / ČEKÁ NA
  PLATBU, filtry Vše / Běží / K fakturaci / Hotové + řazení, karty se
  stavem (`components/OrderBadge.tsx`) a rozpočtem; detail s
  NEVYFAKTUROVÁNO + rozpočet (upozornění od 90 %), K FAKTURACI po
  strojích/pracích a km, NÁKLADY A VÝSLEDEK (palivo z etapy 6, výdaje,
  Kč/h), LIDÉ, VÝDAJE (+ přidat, podržením smazat), PODKLADY K FAKTUŘE
  (zaplaceno / zrušit), PO DNECH, Export, Upravit, PŘIPRAVIT PODKLAD.
- **Nová/upravit** (`app/order/edit.tsx`): název, odběratel (vybrat /
  nový s IČO, DIČ, adresou), místa, období, stav, cena podle ceníku /
  pevná / rozpočet, poznámka.
- **NETRIVIÁLNÍ ROZHODNUTÍ - přiřazení je uložené u záznamu**
  (`order_id`; NULL = automatika, -1 = ručně bez zakázky):
  `assignOrdersAuto` přiřadí nepřiřazené a nevyfakturované - zápis s
  místem podle místa a období zakázky, zápis bez místa když byl v ten den
  pobyt na místě právě jedné zakázky, přejezd podle místa příjezdu
  (odjezdu). Spouští se při uložení zakázky, v Detailu dne a v seznamu.
  Ruční přeřazení v úpravě položky i přejezdu (`components/OrderPicker.tsx`).
- **Výpočty** `lib/orderStats.ts` (čisté, testované): sazby a příplatky
  uložené u položek; km přejezdů × Kč/km vozidla (jen přejezdy, jejichž
  km ještě nejsou v Práci a strojích); pevná cena = k fakturaci, rozpis
  pro kontrolu; servis se do nákladů nepočítá; palivo dodá etapa 6
  (`setOrderFuelCostProvider`).
- **Podklad k faktuře** označí vše nevyfakturované (položky, přejezdy,
  výdaje) `invoice_batch_id` - žádné dvojí účtování; zrušení podkladu
  vrátí položky. Stav zakázky: dokončeno -> vyfakturováno (při podkladu)
  -> zaplaceno (když jsou zaplacené všechny podklady).
- **Export** (`lib/orderReport.ts`): pro odběratele (bez nákladů, logo,
  Moje údaje, odběratel) a interní (náklady, výsledek, lidé, výdaje, dny);
  PDF + XLSX (`xlsxFromSheets` sdílený s výkazem), `lib/shareFile.ts`.

### Etapa 6 - stroje (HOTOVO)

- **Záložka Stroje** (`app/(tabs)/stroje.tsx`): K PROPLACENÍ (vlastní
  karta / hotově, označit proplacené), ZÁSOBA NAFTY, + TANKOVAT, KNIHA
  JÍZD, karty strojů se stavem počitadla, nejbližším servisem a závadami.
- **Karta stroje** (`app/machine/[id].tsx`, `app/machine/edit.tsx`):
  výrobce, model, výr. číslo, rok, SPZ, počitadlo Mth / km / žádné,
  počáteční stav, Bluetooth vozidla (pro etapu 7). Nový stroj ze šablony
  (Bagr, Nákladní automobil, Traktor, Osobní automobil) nebo bez;
  "Uložit jako šablonu" z vlastního plánu. Sazby dál v Strojích a
  kategoriích (stroj = řádek `work_categories`).
- **NETRIVIÁLNÍ ROZHODNUTÍ - odhad počitadla** (`lib/machineCalc.ts`,
  čisté a testované): poslední kotva (ruční stav, fotka, tankování) +
  zapsané hodiny práce (u vozidel km přejezdů) od kotvy × naučený poměr
  = medián posledních 5 úseků mezi kotvami, omezený 0,3-3 (chybná kotva
  nerozhodí odhad); bez dvou kotev poměr 1.
- **Servis**: položky s intervalem v Mth/km a/nebo dnech, platí co
  nastane dřív; upozornění 50 a 20 Mth (u km 1000 a 400 km) a 30 a 7 dní
  předem, místní upozornění jednou na práh. Zbývá ≈ X pracovních dní
  podle průměru za 60 dní. "Provedeno" = servisní záznam (stav, co, materiál,
  kdo), interval se vynuluje. Servisní kniha PDF bez cen.
- **Závady**: popis, fotka, Jde pracovat / Opatrně / Stroj stojí;
  vyřešit s poznámkou. Při prvním zápisu dne pro stroj s nevyřešenou
  závadou se v Detailu dne ukáže upozornění.
- **Tankování** (`app/fuel/edit.tsx`): stroj / kanystr, palivo, litry,
  Kč (Kč/l dopočet), plná nádrž, stav počitadla (= kotva; fotka + OCR),
  účtenka (fotka + OCR předvyplní litry, cenu, datum - vždy potvrzuje
  uživatel), platba, zdroj pumpa / vlastní zásoba (za průměrnou cenu).
  Spotřeba plná-plná (l/Mth, l/100 km), skok +20 % proti průměru je
  červeně. **Zásoba nafty** (`app/fuel/stock.tsx`): vážený průměr nákupů.
- **"Tankoval jsi?"**: když se jízda zastaví (5 min stání) do 80 m od
  čerpací stanice (MapKit, offline cache / síť), přijde místní upozornění;
  klepnutí otevře tankování s polohou a časem.
- **Palivo do zakázky**: náklad paliva stroje = průměrná cena paliva ×
  spotřeba × hodiny (km) stroje na zakázce (`setOrderFuelCostProvider`).
- **Fotky** zmenšené na 1280 px JPEG v tabulce `photos` -> jsou v
  šifrované záloze. OCR = Apple Vision v telefonu (bez sítě), jazyk en-US
  (čísla čte spolehlivě; čeština ve Vision na starších iOS chybí).
- **Přehled tankování** za rok (PDF / Excel) - odkaz pod seznamem strojů.

### Etapa 7 - kniha jízd (HOTOVO)

- **Obrazovka** `app/logbook.tsx` (Stroje → KNIHA JÍZD): všechny jízdy
  z přejezdů bez omezení, měsíc / rok / vše, služební / soukromé,
  vozidlo, řidič, hledání (místo, účel); souhrn služební / soukromé km,
  podíl a náhrada (Kč/km se zadává v Exportu, uloží se do nastavení).
- **NETRIVIÁLNÍ ROZHODNUTÍ - návrhy** (`lib/logbookCalc.ts` `suggestTrip`,
  testované): učí se jen z potvrzených jízd (zadaný účel nebo ruční
  úprava); nejdřív stejná trasa, pak stejný cíl. Soukromá a vozidlo se
  navrhnou jen při shodě aspoň 2/3 jízd (min. 2). Bez historie účel podle
  zakázky, jinak podle cíle. Vozidlo i podle Bluetooth: při startu a
  konci sledování jízdy se zapíše název Bluetooth/CarPlay výstupu
  (interní hodnota `trip_bt_log`, posledních 200) a porovná se s
  "Bluetooth vozidla" na kartě stroje. Návrh je kurzívou / ✓ - nic se
  neuloží bez potvrzení (✓ u jízdy, "Potvrdit návrhy (N)" nebo úprava).
- **Řidiči** = tabulka `people` (id 1 = já); "+ Řidič" v úpravě jízdy.
- **NETRIVIÁLNÍ ROZHODNUTÍ - tachometr = pravda** (`reconcileOdometer`):
  kotvy = stavy počitadla vozidla (km) z tankování, ručně, servisu +
  počáteční stav. Mezi dvěma kotvami se porovná rozdíl tachometru s km
  jízd (jízdy celé mezi kotvami): do 3 % + 2 km -> poměrně do jízd
  (`trips.odo_km`, původní km zůstávají, "upraveno podle tachometru");
  tachometr víc -> řádek "Jiný řidič / nezaznamenáno" (`logbook_gaps`) v
  nejdelším okně mezi kotvami bez jízdy, jde přiřadit řidiči / poznámce
  (přiřazené řádky se při přepočtu nemažou); tachometr méně -> červené
  upozornění, nic se nemění. Přepočet při každém otevření knihy jízd,
  uzavřené měsíce se nemění. Průběžný stav tachometru u každé jízdy.
- **Uzavření měsíce** (`logbook_months`, po vozidlech): pozdější úprava
  jízdy (kniha jízd i Detail dne) nastaví `edited_after_close` a export to
  vyznačí. Měsíc jde znovu otevřít.
- **Export** (`lib/logbookReport.ts`) PDF (A4 na šířku) / Excel podle
  filtrů: s / bez rozpisu soukromých jízd (bez nich jen souhrn), jen moje
  / všichni řidiči, souhrn služební / soukromé km, podíl, náhrada.

### Doplněk etapy 5 - práce mimo moje pobyty (migrace v6, HOTOVO)

- **Migrace v6** (jen přidání; záloha `dochazka-zaloha-pred-etapou-6.db`
  + šifrovaná): `people.rate_hour_kc`, `rate_day_kc`, `billable`;
  `day_work_records.worker_id` (výchozí 1 = já), `time_from`, `time_to`;
  `places.monitored` (výchozí 1), `places.source` (visit / search / map).
  Dosavadní zápisy jsou moje, místa hlídaná, částky beze změny (ověřeno
  lokálním testem migrace).
- **Položka práce** (`components/WorkItemSheet.tsx`): MÍSTO (výchozí můj
  jediný pracovní pobyt dne, jinak "Podle mých pobytů"; libovolné uložené
  místo; nové místo bez přítomnosti - hledání přes MapKit
  `DochazkaNative.searchPlaces` nebo bod na mapě, `components/PlacePicker.tsx`
  přímo v panelu), PRACOVNÍK (já / ze seznamu / + nový), zakázka, čas od-do
  (u hodin dopočítá množství). Detail dne seskupuje položky podle místa.
- **NETRIVIÁLNÍ ROZHODNUTÍ - sazba** (`priceForRecord`, testováno):
  pracovník s vypnutým "Fakturovat" = 0 Kč (jen evidence); výchozí sazba
  pracovníka nahradí sazbu jen u PRÁCE, stroj se fakturuje sazbou stroje,
  km podle vozidla. Uloží se k položce při zápisu; změna pracovníka u
  nevyfakturované položky sazbu přepočítá.
- **NETRIVIÁLNÍ ROZHODNUTÍ - nehlídaná místa**: místo přidané bez
  přítomnosti má `monitored = 0` - nebere se do geofence (iOS max. 20) ani
  do výpočtu pobytů. Jde zapnout v úpravě místa ("Hlídat místo").
- **Jen moje**: kalendář (docházka), hlavička Detailu dne (kolegové zvlášť
  v souhrnu), připomenutí a "zapsaný pobyt" (`recordedPlacesForDate`),
  "Navrhnout z pobytů", výchozí položky dne, učení návrhu pobytu.
- **Zakázky** počítají práci podle místa položky (zápis bez místa podle
  mých pobytů jen u mojí práce), Lidé po pracovnících (`worker_id`).
  Detail zakázky: filtr pracovníka -> přehled, export a podklad k faktuře
  jen jeho práce (+ přejezdy, kde řídil; výdaje jen v podkladu bez filtru;
  u pevné ceny podklad jen za celou zakázku).
- **Výkaz pro šéfa**: filtr pracovníka, v rozpisu pracovník / místo / čas,
  souhrn hodin po pracovnících; Excel/CSV sloupce Pracovník, Místo, Od, Do.
- **Motohodiny** dál ze všech zápisů stroje bez ohledu na pracovníka.
- **Nastavení → Pracovníci** (`app/settings/pracovnici.tsx`) - stejný
  seznam jako řidiči v knize jízd.

### Oprava - přiřazení práce k zakázce (migrace v7, HOTOVO)

- **Chyba:** v buildu etap 5-7 nešel panel úpravy položky posouvat (max.
  80 % výšky) -> pole ZAKÁZKA pod číselníkem nebylo vidět; navíc uložení
  zakázky vynulovalo i ruční přiřazení (nešlo je odlišit od automatiky).
- **Migrace v7** (jen přidání; záloha `dochazka-zaloha-pred-etapou-7.db`):
  `day_work_records.order_manual`, `trips.order_manual` (1 = ruční volba,
  automatika ji nikdy nemění). Dosavadní "bez zakázky" (-1) = ruční,
  ostatní dosavadní přiřazení = automatická (zpětně nejdou rozlišit).
- **Pole ZAKÁZKA** (`components/OrderPicker.tsx`) vždy viditelné u položky
  (hned pod číselníkem) i přejezdu, i bez místa a bez zakázek:
  "Automaticky podle místa → X" / zakázka / "Bez zakázky".
- **Vyfakturovaná položka** (i v jiné zakázce) se nepřeřazuje - jen
  upozornění (rozhodnutí uživatele); hromadné přiřazení ji nenabízí.
- **Detail zakázky → „+ Přidat“ → „Vybrat už zapsanou práci bez zakázky“** (`app/order/assign.tsx`):
  položky / přejezdy / výdaje (výdaje = ze smazaných zakázek, výdaj má
  zakázku vždy) s filtrem období, místa a pracovníka; přiřazení ručně.
- **NETRIVIÁLNÍ ROZHODNUTÍ - nové místo zakázky:** dřívější práce na nově
  přidaném místě se nepřiřadí sama (`assignOrdersAuto(..., skipPlaceIds)`),
  nabídne se "Přiřadit i dřívější práci (X položek)?". Ano = přiřadit
  (automaticky); Ne = položky ručně "bez zakázky", ať je automatika při
  otevření dne nepřiřadí. Ruční volby jiné zakázky a vyfakturované se nemění.
- **Detail dne:** štítek zakázky u položky a přejezdu, jinak "bez zakázky".

### Oprava po buildu 37503018105 - duplicity, dopočet zakázky, okna (migrace v8, HOTOVO)

- **Duplicitní práce = dva řádky v DB** (ne chyba zobrazení - položka je ve
  skupině podle svého place_id). Příčina: položka BEZ místa (ruční, výchozí,
  Navrhnout, dřívější automatické vkládání) + stejná práce zapsaná znovu S
  místem přes "Zapsat pobyt" / připomenutí - kontrola "pobyt zapsán"
  počítala jen položky s místem. Prevence: moje položka bez místa = pobyty
  dne zapsané (`recordedPlacesForDate`).
- **Migrace v8** (záloha `dochazka-zaloha-pred-etapou-8.db`):
  A) dvojice (den, stroj/práce, jednotka, množství, pracovník; bez místa +
  s místem) -> ponechá starší, doplní jí místo / ruční zakázku / čas,
  duplicita do `day_work_records_removed`; vyfakturovaná se neodebere;
  jiné množství jen do deníku. Každá dvojice v ladicím deníku (MIGRACE).
  B1) "Přiřadit i dřívější práci" ukládal order_manual = 0 -> přiřazení
  změněná po migraci v7 (updated_at, místo patří zakázce) se označí jako
  ruční (zahrne i automatická přiřazení z otevření dne po v7 - tolerováno);
  B2) automatická přiřazení vymazána. Kód: "Přiřadit" teď ukládá ručně.
- **NETRIVIÁLNÍ ROZHODNUTÍ - zakázka se dopočítává** (`effectiveOrders`):
  otevření dne nic nezapisuje; do DB jen ruční volba, hromadné přiřazení,
  "Ne, nechat bez zakázky" a podklad k faktuře (zafixuje order_id).
  Přehled zakázky, podklad, palivo, nepřiřazená práce i kniha jízd počítají
  z dopočtu. `assignOrdersAuto` zrušeno.
- **Detail dne:** položka jen v jedné skupině - s místem u něj; moje bez
  místa u jediného pracovního místa dne ("místo podle pobytu", jen
  zobrazení), jinak "Podle mých pobytů". Tlačítko SMAZAT POLOŽKU (potvrzení;
  vyfakturovaná nejde).
- **Okna (`BottomSheetModal`):** výška z okna bez horní bezpečné oblasti a
  klávesnice; JEDNA ScrollView (vnořené svislé ScrollView v oknech
  odstraněny - přetahovaly se o tah); tmavý podklad je sourozenec karty
  (dřív TouchableWithoutFeedback kolem obsahu chytal první dotyk -> posun
  až na několikátý pokus); `footer` = pevná spodní lišta (ULOŽIT / ZRUŠIT
  / SMAZAT) nad bezpečnou oblastí i klávesnicí; zavření tahem dolů jen za
  úchyt nahoře. Lišta: položka, přejezd, zápis pobytu, úprava pobytu,
  kategorie, vlastní barva, pracovník, kniha jízd (jízda, nezaznamenáno,
  export), stroj (stav, servisní položka, záznam, závada), zakázka
  (podklad, výdaj), K proplacení, záloha (klíč, obnova, náhled).
- **Mapa na celou obrazovku:** iOS pageSheet (zavření tahem dolů za pruh
  nahoře), ZAVŘÍT 44×44+ s tmavým podkladem. Příčina: SafeAreaView uvnitř
  Modal má nulové okraje.

## Etapa 4 - záloha, stav záznamu, připomenutí, výkaz pro šéfa

### Bezplatné Apple ID - co a proč jinak

- **Vlastní místní upozornění místo `expo-notifications`** - jeho config
  plugin přidává oprávnění pro push (`aps-environment`), které bezplatný
  podpis nepodporuje. Místní upozornění žádné oprávnění nepotřebují.
- **iCloud Klíčenka**: klíč zálohy je `kSecAttrSynchronizable` (žádné
  placené oprávnění; přepodepsání stejným Apple ID = stejný tým = klíč
  čitelný). Skutečnou synchronizaci NEJDE ověřit (uživatel nemá druhé
  zařízení) -> **obnovovací klíč je hlavní pojistka**.
- **Složka v iCloud Drive** přes výběr v Souborech + security-scoped
  bookmark - bez oprávnění pro iCloud. Každý pokus o zálohu se zapíše do
  deníku (ZÁLOHA OK/SELHALA, v popředí / na pozadí) = zároveň pokus pro
  etapu 8 (zápis do iCloud Drive na pozadí s bezplatným podpisem).

### Nativní modul `modules/dochazka-native` (Swift 5.9)

- `BackupVault.swift` - složka (bookmark v UserDefaults, zápis/čtení přes
  `NSFileCoordinator`), AES-256-GCM (CryptoKit; soubor = "DOCHZK01" +
  `SealedBox.combined`), klíč v Klíčence (`AfterFirstUnlock` +
  `Synchronizable`, když synchronizovatelný nejde uložit, tak místní),
  datum vypršení podpisu z `embedded.mobileprovision`.
- `LocalNotifications.swift` - upozornění s akcemi. NETRIVIÁLNÍ
  ROZHODNUTÍ: odpovědi (i akce, kvůli které iOS appku spustí na pozadí)
  jdou do fronty v UserDefaults a JS si je vyzvedne (`drainNotification
  Responses`) - stejný vzor jako fronta CLVisit. Delegate nastavuje
  `DochazkaNotificationsSubscriber` (AppDelegate subscriber) hned při
  startu procesu, jinak by se odpověď při studeném startu ztratila. Text
  tlačítek je u iOS součástí kategorie -> každé upozornění s textem
  "Zapsat: Bagr 7,5 h" má vlastní kategorii (všechny v UserDefaults).
- `MapSnapshot.swift` - snímek Apple Maps s trasou pro PDF (bez internetu
  chyba -> trasa v SVG bez podkladu).
- Místní soubory: dočasné cesty, nahrazení souboru DB při obnově.

### 4.1 Záloha (`lib/backup.ts`, `lib/backupKey.ts`, Nastavení -> Záloha)

- `Dochazka-zaloha-RRRR-MM-DD.dochazka` = šifrovaný snímek celé DB
  (`VACUUM INTO`, včetně nastavení). Automaticky max. 1× denně při startu
  appky i při probuzení polohou (proces na pozadí žije dny -> kontrola i
  po každém zpracování událostí), po chybě nejdřív za hodinu; před každou
  migrací DB `Dochazka-pred-migraci-vN-…` (hook `setPreMigrationHook`,
  rotace je nemaže); "Zálohovat teď".
- Rotace 7 denních / 4 týdenní / 12 měsíčních (`backupsToDelete`, testované).
- Obnovovací klíč: 32 B -> base32 ve skupinách po 4 + QR
  (`DOCHAZKA-KEY:…`), Kopírovat / Sdílet / Tisk; ukáže se při nastavení.
- Obnova: soubor ze složky nebo z Souborů (nový telefon) -> dešifrování
  do dočasné DB -> náhled (období, dny, položky, místa, pobyty) -> záloha
  aktuálního stavu -> zavřít DB, nahradit soubor, `reloadAppAsync`
  (migrace proběhnou při startu). Bez klíče v Klíčence se zeptá na
  obnovovací klíč a uloží ho zpět do Klíčenky. Bookmark složky a klíč
  jsou mimo DB - obnova je nepřepíše. Velikost písma se po obnově
  dorovná z nastavení v DB (`syncFontScaleStorage`).
- Kalendář: na čerstvé instalaci (prázdná DB, bez zálohy) karta "Máš
  zálohu z jiného telefonu? OBNOVIT / Ne, začít znovu".

### 4.2 Stav záznamu (`lib/health.ts`, Nastavení -> Stav záznamu)

Poloha "Vždy", přesná poloha, režim nízké spotřeby, aktualizace na
pozadí, podpis appky (< 2 dny = problém), záloha (nenastavená / složka
nedostupná / > 7 dní), dnes žádná událost polohy (po 3 h časového okna
v pracovní den), upozornění nepovolená (když jsou připomenutí zapnutá).
Proužek v kalendáři (žlutý pozor / červený problém) -> Stav záznamu;
vážné problémy = místní upozornění max. 1× denně na problém.

### 4.3 Připomenutí (`lib/reminders.ts`, `lib/stayProposal.ts`, `components/StaySheet.tsx`)

- NETRIVIÁLNÍ ROZHODNUTÍ - "požadovaný stav" upozornění na dnešek se
  spočítá znovu po každém přepočtu pobytů, po zápisu a při startu
  (`evaluateReminders`) a sladí se s naplánovanými (naplánovat /
  přeplánovat / zrušit; stav v `reminder_state`).
- Pobyt = pracovní místo za den (víc pobytů sečteno); zapsaný = zápis s
  `place_id` toho místa v ten den. Nikdy soukromá ani neznámá místa,
  jen v časovém okně, volitelně jen pracovní dny.
- Odjezd (pobyt >= 30 min, upozornění za 10 min, návrat = zrušit), doma
  (jedno upozornění se všemi nezapsanými), večer (jen když něco chybí);
  akce Zapsat (uloží bez otevření appky, `source = 'reminder'`) / Upravit
  v aplikaci (Detail dne `?stay=<místo>` -> okno Zapsat pobyt) /
  Připomenout večer / Dnes nezapisovat.
- Návrh: stroj zamčený pro místo (`place_suggestions`) -> naučený
  (nejčastější z posledních 30 zápisů u místa) -> první výchozí položka
  -> první stroj; hodiny = délka − přestávka, zaokrouhleno (na nejbližší
  krok - v předloze je u 8 h 15 min − 30 min "7,5 h", appka dá 8 h).
- Okno "Zapsat pobyt" přesně podle předlohy (rozměry z HTML, písma a
  barvy z theme): čipy (navržený první, "+ Další"), hodnota s +/− (dá se
  i přepsat), vysvětlení, "<stroj> nabízet pro toto místo" (zamčení),
  ULOŽIT, "Rozdělit na víc strojů". V Detailu dne odkaz "Zapsat pobyt ›"
  u nezapsaného pracovního pobytu.

### 4.4 Výkaz pro šéfa (`lib/report.ts`, Nastavení -> Výkaz pro šéfa)

Období (týden, měsíc, vlastní), místa (zakázky až v etapě 5), volby s
cenami / s mapou tras (PDF; Apple Maps snímek, offline SVG) / podrobně
(pobyty, přejezdy, poznámky) / podpis prstem (`components/SignaturePad
.tsx`, SVG cesta). PDF přes `expo-print`, skutečné XLSX (vlastní zápis
OOXML + `fflate`) a CSV (středník, UTF-8 BOM), Sdílet. Hlavička: logo +
Moje údaje (nová obrazovka místo "Připravujeme"). **Soukromá místa a
jízdy se nikdy nevypíšou; body tras do poloměru + 300 m od soukromých
míst se z mapy ořežou.**

### Migrace v4 (`user_version` 3 -> 4)

`day_work_records.place_id` (+ index), tabulky `place_suggestions` a
`reminder_state`, nové klíče nastavení (připomenutí, Moje údaje). Záloha
`dochazka-zaloha-pred-etapou-4.db` + šifrovaná do složky (když je
nastavená). Ověřeno lokálně z v0 i z v3. (Oprava: název zálohy před
migrací = cílová verze, `…pred-etapou-${from + 1}`.)

### Úpravy po etapě 4 (rozhodnutí uživatele, do stejného buildu s opravami z terénu)

- **Směr zaokrouhlení** (Nastavení -> Zápisy, jen když je zaokrouhlení
  zapnuté): nejbližší (výchozí) / dolů / nahoru - `applyRounding(hours,
  settings)` platí všude (číselník, návrh z pobytů, okno Zapsat pobyt,
  připomenutí); vysvětlení "zaokrouhleno dolů na 0,5 h". Tolerance proti
  chybám plovoucí čárky (7,5000001 h nahoru = 7,5 h).
- **Připomenutí i pro neznámá místa** - až od pobytu 60 min (zvlášť
  nastavitelné, `reminderUnknownMinStayMinutes`), neznámé pobyty do
  300 m = jedno místo, název "Neznámé místo · u <obec>" (geokódování při
  plánování, bez sítě jen "Neznámé místo"). Akce: Zapsat (položka bez
  místa, pobyt se označí `written`) / **Uložit jako pracovní místo**
  (otevře uložení místa s návrhem názvu "Stavba <obec>", pak přepočet
  pobytů) / Připomenout večer / Dnes nezapisovat. iOS ukáže max. 4 akce,
  proto u neznámého místa místo "Upravit v aplikaci".

### Opravy po terénním testu etapy 3 (5. 10.)

Deník `private/denik-2026-10-05.txt`. Fungovalo: start GPS z probuzení
na pozadí (zpoždění 32 s / 1 min 25 s), trasy, žádné duplicity ani
bouře geofence. V deníku nebyly záznamy ZÁLOHA -> etapa 4 ještě nebyla
nainstalovaná.

1. **Km podhodnocené o 15-18 %** (16 bodů na 25 km - úsporná kvalita
   ~100 m + `pausesUpdatesAutomatically`): GPS během jízdy dostává
   všechny aktualizace (`distanceInterval` 0, bez pozastavení), ukládá
   bod po 25 m (přesná, BestForNavigation) / 50 m (úsporná, High),
   nejpozději každou minutu. **Dopočet po silnici** (MKDirections,
   automobil; nativní `roadDistance`): mezery mezi body > 300 m, začátek
   a konec od 100 m, bez bodů celý přejezd; silnice nikdy kratší než
   vzdušná čára, objížďka > 2,5× se nebere. Původní GPS hodnota zůstává
   (`distance_m`), výsledek `road_distance_m` + rozpad `road_note`. Bez
   sítě `road_status = 'pending'` ("dopočítává se"), zkusí se při
   dalším probuzení. Km = ruční ?? silnice ?? GPS.
2. **GPS běžela 21 min po příjezdu**: konec jízdy po ~5 min stání
   (poloha do 100 m, rychlost < 7 km/h). Stav pohybu v paměti, do DB jen s
   uloženým bodem (úloha se volá ~1× za sekundu).
3. **KONEC JÍZDY vs PŘEJEZD**: KONEC = body za dobu sledování, GPS úsek
   bez dopočtu (výslovně napsáno); PŘEJEZD se zapíše až po dopočtu po
   silnici s rozpadem "GPS body X + začátek/mezery/konec po silnici".
4. **Geofence nového místa až při otevření appky**: po uložení / úpravě
   / smazání místa vždy nová registrace (`force`), výsledek do deníku
   (GEOFENCE REGISTRACE / chyba) + dorovnání při každém otevření appky.
5. `kCLErrorDomain Code=0` (poloha zatím neznámá) se ignoruje.
6. Hodiny nikdy se dvěma desetinnými místy: "8 h 43 min" (kalendář
   "8:43 h"), celé a půlhodiny "8 h" / "8,5 h".
7. Deník: PŘIPOMENUTÍ naplánováno / přeplánováno / doručeno / zrušeno
   (důvod: pobyt zapsán, návrat na místo, Dnes nezapisovat, vypnuto),
   akce z upozornění (už bylo), ZÁLOHA OK/SELHALA (už bylo).

Migrace v5 (`trips.road_distance_m`, `road_status`, `road_note`) - stávající
přejezdy se po instalaci dopočítají po silnici. Záloha před migrací
`dochazka-zaloha-pred-opravami-etapy-3.db`.

### Etapa 4 - co testovat

1. **Záloha:** Nastavení -> Záloha -> VYBRAT SLOŽKU (iCloud Drive ->
   nová složka Docházka) -> obnovovací klíč ULOŽIT (Hesla/tisk) -> v
   Souborech se objeví `Dochazka-zaloha-…dochazka`. Další den: v deníku
   ZÁLOHA OK - **hlavně "na pozadí"** (probuzení polohou) - a soubor s
   novým datem. Pokud SELHALA, pošli export deníku.
2. **Obnova (opatrně):** Obnovit u dnešní zálohy -> náhled sedí ->
   Nahradit -> appka se znovu načte a data jsou stejná. (Před obnovou se
   udělá záloha `Dochazka-pred-migraci-pred-obnovou-…`.)
3. **Stav záznamu:** vypni na chvíli "Vždy" / zapni úsporný režim ->
   proužek v kalendáři a položka v Stavu záznamu; podpis appky ukazuje
   datum vypršení.
4. **Připomenutí:** Zápisy -> Připomenutí zapnout (povolit upozornění).
   Odjeď ze stavby po > 30 min -> za 10 min upozornění s návrhem;
   podržet -> "Zapsat: …" (zápis vznikne bez otevření appky) / Upravit
   v aplikaci (otevře okno Zapsat pobyt) / Připomenout večer / Dnes
   nezapisovat. Vrátit se na stavbu do 10 min = upozornění nepřijde.
   Doma: souhrn nezapsaných. Večer: souhrn jen když něco chybí.
5. **Zapsat pobyt** (Detail dne -> "Zapsat pobyt ›"): čipy, +/−,
   zamknout stroj pro místo, rozdělit na víc strojů.
6. **Výkaz:** Moje údaje vyplnit -> Výkaz -> Minulý měsíc -> PDF (s
   cenami, s mapou, podrobně, podpis) -> Sdílet; XLSX otevřít v
   Excelu/Numbers. Ověř, že domov a soukromé jízdy ve výkazu nejsou.

## Etapa 3 - přejezdy, trasy, kilometry, mapa

### Záznam trasy (`lib/tripTracking.ts`)

- Samostatný úkol `dochazka-trip-task` (`startLocationUpdatesAsync`,
  `AutomotiveNavigation`, `pausesUpdatesAutomatically`). Kvalita:
  **přesná** = `Accuracy.High` (~10 m) + bod po 50 m; **úsporná** =
  `Accuracy.Balanced` (~100 m, spíš Wi-Fi/BTS) + bod po 100 m.
- **NETRIVIÁLNÍ ROZHODNUTÍ - start/konec ze STAVU POBYTŮ** po každém
  přepočtu (`evaluateTripSession`): poslední pobyt právě skončil (CLVisit
  odjezd, výstup z geofence nebo významná změna > 1 km - co přijde
  dřív; CLVisit odjezd chodí se zpožděním) = zapnout GPS; začal nový
  pobyt = vypnout. Dále vypnutí po ~10 min stání (body do 100 m) a
  pojistka 4 h. Odjezd starší než 30 min sledování nespustí; po konci
  sledování se pro stejný pobyt znovu nezapne (`trip_handled_departure`).
- Jen úsporný režim. V průběžném GPS běží stejně - jeho body se ukládají
  i jako body trasy (hrubé, interval 5-10 min).
- Body: `route_points` (přesnost > 100 m a skoky > 200 km/h se zahodí
  už při příjmu i znovu při výpočtu).

### Přejezdy (`lib/tripPlan.ts` čistě, `lib/trips.ts` s DB)

- **NETRIVIÁLNÍ ROZHODNUTÍ - přejezd je vlastní trvalý řádek** (`trips`),
  odvozený z mezer mezi pobyty na RŮZNÝCH místech a po každém přepočtu
  pobytů SLADĚNÝ podle časového překryvu (`matchTrips`) - pobyty mění
  ID, přejezd ne; ruční úpravy, body a vazba na položku práce přežijí.
  Ručně smazaný zůstane smazaný; zaniklý (pobyty se sloučily) se měkce
  smaže (`deleted_by = 'rebuild'`).
- Délka: místo odjezdu -> body (okno přejezdu ± 2 min) -> místo
  příjezdu (úsek k 1. bodu vzdušnou čarou - GPS startuje pozdě). Méně
  než 2 body = **odhad** (vzdušná × 1,3). Pod `minTripMeters` (300 m)
  se přejezd nepočítá (v průběhu dne zůstane "Přejezd · X min" bez km).
- Km přejezdu = `km_override` ?? vypočtené. Soukromá jízda se nepočítá
  do pracovních km (hlavička dne, NAJETO KM v kalendáři - podle dne
  začátku přejezdu; NAJETO KM je teď z přejezdů, ne z položek v km).
- **Ladicí deník:** START JÍZDY (důvod, odjezd, kvalita, baterie),
  KONEC JÍZDY (důvod, počet bodů, km, **zpoždění startu GPS** = 1. bod -
  odjezd; bez bodů důvod), PŘEJEZD po dokončení (km, odhad ano/ne +
  důvod, body, zpoždění). Důvody chybějících bodů: start GPS selhal (text
  chyby), GPS nedodala body, záznam tras vypnutý, průběžný režim,
  přejezd z doby před etapou 3.

### UI

- **Mapa** (`components/DayMap.tsx`, `react-native-maps`, Apple Maps
  `mutedStandard` + dark, 200 px, klepnutí = celá obrazovka): trasy
  žlutě (soukromé šedě), zastávky žluté čtverečky s číslem, soukromá
  místa šedě s domkem. Výběr místa v Uložených místech zůstal na
  `expo-maps` (přepisovat ho nemělo smysl).
- **Průběh dne:** klepnutí na řádek = zvýraznění a přiblížení na mapě;
  "upravit" = úprava (pobyt: časy - DŘÍV to bylo klepnutím na řádek;
  přejezd: `components/TripSheet.tsx`).
- **TripSheet:** ruční km (+ vrátit vypočtené), soukromá jízda, vozidlo
  (výchozí = 1. stroj s výchozí jednotkou Kč/km, jinak 1. s Kč/km),
  "PŘIDAT KM DO PRÁCE A STROJŮ" (položka v km, `source = 'trip'`, sazba
  a příplatek v okamžiku zápisu; volitelně součet všech pracovních
  přejezdů dne se stejným vozidlem, které ještě v práci nejsou), přejezd
  si pamatuje `work_record_id` (po smazání položky jde přidat znovu),
  "Zahodit trasu" (body `trip_id = -1` -> odhad), smazat přejezd.
- **Nastavení -> Poloha a trasy:** Zaznamenávat trasy jízd, kvalita,
  minimální přejezd (změna -> přepočet posledních 3 dnů).

### Etapa 3 - co testovat v terénu

Instalace přes Sideloadly jako dřív, appku NEMAŽ (migrace v3 + záloha
při prvním startu). Režim **Úsporný**, Poloha a trasy -> Zaznamenávat
trasy jízd ZAP; ladicí deník zapnutý.

1. **Ikona a start:** nová ikona DO; po spuštění značka na tmavém
   splashi -> animace (helma, kruh, ručičky, CHÁZKA) -> kalendář.
   Otevření appky probuzené polohou na pozadí = bez animace. S iOS
   "Omezit pohyb" jen statické logo.
2. **Minulé dny:** 2.-4. 10. mají přejezdy s "≈ km" (odhad), v deníku
   "přejezd z doby před etapou 3".
3. **Jízda (hlavní test):** odjeď z uloženého místa, jeď aspoň pár km,
   přijeď na jiné místo. V deníku: START JÍZDY (důvod, odjezd), KONEC
   JÍZDY (body, km, **zpoždění startu GPS**), PŘEJEZD (km, odhad ne).
   V detailu dne "Přejezd · X km · Y min" a žlutá trasa na mapě.
   Porovnej km s tachometrem / mapou.
4. **Krátká zastávka bez uloženého místa** (benzínka > 10 min) - nesmí
   rozbít přejezd; stání ~10 min vypne GPS (KONEC JÍZDY "stání 10 min").
5. **Selhání:** když START JÍZDY chybí nebo KONEC hlásí "žádné body",
   přejezd musí být odhad s důvodem v deníku - pošli export.
6. **Mapa:** klepnutí na pobyt/přejezd v seznamu zvýrazní a přiblíží;
   klepnutí na mapu = celá obrazovka; soukromá místa šedě s domkem.
7. **Přejezd -> upravit:** ruční km, soukromá jízda (zmizí z km dne i
   NAJETO KM), vozidlo, PŘIDAT KM DO PRÁCE A STROJŮ (položka v km se
   sazbou + příplatek o víkendu), součet přejezdů dne, Zahodit trasu,
   Smazat.
8. **Kvalita trasy** úsporná vs. přesná - porovnej trasu na mapě a
   spotřebu.
9. **Baterie:** zapiš si % ráno a večer + kolik jsi jel; v deníku je
   baterie u START/KONEC JÍZDY. Odhad: mimo jízdu beze změny (~7 %/den),
   jízda úsporná ~3-5 %/h, přesná ~6-10 %/h.

### Migrace v3 (`user_version` 2 -> 3)

Záloha `dochazka-zaloha-pred-etapou-3.db` (stejně jako u opravy 2).
Tabulky `trips` a `route_points`, sloupec `day_work_records.trip_id`,
nové klíče nastavení. Minulé přejezdy (mezery mezi už uloženými
pobyty) se doplní jako odhad (`trips_backfill_pending` ->
`finishLegacyVisitMigrationIfNeeded`), v deníku "přejezd z doby před
etapou 3". `location_points` se nepřevádějí. Ověřeno lokálně
(`private/migration-test.ts`) z v0 i z v2: 4 přejezdy 2.-4. 10. jako
odhad (~9,7 a ~14,8 km), pobyty beze změny, druhý start nic nemění.

### Baterie (odhad, ověří terén)

Mimo jízdu beze změny (CLVisit + geofence). Během jízdy GPS: úsporná
~3-5 %/h jízdy, přesná ~6-10 %/h. Baterie se zapisuje u START/KONEC
JÍZDY - z exportu deníku jde spotřeba na jízdu změřit.

## Ikona, logo a úvodní animace (s etapou 3)

- Zdroje `assets/brand/` (`mark.svg` - souřadnice přesně podle zadání,
  `icon.svg` - pozadí #131311, značka vycentrovaná podle spočteného
  ohraničení (střed 54,08/52,54, šířka 95,8, měřítko 0,75), `splash.svg`,
  `logo.svg`). PNG: `npm i --no-save sharp && node
  scripts/generate-brand.mjs` -> `assets/images/icon.png` (1024, bez
  průhlednosti), `splash-icon.png`, `favicon.png`.
- `components/Logo.tsx` (react-native-svg, Barlow Condensed ExtraBold
  800 - načítá se v `app/_layout.tsx`). **Rozhodnutí: logo jen na úvodní
  obrazovce** - v kalendáři by se s šipkami a názvem měsíce tlačilo.
- `components/IntroAnimation.tsx` (~2,5 s podle zadání). NETRIVIÁLNÍ
  ROZHODNUTÍ - části loga jsou samostatné vrstvy (vlastní `<Svg>`),
  rotace/měřítko přes `Animated.View` s `transformOrigin` v pivotu
  (helma 30/50, hodiny 72/52); kruh přes animovaný `strokeDashoffset`
  (od vrchu - kruh otočený -90°); text v ořezovém okně od středu hodin.
  Nativní splash (značka na #131311) zmizí hned po fontech, animace
  běží souběžně s DB/migracemi; fade až po doběhnutí animace A načtení
  dat. Animace je v kořeni stromu pořád na stejném místě (dokončení DB
  ji nepřemountuje). Start na pozadí (`AppState` 'background' při
  startu procesu) = bez animace. Reduce Motion = statické logo + fade.

## Oprava 2 - po terénním testu etapy 2

Zadání je v `ZADANI_OPRAVY_2.md` - **jen lokálně, v `.gitignore`**
(obsahuje ladicí deník se souřadnicemi). Postup po skupinách A-F.

### SOUKROMÍ - repozitář je veřejný

- `.gitignore`: `ZADANI_OPRAVY*.md`, `private/`, `*.db*`, exporty
  ladicího deníku. Do repozitáře NIKDY souřadnice, názvy míst, exporty
  deníku ani zálohy databáze. Historie commitů zkontrolována (4. 10.) -
  jediné souřadnice jsou obecný střed Prahy (výchozí bod mapy).
- `private/` (lokálně): `denik-2026-10-04.txt` (deník z telefonu),
  `replay-test.ts` (přehrání deníku, `npm run test:replay`),
  `migration-test.ts` (migrace na napodobené staré DB přes `node:sqlite`,
  `npx tsc -p private/tsconfig.test.json && TZ=Europe/Prague
  TEST_DB_DIR=<dočasná složka> node private/run-migration-test.js`).
- `scripts/test-visit-engine.ts` (v repu, `npm run test:engine`) má jen
  SMYŠLENÉ souřadnice kolem 0,0.

### Skupina A - poloha a pobyty (HOTOVO)

**Příčiny chyb z deníku:**
1. Duplicitní CLVisit (2-4×): Swift modul uložil událost do fronty
   a zároveň ji poslal živě; JS ji zpracoval živě, ale z fronty se
   nesmazala -> při dalším startu znovu. Baterie se četla až při
   zpracování, proto různá % u téže události.
2. Bouře geofence: `startGeofencingAsync` se volal při každém startu
   appky i každé significant change; iOS po registraci hlásí stav všech
   oblastí a to se bralo jako příjezd/odjezd.
3. Časové okno podle času ZPRACOVÁNÍ; sobotní odjezd padl mimo okno
   (Po-Pá) a zahodil se -> páteční pobyt zůstal otevřený 42 h.
4. Probíhající pobyt v budoucích dnech: dotaz `end_at IS NULL` se
   překrývá s jakýmkoliv dnem.
5. Smíchané formáty času (CLVisit v UTC `...Z`, ruční úpravy v místním
   čase bez zóny) + textové porovnání v SQL -> posun o 2 h.
6. **`useFocusEffect(() => load())` bez `useCallback`** na 8 obrazovkách
   -> `load` po KAŽDÉM překreslení: přepisoval rozepsaná pole (časové
   okno, délka dne, poznámka "nejdou změnit") a souběžně vkládal výchozí
   položky dne (Osobák 2×). Opraveno všude.

**NETRIVIÁLNÍ ROZHODNUTÍ - pobyty se přepočítávají z událostí.**
Nová tabulka `location_events` (každá událost JEDNOU - UNIQUE otisk:
typ + čas události [+ místo/souřadnice]). Pobyty (`visits` se source
clvisit/geofence/continuous) jsou odvozená data: po každé nové
události se přepočítají od jejího času (`lib/visits.ts ->
rebuildVisits`) čistou funkcí `lib/visitEngine.ts -> computeVisits`.
Pořadí doručení tím nehraje roli. Trvalé jsou jen ruční zásahy:
upravený pobyt -> `source = 'manual'` (přepočet ho nepřepíše, automatické
se kolem něj oříznou; otevřený ruční pobyt uzavře začátek dalšího),
smazaný -> `deleted_by = 'user'` (přepočet ho nevrátí). Přepočet sahá
max. tam, kde začíná pobyt běžící přes čas nové události (+15 min);
po změně místa / min. délky pobytu se přepočítají poslední 3 dny.
Události se drží 60 dní. Vše, co mění události/pobyty, běží přes
jednu frontu (`runExclusive`) - iOS doručuje víc událostí naráz.

Pravidla v `computeVisits`:
- hlavní zdroj CLVisit; geofence vstup = rychlejší příjezd (vstup do 5
  min po CLVisit odjezdu ze stejného místa se ignoruje), geofence výstup
  = záloha odjezdu (pozdější CLVisit odjezd ho zpřesní); significant
  change > 1 km za hranicí místa = důkaz odjezdu
- jen jeden otevřený pobyt; nový příjezd uzavře předchozí
- duplicity (stejný typ + sekunda) se zahodí
- CLVisit se k místu přiřadí i kus za poloměrem (tolerance +200 m -
  souřadnice CLVisit jsou "těžiště" s přesností desítek-stovek m;
  v deníku byl příjezd ~255 m od středu místa)
- odjezd bez příjezdu (sledování začalo, když už jsem na místě byl) ->
  pobyt s **neznámým začátkem** (`start_uncertain`, zobrazí se "?-20:23",
  do návrhu hodin se nepočítá)
- stejné místo do 15 min -> sloučit; krátké pobyty (< min. délky) pryč
- dvě "neznámá místa" do 300 m = totéž místo

**Nativní modul:** fronta je JEDINÁ cesta do JS - živá událost jen
spustí `drainPendingEvents()`; fronta je za zámkem (`NSLock`), k
události se přidává `receivedAt`.

**Geofence:** registrace jen při změně sady míst (otisk v
`settings` jako `internal.geofence_signature`), hlášení do 15 s po
registraci se ignorují (v deníku "úvodní stav po registraci, ignorováno").

**NETRIVIÁLNÍ ROZHODNUTÍ - časové okno už nefiltruje pobyty.**
Vyhodnocuje se podle času události a určuje (1) kdy průběžný režim
sbírá body (jinde se body vůbec nezapisují) a (2) jaká část pobytů se
počítá do "NAVRHNOUT Z POBYTŮ" (jen pracovní a neznámá místa, jen úsek
v tom dni, jen v okně a ve vybraných dnech). Příjezdy/odjezdy se
zaznamenávají vždy - iOS je dodá stejně (baterie navíc 0) a zahozený
odjezd mimo okno byl příčinou neuzavřených pobytů. Očekávaný výsledek
rekonstrukce ze zadání (pátek 20:34, sobota, neděle) to ostatně
předpokládá.

**Ladicí deník:** zapisují se jen NOVÉ události (duplicity ne), čas =
čas události; baterie k času události, u událostí doručených > 2 min
později "· doručeno později" + čas a baterie doručení zvlášť
(`debug_log.delivered_at/delivered_battery`).

**Průběh dne** (`lib/dayTimeline.ts`): pobyt přes půlnoc jen v rozsahu
dne (0:00 / 24:00), probíhající končí "teď" a v budoucích dnech se
neukazuje, délka jen za daný den, přejezd jen mezi RŮZNÝMI místy.
Probíhající > 24 h -> červené "Nejistý konec · Doplnit konec" (otevře
úpravu pobytu). Úprava času mění čas v rámci PŮVODNÍHO dne začátku/
konce (pobyt přes půlnoc jde upravit z kteréhokoliv dne), nezměněné
pole zůstane přesně.

**Místa - pracovní / soukromá** (`places.is_private`): domov je vždy
soukromý (hlídá i `lib/db.ts`). Soukromá se nepočítají do návrhu hodin,
v průběhu dne jsou tlumená s ikonou domku, v seznamu míst dvě skupiny.

### Skupina B - zápisy (HOTOVO)

- **B1** délka dne šla změnit až po opravě `useCallback` (viz A, bod 6);
  nově **0 = proměnná pracovní doba** - hodinové položky se
  nepředvyplňují (`defaultHourlyQuantity` vrátí 0), hodiny jen z pobytů
  nebo ručně.
- **B2 NETRIVIÁLNÍ ROZHODNUTÍ - výchozí položky jsou jen NÁVRH.** Nikdy
  se neuloží otevřením dne (`applyDayDefaultsIfNeeded` a `day_initialized`
  pryč). V prázdném dni se nabídnou v panelu "+ Přidat" (box "VÝCHOZÍ
  POLOŽKY" -> "POUŽÍT VÝCHOZÍ"); "+ ZAPSAT DNEŠEK" otevře den rovnou s
  tímhle panelem (`/day/<datum>?add=1`). Ne pro budoucí dny, volitelně
  jen v pracovní dny (`defaultsOnlyWorkdays`, výchozí zapnuto - bez
  víkendů a svátků). Pojistka proti dvojímu uložení: před uložením se
  ověří, že den je pořád prázdný.
- Položky mají `source` (manual / default / suggestion).

### Skupina C - stroje, sazby, příplatky (HOTOVO)

- **C1** stroj má `rate_hour_kc`, `rate_day_kc`, `rate_km_kc` +
  `default_unit`; položka dne má `unit`, `rate_kc` a `surcharge_pct` -
  **snímek v okamžiku zápisu** (pozdější změna ceníku staré dny nemění).
  Při zápisu jde jednotku přepnout (h / den / km), číselník se pak ptá
  na hodiny / dny / km (krok: nastavení / 0,5 / 10). Při úpravě položky
  a změně jednotky se vezme sazba nové jednotky z aktuálního ceníku,
  uložený příplatek zůstává. Původní `rate_type`/`rate_kc` u kategorie
  se dál plní podle výchozí jednotky (CHECK jen hourly/daily), nic na
  nich nestojí. Kalendář: "NAJETO KM" = součet položek v km.
- **C2** výchozí víkend % a svátek % v Nastavení -> Zápisy (výchozí 0);
  u stroje vlastní % (`weekend_pct`/`holiday_pct`, NULL = výchozí, 0 =
  bez příplatku), zobrazení "Víkend: výchozí (25 %)" / "Víkend: 40 %
  (vlastní)". Svátek o víkendu = součet. Platí i pro km. Detail dne:
  "Bagr · 5 h · 850 Kč/h · +25 %", částka už s příplatkem.
- **C3** `BottomSheetModal`: klepnutí kamkoliv do karty zavře klávesnici
  (dřív vnitřní onPress nedělal nic), klepnutí mimo kartu při otevřené
  klávesnici zavře jen klávesnici (ne okno - rozepsané se neztratí).
  Hodnota se uloží při ztrátě fokusu (onBlur). Panel stroje se roluje.
  Ostatní editační obrazovky jsou ScrollView/FlatList, kde klepnutí mimo
  pole klávesnici zavírá samo.

### Skupina D - kalendář a detail dne (HOTOVO)

- **D1** `lib/holidays.ts` - státní a ostatní svátky ČR (zákon
  245/2000 Sb.), Velký pátek (od 2016) a Velikonoční pondělí z data
  Velikonoc pro každý rok. Kalendář: víkend tlumeně, svátek červeně +
  proužek; Detail dne: štítek "Státní svátek · název" / "Víkend".
- **D2** pryč "UPRAVIT"; "+ Přidat" -> nabídka strojů -> hned číselník +
  přepínač jednotky -> OK = uloženo; klepnutí na položku -> úprava +
  Smazat (`components/WorkItemSheet.tsx`). "NAVRHNOUT Z POBYTŮ" otevře
  stejný panel s navrženými hodinami.
- **D3** poznámka - příčina byla `useFocusEffect` bez `useCallback`
  (každé písmeno přepsal `load`); ukládá se při ztrátě fokusu a pro
  jistotu i při odchodu zpět.

### Skupina E - aplikace (HOTOVO)

- Hmatová odezva úplně pryč (nastavení, `lib/haptics.ts`, balíček
  `expo-haptics`).
- **Velikost písma SKUTEČNĚ funguje** - NETRIVIÁLNÍ ROZHODNUTÍ: styly
  vznikají při načtení modulů (`StyleSheet.create`), takže měřítko se
  čte SYNCHRONNĚ při startu z `expo-sqlite/kv-store` (klíč
  `dochazka.fontScale`, zapisuje ho Nastavení -> Aplikace vedle hlavní
  DB) a všechna `fontSize` v appce jdou přes `fs()` z `theme.ts`
  ("Větší" = ×1,18). Po přepnutí se appka sama znovu načte
  (`reloadAppAsync` z `expo`).

### Skupina F - názvy míst (HOTOVO)

- `lib/geocode.ts` - nejbližší obec přes `Location.reverseGeocodeAsync`
  (Apple, zdarma), **až při zobrazení/exportu** deníku a v průběhu dne
  (ne při záznamu), cache `geocode_cache` podle souřadnic zaokrouhlených
  na ~100 m, max. 25 nových dotazů na jedno otevření (limit Apple).
  Bez sítě zůstanou souřadnice, obec se doplní příště.
- Deník: "50.08755,14.42139 · u Prahy" (i v exportu); průběh dne:
  "Neznámé místo · u Obce".
- NETRIVIÁLNÍ ROZHODNUTÍ - 2. pád ("u Tábora") podle nejčastějších
  koncovek (-ov/-ín/-ice/-ek/-ec/-ň/-a/-o...); víceslovné názvy se
  neskloňují ("· Karlovy Vary"). U méně obvyklých jmen může tvar
  vyjít nepřesně (např. "u Mosta").

### Migrace v1 (`PRAGMA user_version` 0 -> 1)

Číslované migrace přes `user_version` (`lib/db.ts ->
runVersionedMigrations`), každá jednou. Před první čekající migrací na
existující DB **záloha** `dochazka-zaloha-pred-opravami-2.db` (VACUUM
INTO, vedle `dochazka.db`; existující záloha se nepřepisuje, výsledek v
`settings.internal.backup_before_fixes_2`).

v1: nové sloupce (`visits.start_uncertain/deleted_by`,
`places.is_private` z `is_home`, `debug_log.delivered_at/
delivered_battery`), tabulky `location_events` a `geocode_cache`, časy
pobytů na UTC ISO, **přehrání CLVisit událostí z ladicího deníku** do
`location_events` (duplicity zmizí otiskem), staré automatické pobyty
z doby před deníkem -> umělé události příjezd/odjezd. Při startu pak
`finishLegacyVisitMigrationIfNeeded()` (ještě před UI): staré
automatické pobyty `is_deleted = 1, deleted_by = 'migration'`, nové z
přepočtu všech událostí. Ruční pobyty se nemění.

Ověřeno lokálně (`private/migration-test.ts`, napodobená DB s deníkem
z telefonu a poškozenými pobyty) - výsledek přesně podle zadání:
- Pá 2. 10.: místo #2 ?-20:23, přejezd 11 min, domov 20:34-24:00
- So 3. 10.: domov 0:00-6:49, přejezd, neznámé místo 7:06-16:50,
  přejezd, domov 17:08-24:00
- Ne 4. 10.: domov 0:00-14:32, přejezd 11 min, místo #2 14:43-probíhá
- záloha obsahuje všechna původní data, druhý start nic nezmění.

### Migrace v2 (`user_version` 1 -> 2) - skupiny B a C

Sloupce sazeb u `work_categories` (naplní se z `rate_type`/`rate_kc`),
`unit`/`rate_kc`/`surcharge_pct`/`source` u `day_work_records` (jednotka
a sazba podle kategorie, příplatek 0, source manual), tabulka
`day_work_records_removed`. **Úklid B2** (podle odpovědi na zadání): do
`day_work_records_removed` se PŘESUNOU (ne smažou) položky výchozího
stroje s výchozím množstvím od 2. 10. 2026 (`reason = 'auto_default'`) a
přesné duplicity (stejný den + stroj + množství, `reason = 'duplicate'`).
Ověřeno lokálně: 7× "Osobák 8 h" (i zdvojené, budoucí dny, neděle) pryč,
jiné položky a položky před 2. 10. zůstaly.

Pozor: přiřazení příjezdu k místu #2 vyžaduje poloměr místa aspoň
~60 m (CLVisit hlásil bod ~255 m od středu, tolerance je poloměr +
200 m). Při poloměru 50 m by se ukázalo "Neznámé místo".

### Co otestovat v telefonu (oprava 2)

Instalace jako dřív (Sideloadly, stejné Bundle ID -> data zůstanou).
**Appku před instalací NEMAŽ.** Při prvním spuštění proběhnou migrace
(záloha DB + přepočet pobytů) - start může trvat o chvilku déle.

1. **Pobyty 2.-4. 10.** (Detail dne): Pá - místo #2 "?–20:23", přejezd,
   domov 20:34–24:00; So - domov 0:00–6:49, přejezd, "Neznámé místo ·
   u <obec>" 7:06–16:50, přejezd, domov 17:08–24:00; Ne - domov
   0:00–14:32, přejezd, místo #2 14:43–… Domov tlumeně s ikonou domku.
   5. 10. a dál nic "probíhá". (Pokud by Pá/Ne místo #2 vyšlo jako
   "Neznámé místo", má místo poloměr pod ~60 m - zvětšit a pobyt se
   přepočítá.)
2. **Osobák 8 h** zmizel ze všech dnů od 2. 10. (i 9. a 25. 10.).
3. **Nový den**: otevření dne nic neuloží; "+ ZAPSAT DNEŠEK" / "+ Přidat"
   nabídne "VÝCHOZÍ POLOŽKY" (jen pracovní den, ne budoucí) - uloží se
   až "POUŽÍT VÝCHOZÍ".
4. **+ Přidat** -> stroj -> číselník + Hodiny/Dny/Km -> OK. Klepnutí na
   položku -> úprava / Smazat.
5. **Stroje a kategorie**: tři sazby, výchozí jednotka, příplatky
   (prázdné = výchozí). Klávesnice u ceny se zavře klepnutím kamkoliv do
   panelu, hodnota zůstane.
6. **Zápisy**: délka dne jde změnit (i na 0), výchozí příplatky víkend/
   svátek; v sobotu/neděli/svátek u položky "+X %".
7. **Kalendář**: víkendy tlumeně, svátky červeně (28. 10., 17. 11.,
   Vánoce); v detailu svátku jeho název.
8. **Poznámka ke dni**: jde psát, uloží se.
9. **Poloha a trasy**: časové okno jde změnit.
10. **Aplikace**: žádná hmatová odezva; "Větší" písmo -> appka se znovu
    načte a písmo je větší všude.
11. **Ladicí deník** (večer): žádné duplicitní PŘÍJEZD/ODJEZD, po startu
    appky jen jedno "úvodní stav po registraci, ignorováno" na místo (a
    jen když se změnila místa), body jen v průběžném režimu a v okně;
    u souřadnic "· u <obec>"; pozdě doručené "· doručeno později" +
    baterie doručení zvlášť. Export mi pošli jako dřív.

## DŮLEŽITÉ - co jsem NEMOHL ověřit sám (ČÁST B)

Nemám Mac ani iPhone - CLVisit/geofencing/background sledování se
nedá odzkoušet z WSL. Co jsem udělal pro co největší jistotu:
- TypeScript/JS strana: typecheck + lint bez chyby, JS bundle se
  úspěšně sestavil (Metro).
- Swift strana nativního modulu: NEMŮŽU lokálně zkompilovat (žádný
  Xcode) - jediný skutečný test je `xcodebuild` na GitHub Actions
  (macOS runner), což je přesně to, co se teď pustilo (viz níž).
- Co zbývá a může ověřit jen SKUTEČNÉ zařízení v terénu: jestli CLVisit
  opravdu vzbudí appku po zavření, jestli geofence enter/exit chodí
  spolehlivě, přesnost GPS v průběžném režimu. Na tohle slouží ladicí
  deník (ČÁST B bod 9) - exportuj ho mi, kdybys narazil na něco
  podezřelého.

## Test v terénu - co teď udělat a na co se dívat

Build je ověřený (viz Stav výše), appka je ke stažení jako nový `.ipa`
(návod na instalaci/aktualizaci přes Sideloadly níž v sekci "Jak appku
nainstalovat" - stejný postup, jen stáhni novou verzi z posledního
běhu Actions, run ID 37043119315).

### Co nastavit RÁNO (jednou, pak už to běží samo)

1. Otevři appku → **Nastavení → Poloha a trasy**.
2. Zapni **"Zaznamenávat trasy"**. Appka se zeptá na oprávnění k
   poloze - potvrď nejdřív "Při používání", pak až se appka zeptá
   znovu (nebo přes vyskakující červené upozornění v tomhle
   nastavení), potvrď i **"Vždy"** - bez něj appka nebude sledovat
   polohu, když ji zavřeš.
3. Zvol **režim**: pro běžný pracovní den dej **"Úsporný"** (šetří
   baterii, používá CLVisit/geofencing) - "Průběžný" je spíš na
   testování přesnosti, víc žere baterii.
4. Nastav **dny a časové okno** (např. Po-Pá, 6:00-19:00) - mimo tohle
   okno appka nic nezaznamená.
5. V **Nastavení → Aplikace** zapni **"Ladicí deník"** (pro první
   týdny testování - pak se může vypnout).
6. Přidej aspoň pár **Uložených míst** (Nastavení → Poloha a trasy →
   Uložená místa) - hlavně "Domov" a stavby, kde se dnes bude
   pracovat, přes "Zde jsem teď" nebo výběrem na mapě.
7. Appku pak klidně zavři (nebo i vypni telefon ze zámku) - sledování
   běží na pozadí.

### Co kontrolovat VEČER v Ladicím deníku

Nastavení → Aplikace → Zobrazit ladicí deník:

- **Objevily se vůbec nějaké záznamy?** Pokud je deník prázdný celý
  den, sledování na pozadí nefunguje (nejpravděpodobnější příčina:
  chybí oprávnění "Vždy", nebo appku mezitím někdo z telefonu
  odstranil/restartoval telefon bez dalšího spuštění appky).
- **Jsou tam příjezdy/odjezdy (CLVisit) k uloženým místům**, odpovídá
  jejich čas realitě (kdy jsi skutečně přijel/odjel)?
- **Odpovídá úroveň baterie u jednotlivých záznamů realitě** (orientačně,
  jestli sledování nezabíjí baterii nepřiměřeně rychle)?
- Jde appka po probuzení z pozadí (po "app wake" záznamu) normálně
  otevřít a reaguje?
- Pak v **Detailu dne** (ten konkrétní den) zkontroluj sekci
  **"PRŮBĚH DNE"** - jsou tam skutečné pobyty se správnými časy? Pokud
  ano, zkus tlačítko **"NAVRHNOUT Z POBYTŮ"** a porovnej navržený čas
  se skutečně odpracovanými hodinami.
- Kdyby něco vypadalo podezřele (chybí záznamy, špatné časy, appka
  padá), použij v Ladicím deníku **export** (ikona/tlačítko export) a
  pošli mi ten exportovaný soubor - z toho poznám, co se dělo.

Klidně to zkoušej i víc dní za sebou, než budeš appce věřit natolik,
že deník vypneš a začneš appce důvěřovat jako hlavnímu nástroji pro
evidenci docházky.

## ČÁST B - záznam míst (datový model a rozhodnutí)

### Nativní modul `modules/visit-monitor` (Expo Modules API, Swift)

`expo-location` nemá CLVisit ani "significant location changes" jako
samostatnou věc - proto malý lokální modul (`npx create-expo-module
--local`), jen 2 funkce párů (start/stop) + `drainPendingEvents`.

NETRIVIÁLNÍ ROZHODNUTÍ - "store-and-forward" fronta přes UserDefaults
(`ios/VisitMonitorModule.swift`): když iOS vzbudí appku na pozadí kvůli
CLVisit, JS bridge běží chvilku, než se stihnou zaregistrovat listenery
(`app/_layout.tsx` -> `initLocationTracking()`). Aby se v tom okně
nic neztratilo, KAŽDÁ událost se nejdřív uloží do UserDefaults a
TEPRVE POTOM zkusí poslat živě. JS si při startu zavolá
`drainPendingEvents()` a frontu vyprázdní - i to, co `sendEvent`
nestihl nikam doručit.

NETRIVIÁLNÍ ROZHODNUTÍ - žádné `nil`/`Any?` v datech pro UserDefaults:
plist serializace (na čem UserDefaults stojí) neumí Swift `nil` -
CLVisit reportuje `Date.distantPast`/`distantFuture` pro "neznámé
datum", převádí se na prázdný string `""`, ne na `nil` (viz
`modules/visit-monitor/src/VisitMonitor.types.ts`).

`OnCreate` (spustí se při KAŽDÉM startu JS runtime, i na pozadí) znovu
zapne monitoring podle vlajky v UserDefaults - `CLLocationManager`
samotný si mezi restarty procesu pamatuje, že má sledovat, ale
`delegate` (kam se posílají výsledky) je jen v paměti a musí se
nastavit znovu po každém startu.

### Datový model (`lib/db.ts`, `lib/types.ts`)

- `places` - uložená místa (název, souřadnice, poloměr 50-500m,
  `order_label` pro budoucí fakturaci, `is_home` - vyloučeno z
  "NAVRHNOUT Z POBYTŮ").
- `visits` - pobyty (místo NEBO `unknown_lat/lon` pro "Neznámé místo",
  začátek, konec - `NULL` = probíhá, `source`: clvisit/geofence/
  continuous/manual).
- `location_points` - body z průběžného režimu (prořezáváno po 14 dnech).
- `debug_log` - ladicí deník (prořezáváno po 14 dnech), zapíná/vypíná
  se centrálně v `addDebugLogEntry()` podle `settings.debugLogEnabled`.
- Měkké smazání u `places` (stejný důvod jako `work_categories` -
  staré pobyty by jinak ztratily jméno místa).

### Orchestrace (`lib/locationTracking.ts` + `lib/backgroundTasks.ts`)

Rozdělení do dvou souborů je záměrné: `expo-task-manager`
(geofencing, průběžné updaty) vyžaduje, aby `TaskManager.defineTask`
běžel v GLOBÁLNÍM scope modulu (ne v komponentě) - `backgroundTasks.ts`
proto obsahuje JEN tyhle definice a hned se importuje pro vedlejší
efekt na začátku `app/_layout.tsx`. Samotná logika (`handleVisitEvent`,
`handleGeofenceEvent`, `processContinuousLocationPoint`...) je v
`locationTracking.ts`, odkud ji oba volají.

- **Úsporný režim**: `VisitMonitor.startVisitMonitoring()` +
  `startSignificantLocationMonitoring()` + geofencing na nejbližších
  až 18 uložených místech (`refreshGeofences()`, limit iOS je 20).
  Significant location change přepočítá "nejbližších 18" znovu -
  zadání "obnovuj výběr při významné změně polohy".
- **Průběžný režim**: `Location.startLocationUpdatesAsync` s nízkou
  přesností a intervalem z Nastavení (5-10 min), z každého bodu se
  přímo odvodí pobyt (jsem/nejsem v okruhu nějakého místa) - bez
  CLVisitu, jak zadání chtělo.
- **Krátké pobyty** (< `settings.minStayMinutes`, výchozí 10 min) se
  po zavření hned měkce smažou (`closeVisitAndMaybeDiscard`) - stejná
  funkce na všech 3 cestách (CLVisit/geofence/continuous), ať se
  pravidlo neřeší trojmo.
- **Časové okno** (`isWithinTrackingWindow`) se neřeší vypínáním a
  zapínáním nativního sledování (zbytečně složité), ale filtrováním
  PŘI ZPRACOVÁNÍ události - sledování běží pořád, mimo okno se jen
  nic neuloží (ale do ladicího deníku ano, pro kontrolu).

### UI

- **Nastavení -> Poloha a trasy** (`app/settings/poloha.tsx`) - hlavní
  přepínač vyžádá nejdřív "Při používání", pak "Vždy" (`ensureLocation
  Permissions`); když "Vždy" chybí, appka to sledování i tak zapne,
  ale ukáže trvalé červené upozornění (appka na pozadí nic nezaznamená
  bez něj). Dny v týdnu, časové okno (HH:MM text), minimální délka
  pobytu, odkaz na Uložená místa - všechno skutečně funkční.
- **Uložená místa** (`app/settings/places.tsx` + `place-edit.tsx`) -
  JEDNA obrazovka pro oba vstupy ze zadání ("Zde jsem teď" i "výběr na
  mapě"): mapa (`expo-maps` -> `AppleMaps.View`) se otevře vycentrovaná
  na aktuální polohu (= "zde jsem teď"), klepnutím kamkoliv jinam se
  značka přesune (= "výběr na mapě"). Přepínač "Domov" vylučuje místo
  z návrhu hodin.
- **Detail dne - PRŮBĚH DNE** - skutečné pobyty, žlutý číslovaný
  čtvereček, čas od-do, délka. Klepnutím na pobyt -> modal s úpravou
  času (HH:MM) a mazáním. "Neznámé místo" -> "Uložit jako nové místo"
  (otevře `place-edit` s předvyplněnými souřadnicemi, po uložení se
  pobyt automaticky připojí). Mezi pobyty "Přejezd" (bez km, to je
  etapa 3).
- **NAVRHNOUT Z POBYTŮ** - sečte pobyty na nepracovních... pardon,
  PRACOVNÍCH místech (bez domova) za ten den, odečte přestávku a
  zaokrouhlí podle Nastavení -> Zápisy, a otevře stejný picker jako
  "+ Přidat stroj nebo práci" s předvyplněným množstvím - NEULOŽÍ SE
  nic, dokud nevybereš kategorii (zadání "návrh nic neuloží, dokud ho
  nepotvrdím").
- **Ladicí deník** (`app/settings/debug-log.tsx`, zapnutí v Nastavení
  -> Aplikace) - časová řada událostí + stav baterie, export přes
  `expo-sharing` do textového souboru (pro poslání).

### Oprávnění (`app.json`)

`NSLocationWhenInUseUsageDescription` +
`NSLocationAlwaysAndWhenInUseUsageDescription` (český text, vysvětluje
proč) + `UIBackgroundModes: location` - všechno přes `expo-location`
plugin config, ne ručně v Info.plist. `expo-task-manager` nemá vlastní
config plugin (nic k nastavení), proto v `app.json` není.

## Repozitář a sestavení (Etapa 2, ČÁST A)

- GitHub: **https://github.com/StarGrower/dochazka** (veřejný - viz
  níž proč, přihlášen jako `StarGrower` přes `gh auth login`).
- Větev `main`, `gh` CLI je nainstalované lokálně v
  `~/.local/bin/gh` (bez root práv, apt chtěl sudo heslo).
- Bundle ID: `cz.kalensky.dochazka` (potvrzeno).

### Proč veřejný repozitář

GitHub Actions je u veřejných repozitářů ÚPLNĚ zdarma, bez limitu na
minuty, i na macOS runneru. U soukromého by GitHub Free dával 2000
minut/měsíc zdarma, ale macOS runner je účtuje 10× - reálně tedy
~200 minut měsíčně, což je podle délky sestavení (10-25 min) zhruba
8-20 sestavení/měsíc zdarma. Rozhodli jsme se pro veřejný - v repozitáři
není nic citlivého (jen kód appky pro osobní použití).

### GitHub Actions workflow (`.github/workflows/build-ios.yml`)

Spouští se automaticky při pushi do `main` (kromě pushů, které mění
jen `.md` soubory - `paths-ignore`, aby úprava poznámek nespotřebovala
build minuty zadarmo), nebo ručně (záložka Actions → "Build unsigned
iOS .ipa" → "Run workflow"). Kroky: `expo
prebuild --platform ios` → `pod install` → `xcodebuild` v Release
konfiguraci s `CODE_SIGNING_ALLOWED=NO` (JS bundle se zabalí dovnitř
automaticky, díky Release konfiguraci - appka pak běží bez počítače) →
zabalení `.app` do `Payload/` → `.ipa` → nahráno jako artifact
(`Dochazka-unsigned-ipa`, 14 dní). Cache pro `node_modules`
(klíč podle `package-lock.json`) a `ios/Pods` (klíč podle
vygenerovaného `ios/Podfile`).

NETRIVIÁLNÍ ROZHODNUTÍ - proč se v workflow objevuje "Dochzka", ne
"Dochazka": `expo prebuild` odvozuje název Xcode projektu/schématu
z `app.json` "name" ("Docházka") a při převodu na ASCII diakritiku i
písmeno za ní prostě VYPUSTÍ, místo aby ji přepsalo na "a" - vyšlo
"Dochzka" (ověřeno lokálním prebuildem). Na zobrazovaný název appky
pod ikonkou (`CFBundleDisplayName`) to vliv nemá, zůstává "Docházka" -
jde jen o vnitřní technické jméno projektu/schématu/workspace, které
`xcodebuild` potřebuje přesně.

### Jak appku nainstalovat (Sideloadly)

1. Na GitHubu → záložka **Actions** → poslední úspěšný běh "Build
   unsigned iOS .ipa" → dole **Artifacts** → stáhni
   `Dochazka-unsigned-ipa.zip` → rozbal → uvnitř je
   `Dochazka-unsigned.ipa`.
2. Stáhni a nainstaluj [Sideloadly](https://sideloadly.io/) (Windows).
3. Připoj iPhone k počítači kabelem, na iPhonu potvrď "Důvěřovat
   tomuto počítači".
4. V Sideloadly: vyber stažené `.ipa`, zadej svoje Apple ID.
   - **Pokud máš na Apple ID dvoufaktorové ověření** (asi ano) - NEZADÁVEJ
     normální heslo, ale vytvoř si **heslo pro aplikaci** na
     https://appleid.apple.com → Zabezpečení → Hesla pro aplikace, a
     zadej tohle vygenerované heslo do Sideloadly.
   - Sideloadly si přes tvoje Apple ID vyžádá bezplatný vývojářský
     certifikát (žádné roční předplatné) a appku jím podepíše.
5. Po instalaci na iPhonu: **Nastavení → Obecné → VPN a správa
   zařízení** → najdi profil se svým Apple ID → **Důvěřovat**.
6. Při prvním spuštění appka odmítne jít otevřít, dokud nezapneš
   **Režim pro vývojáře**: Nastavení → Soukromí a zabezpečení →
   Režim pro vývojáře → zapnout → telefon se restartuje → při dalším
   odemčení potvrdit zapnutí.
7. Teď appka běží normálně, bez počítače a bez Wi-Fi/tunelu.

### Po 7 dnech - znovu podepsat BEZE ztráty dat

Certifikát z bezplatného Apple ID platí jen 7 dní - appka pak
přestane jít otevřít ("Nelze ověřit appku"). Řešení je rychlé:

1. Spusť Sideloadly znovu, vyber **ten samý** `.ipa` soubor (není
   potřeba stahovat nový, pokud jsi appku mezitím neaktualizoval) a
   stejné Apple ID.
2. Nainstaluje se znovu (přepíše se) - **data v appce (SQLite)
   zůstanou zachovaná**, protože se nic nemaže, jen se appka přepíše
   novým podpisem se stejným Bundle ID.
3. **Důležité pravidlo: appku mezi tím NIKDY nemaž z telefonu** (ani
   gestem, ani přes Nastavení) - smazání appky smaže i její data.
   Jen čekej na "Unable to Verify App" a znovu ji přes Sideloadly
   přeinstaluj.

Když budeš chtít NOVOU verzi appky (po další etapě vývoje), stáhni
nový `.ipa` z GitHubu a sideloaduj ten - Bundle ID zůstává stejné,
data se zachovají i při přechodu na novou verzi.

## Test na iPhonu - 3 části (oprava klávesnice, barvy, přestavba Nastavení)

### ČÁST 1 - klávesnice nejde zavřít

Příčina: numerická klávesnice (`keyboardType="decimal-pad"`) na iOS NEMÁ
žádné tlačítko Hotovo/Return - jediná cesta ven je vlastní
`InputAccessoryView`. Navíc předchozí modaly (`<Modal>`) se neuměly
posunout nad klávesnici a klepnutí "mimo" nic nedělalo.

Oprava:
- `components/KeyboardDoneAccessory.tsx` - JEDNA globální lišta
  "HOTOVO" nad klávesnicí, mountovaná jednou v `app/_layout.tsx`.
  Každý číselný `TextInput` v appce na ni odkazuje přes
  `inputAccessoryViewID={KEYBOARD_ACCESSORY_ID}`.
- `components/BottomSheetModal.tsx` - náhrada za `<Modal>` (vlastní
  absolutně umístěný overlay, ne nativní RN Modal - ten má na iOS
  known issues s klávesnicí). Umí `KeyboardAvoidingView` (karta se
  posune nad klávesnici) a klepnutí mimo kartu zavře klávesnici.
- Použito v Nastavení -> Stroje a kategorie a v Detailu dne (picker).

### ČÁST 2 - barvy kategorií (DOPLNĚNO podle upřesněného zadání)

- `theme.ts` -> `categoryPalette` - 16 barev (dřív 4), dobře
  rozlišitelné na tmavém pozadí `#131311`.
- `components/ColorPicker.tsx` - mřížka 2×8 (ne flexWrap - pevně
  rozdělené řádky s `flex:1` + `maxWidth` stropem na čtvereček, ať se
  i na úzkém telefonu vejde přesně 8 na řádek), vybraná = žlutý rámeček.
- Tlačítko "VLASTNÍ ODSTÍN" otevře opravdový výběr barvy přes knihovnu
  **`reanimated-color-picker`** (čistě JS, funguje v Expo Go, instalace
  `npx expo install react-native-gesture-handler reanimated-color-picker`
  - gesture-handler vyžaduje `GestureHandlerRootView` kolem celé appky,
    doplněno do `app/_layout.tsx`).
  Uvnitř: `Panel1` (pole sytost/jas) + `HueSlider` (posuvník odstínu) +
  `Preview` (náhled) + hex pole JEN jako doplňkový vstup (obousměrně
  propojený s pickerem přes `ColorPickerRef.setColor`).
- Poslední použité VLASTNÍ barvy (ne paletové) se dál ukládají do
  `AppSettings.recentCustomColors` (max 6, nejnovější první) a nabízí
  se jako řádek "NAPOSLEDY POUŽITÉ" pod paletou.

### ČÁST 3 - přestavba Nastavení

`app/(tabs)/nastaveni.tsx` je teď jen rozcestník (`SettingsRow`), obsah
žije v `app/settings/*.tsx` (vlastní trasy, šipka zpět přes
`ScreenHeader`):

- `categories.tsx` - STROJE A KATEGORIE (přesunuto z dřívějšího
  Nastavení, + ČÁST 1/2 oprava, + nové pole `kind` "typ stroj/práce" -
  čistě informační, jen jiná ikona na řádku).
- `zapisy.tsx` - ZÁPISY, VŠECHNO skutečně použité (viz níž).
- `poloha.tsx` - POLOHA A TRASY, zadáním výslovně chtěné jako náhled s
  "PŘIPRAVUJEME" - ovládací prvky jsou disabled, žádná logika za nimi.
- `aplikace.tsx` - APLIKACE (viz NETRIVIÁLNÍ ROZHODNUTÍ v souboru -
  formát času a velikost písma se ukládají, ale vizuální efekt zatím
  nemají, viz níž).
- `odberatele.tsx` - MOJE ÚDAJE A ODBĚRATELÉ, "PŘIPRAVUJEME" (fakturace).

**Nastavení "Zápisy" se SKUTEČNĚ používají** (zadání to vyžadovalo
explicitně), viz `lib/workCalc.ts` a `app/day/[date].tsx`:
- Výchozí délka dne + automatické odečtení přestávky -> výchozí
  množství u NOVÉ hodinové položky.
- Krok číselníku -> +/- tlačítka v novém `components/NumPad.tsx`.
- Zaokrouhlení -> aplikuje se na RUČNĚ přepsanou hodnotu v NumPadu
  (ne na krokování +/-, to už je čisté číslo podle kroku).
- Výchozí položky nového dne -> `applyDayDefaultsIfNeeded()`, spustí se
  JEN při první návštěvě prázdného dne (viz `day_initialized` tabulka
  v `lib/db.ts` - jinak by se vracely položky po úmyslném smazání).
- Poznámka povinná -> při odchodu z prázdné poznámky se zeptá, jestli
  opravdu odejít.

**NETRIVIÁLNÍ ROZHODNUTÍ - co má a nemá VIZUÁLNÍ efekt v Aplikace:**
- "První den týdne pondělí" - SKUTEČNĚ ovládá `MonthGrid` (kalendář).
- "Hmatová odezva" - zapojená v NumPadu a uložení/mazání (Detail dne,
  Stroje a kategorie) - ne úplně všude v appce.
- "Formát času 24h" - ukládá se, ale appka nikde nezobrazuje čas
  hodin:minut (není z čeho formátovat) - bez efektu, dokud to etapa 3
  nepřinese (časy příjezdu/odjezdu).
- "Velikost písma" - ukládá se, ale NENÍ zapojené vizuálně. Důsledné
  škálování by znamenalo upravit fontSize ve všech obrazovkách najednou
  - udělat to jen na části appky by vypadalo jako bug (nekonzistentní),
  tak jsem to raději nedodělal napolo. Dej vědět, jestli na tom trváš a
  najdu čas to udělat pořádně všude najednou.

**SQLite migrace** - stejný bezpečný vzor jako barva v etapě "A ·
Stavba" (`PRAGMA table_info` + `ALTER TABLE` jen když sloupec/tabulka
chybí) - nic z toho, co sis už zadal v telefonu, se nesmaže.

**"Smazat všechna data"** (Nastavení -> Aplikace) je FUNKČNÍ (dvojité
potvrzení, červeně) - smaže vše a vrátí výchozí 3 kategorie, jako
čerstvá instalace.

### Jednotné zadávání čísel (dotaz z testu)

Sazba v Nastavení -> Stroje a kategorie teď používá STEJNÝ
`components/NumPad.tsx` jako hodiny/dny v Detailu dne (+/- tlačítka,
tap-to-type s globální klávesnicovou lištou) - jen jiný krok (10 Kč
místo 0,25/0,5/1 h, viz `RATE_STEP_KC` v `app/settings/categories.tsx`).

### OPRAVA - "nejde upravit stroje/práci, ani přidat"

Skutečná chyba (ne jen vzhled). `components/BottomSheetModal.tsx` (viz
ČÁST 1 výš) byl vlastní `<View>` s `position: absolute` místo
nativního `<Modal>` - tenkrát záměrně, kvůli klávesnici. Měl ale dvě
vady:

1. Byl obalený navíc v `<View style={!visible && styles.hidden}>` -
   ten obal neměl žádný rozměr a jeho jediné dítě bylo `position:
   absolute`. V RN se absolutní pozice počítá vůči rozměru
   NEJBLIŽŠÍHO rodiče, a protože se absolutně pozicované děti
   nezapočítávají do výpočtu velikosti rodiče, obal vycházel 0×0 -
   celý modal se vykresloval s nulovou velikostí (neviditelný,
   nekliknutelný), i když se stav (`visible`) správně měnil.
2. I po opravě týhle konkrétní vady by zůstal druhý problém:
   "VLASTNÍ ODSTÍN" (ČÁST 2) se otevírá VNOŘENĚ uvnitř karty editace
   kategorie - vlastní `position: absolute` se počítá jen vůči
   NEJBLIŽŠÍMU rodiči, takže vnitřní modal by se omezil na rozměr
   vnější karty, ne na celou obrazovku.

**Řešení: zpátky na nativní `<Modal transparent>`** - ten renderuje do
samostatného okna, takže funguje správně i při vnoření (modal v
modalu). Oprava klávesnice (globální "Hotovo" lišta,
`KeyboardAvoidingView`, zavření dotykem mimo kartu) na tomhle vůbec
nezávisela, zůstala stejná.

### Vysvětlení "failed" smoke testu z minula

Hlášení "Final smoke-test dev server start … failed with exit code 1"
NEBYLA chyba v projektu - v logu je vidět, že server naběhl, Metro
úspěšně sestavil iOS bundle (1770 modulů, žádná chyba), a `exited with
code 1` je jen důsledek toho, že jsem ho sám ukončil (`pkill`) po
ověření, že bundle je v pořádku - standardní úklid po smoke testu, ne
pád aplikace.

## Vizuální styl "A · Stavba"

Appka je od teď VŽDY tmavá (`app.json` -> `"userInterfaceStyle": "dark"`),
bez ohledu na nastavení telefonu - viz zadání "tím zároveň odpadnou
problémy s bílým textem na bílém pozadí".

### `theme.ts` - jediný zdroj barev/písem/rozměrů

Žádná barva napevno v komponentách - všude se importuje z `theme.ts`
(`colors`, `fonts`, `radii`, `categoryPalette`, `MIN_TOUCH`). Písmo
Barlow/Barlow Condensed (`@expo-google-fonts/barlow*`), načítá se v
`app/_layout.tsx`.

### NETRIVIÁLNÍ ROZHODNUTÍ - zrušen starší systém pro světlý/tmavý režim

Protože appka je teď VŽDY tmavá, ztratil smysl dřívější
`components/Themed.tsx` + `useColorScheme` + `constants/Colors.ts`
(přepínání podle systému) - smazáno, nahrazeno plochým `theme.ts`.
Zjednodušení, ne jen kosmetika - jinak by v kódu zůstaly dvě souběžné,
matoucí cesty, jak se dostat k barvě.

### NETRIVIÁLNÍ ROZHODNUTÍ - vlastní `components/MonthGrid.tsx` namísto `react-native-calendars`

Požadovaný vzhled dne (plná karta vs. čárkovaný okraj, 35% průhlednost
pro jiný měsíc, žluté dnešní pozadí) nešel rozumně dosáhnout přes theme
API téhle knihovny - `react-native-calendars` je odinstalovaný,
měsíční mřížka (výpočet dní/offsetu) je vlastních ~40 řádků v
`components/MonthGrid.tsx`.

### NETRIVIÁLNÍ ROZHODNUTÍ - barva kategorie je nové DB pole (migrace)

Zadání chce barevné rozlišení kategorií/strojů, volitelné v Nastavení
(`theme.ts` -> `categoryPalette`, 4 barvy). To je nové pole
`work_categories.color`, které v etapě 1 ještě neexistovalo - `lib/db.ts`
má `migrateAddCategoryColor()`, co při startu zjistí (`PRAGMA
table_info`), jestli sloupec chybí, a pokud ano, přidá ho (`ALTER
TABLE`) a existujícím řádkům přiřadí barvy z palety podle pořadí.
Funguje i na telefonu, kde už něco je uložené z dřívějšího testování
etapy 1 - žádná ztráta dat.

### NETRIVIÁLNÍ ROZHODNUTÍ - "upravit"/"hotovo" přepínač v Detailu dne

Zadání popisuje v záhlaví Detailu dne tlačítko "upravit" - bez
časové osy/mapy (ty jsou až v etapě 3) by ale nemělo co přepínat.
Rozhodl jsem, že "upravit" přepíná PRÁCE A STROJE mezi čistým
výpisem (karty, žádné vstupy - jak design ukazuje) a editačním
režimem (vstupní pole na množství, mazání, tlačítko "+ Přidat stroj
nebo práci"). Výchozí stav po otevření dne je čistý výpis.

### Co ze zadání designu ZATÍM NENÍ (patří do pozdějších etap)

- **Mapa + "PRŮBĚH DNE"** (zastávky, přejezdy) v Detailu dne - potřebuje
  záznam polohy (etapa 3). Místo toho je tam jen krátká poznámka, že
  to přibude. Jakmile se etapa 3 postaví, bude se řídit stejnou
  specifikací barev (žlutá trasa, žluté čtverečky zastávek).
- **Záložky "Místa" a "Export"** v dolní liště - přibydou v etapách 2 a
  4. Design (žlutá aktivní záložka, stejné ikony/fonty jako teď) je
  zachycený v zadání, nemusí se znovu promýšlet.
- **"Najeto km" karta v kalendáři** - zobrazuje se, ale vždy 0 km, dokud
  etapa 3 nezačne počítat skutečné přejezdy.

## Prostředí

- Projekt žije v `E:\Dochazka` (na Windows), Claude Code k němu přistupuje
  přes WSL2 jako `/mnt/e/Dochazka`.
- Node.js v22, npm 9, Git - už byly nainstalované, nic se neinstalovalo.
- Expo SDK 57, TypeScript, Expo Router (file-based routing v `app/`),
  React 19 / React Native 0.86.
- **Watchman není nainstalovaný** (volitelné, jen zrychluje sledování
  změn souborů). Pokud by bylo hot-reload nápadně pomalé, dá se doinstalovat.

### Důležité: síť WSL2 a testování na telefonu

WSL2 na tomhle počítači běží v NAT režimu - má JINOU IP adresu než
Windows (`172.21.x.x` vs. LAN `192.168.0.108`). Telefon na stejné WiFi
by se proto přes běžný "LAN" režim Expo Go k vývojovému serveru
nepřipojil (Windows sice umí přesměrovat `localhost`, ale ostatní
zařízení v síti ne).

**Řešení: `npx expo start --tunnel`** - vytvoří veřejný tunel (přes
bezplatný ngrok), na který se telefon připojí odkudkoliv, bez ohledu na
síť. Trochu pomalejší reload, ale funguje spolehlivě a nic nestojí.

Pokud by to časem vadilo, jde to vyřešit i natrvalo přepnutím WSL2 do
"mirrored" síťového režimu (sdílí síť s Windows) - vyžaduje úpravu
`C:\Users\<uživatel>\.wslconfig` a `wsl --shutdown`. Zatím neuděláno,
protože je to systémová změna mimo tenhle projekt - řeknu předem, kdyby
na to došlo.

## Datový model (SQLite, `lib/db.ts`)

### NETRIVIÁLNÍ ROZHODNUTÍ - "kategorie prací" a "stroje" = jedna tabulka

Zadání mluví o "kategoriích prací (Tatra, bagr, ruční práce)" a hned
pod tím o "přidání dalších strojů ze seznamu strojů" - Tatra a bagr
JSOU stroje, takže jde o jeden a týž seznam, ne dva oddělené. V DB je
to tabulka `work_categories` (id, name, rate_type, rate_kc, sort_order,
is_deleted) - jeden ceník pro cokoliv, co se dá ke dni přiřadit.

### NETRIVIÁLNÍ ROZHODNUTÍ - smazání kategorie je měkké

`is_deleted = 1`, ne smazání řádku - staré denní záznamy na kategorii
pořád odkazují (kvůli historii/výkazu za minulé měsíce). Smazaná
kategorie zmizí z nabídky při přidávání NOVÉ položky, ale v už
existujících dnech se dál zobrazí (s poznámkou "(smazáno)" v detailu dne).

### NETRIVIÁLNÍ ROZHODNUTÍ - "quantity" je jedno obecné číslo

`day_work_records.quantity` znamená hodiny NEBO dny/půldny podle toho,
jaký `rate_type` má navázaná kategorie - jeden sloupec místo dvou
věčně poloprázdných.

### Tabulky (etapa 1)

- `work_categories` - kategorie/stroje + sazba (hodinová/denní).
- `day_notes` - poznámka ke dni (date je primární klíč, TEXT `YYYY-MM-DD`).
- `day_work_records` - položky práce za den (den, kategorie, množství).

### Plánované tabulky (další etapy, ZATÍM NEEXISTUJÍ)

Aby šla později doplnit fakturace (viz zadání), počítám dopředu s:

- `places` (etapa 2) - id, name, radius_m, lat, lon, + `client_id` a
  `order_id` (NULL zatím, obsadí se, až/pokud přibude fakturace).
- `clients` (odběratel) - name, ico, dic, address - až bude potřeba.
- `orders` (zakázka) - name, client_id - až bude potřeba.
- `visits`/`trips` (etapa 3) - záznamy pobytu na místě a přejezdů
  (CLVisit-like), z nich se bude počítat km a navrhovat odpracovaný čas.
- `rate_kc_per_km` - asi jako jedno globální nastavení, ne per-kategorie
  (upřesní se v etapě 3).

Tohle je jen orientační poznámka pro budoucí etapy, ŽÁDNÁ z těchto
tabulek zatím v kódu není - podle zadání se má postupovat po etapách a
nepředbíhat.

### Součet hodin v kalendáři

Zadání: "u každého dne součet hodin". Sčítají se jen položky s
`rate_type = 'hourly'` - denní/půldenní položky (`'daily'`) se do hodin
nedají bez dalšího předpokladu převést, zobrazují se v kalendáři i
detailu dne VEDLE jako doplňkový údaj (např. "6,5 h + 1 d"). Pokud si
to představuješ jinak (např. denní položku počítat jako pevný počet
hodin), dej vědět a přepočet upravím.

### "Aplikace navrhne odpracovaný čas podle pobytu na místě"

Tahle část zadání (bod 3, poslední odrážka) potřebuje záznam polohy
(etapa 3) - bez něj není z čeho navrhovat. V etapě 1 proto tlačítko
"navrhnout" vůbec není (raději žádné tlačítko než neživé/mrtvé).

## Struktura projektu

```
theme.ts                   - barvy/písma/rozměry (vizuální styl "A · Stavba")
metro.config.js            - .wasm asset ext (jen pro expo-sqlite web, iOS nedotčeno)
app/
  _layout.tsx              - root layout: fonty, SQLite (initDb), vždy-tmavé téma
  (tabs)/
    _layout.tsx            - dolní záložky: Kalendář, Nastavení (Místa/Export přijdou)
    index.tsx              - KALENDÁŘ
    nastaveni.tsx           - NASTAVENÍ - správa kategorií/strojů + barva
  day/[date].tsx            - DETAIL DNE - rozpis práce, poznámka, upravit/hotovo
components/
  MonthGrid.tsx             - vlastní měsíční mřížka (bez react-native-calendars)
lib/
  db.ts                     - SQLite schema + migrace + CRUD funkce
  types.ts                  - sdílené TS typy
  format.ts                 - české formátování data/hodin/Kč
```

## Jak vyzkoušet (Expo Go)

1. Na počítači ve složce `E:\Dochazka` spusť (v obyčejném Windows
   terminálu, nebo přes `wsl` - kterýkoliv funguje):
   ```
   npx expo start --tunnel
   ```
   První spuštění může požádat o instalaci `@expo/ngrok` - potvrď.
2. Počkej, až se objeví QR kód v terminálu.
3. V telefonu nainstaluj appku **Expo Go** (App Store, zdarma).
4. V Expo Go naskenuj QR kód (nebo zvol "Enter URL manually" a zadej
   adresu `exp://...`, která se vypíše pod QR kódem).
5. Co zkontrolovat (vzhled "A · Stavba"):
   - Appka je tmavá hned od spuštění, i kdyby měl telefon světlý režim.
   - **Kalendář** - šipky ‹› nahoře, VERZÁLKOVÝ název měsíce, tři karty
     (odpracováno žlutě, najeto km = vždy 0 zatím, počet pracovních dní),
     mřížka Po-Ne, dnešní den žlutě, žluté tlačítko "+ ZAPSAT DNEŠEK" dole.
   - Klepni na den -> **Detail dne**: záhlaví "ÚT 1. ŘÍJEN" + hodiny,
     tlačítko "UPRAVIT" vpravo nahoře. Zkus přidat položku (jen v
     editačním režimu), zadej množství, přepni na "HOTOVO" - položky by
     měly vypadat jako čisté karty s barevným čtverečkem.
   - **Nastavení** - u kategorie zkus změnit barvu (4 kolečka), ověř že
     se barva propsala na kartu i do Detailu dne.
   - Zkontroluj dotykové plochy (šipky, tlačítka) - nemělo by nic
     působit "narvaně" nebo těžko zmáčknutelně.
   - Zavři a znovu otevři appku - ověř, že stará data (pokud jsi něco
     zadal už dřív v etapě 1) zůstala a kategorie mají přiřazené barvy
     (automatická migrace, viz výš).

Napiš, co sedí a co ne (barvy, rozměry, chování "upravit" přepínače) -
pak navážu etapou 2 (uložená místa).

## Fakturace (migrace v9)

- Nastavení → Moje údaje: číslo účtu (mod 11, neplatné se neuloží), výchozí
  splatnost, Plátce DPH, text o zápisu v rejstříku. IBAN a QR Platba
  (SPAYD 1.0) se počítají offline (`lib/bankAccount.ts`, `lib/spayd.ts`).
- Záložka Fakturace: seznam faktur, „+ Nová faktura“ (bez zakázky),
  Odběratelé. Faktura ze zakázky: detail zakázky → VYSTAVIT FAKTURU.
- NETRIVIÁLNÍ ROZHODNUTÍ - odběratelé = stávající tabulka `clients` ze
  zakázek (žádná nová tabulka, zakázky na ni už odkazují).
- NETRIVIÁLNÍ ROZHODNUTÍ - faktura nese snímek dodavatele, odběratele,
  položek a výpisu prací (`invoices`, `invoice_items`), vystavená se mění
  jen přes „Opravit fakturu“ (nová verze, viz Souhrnné úpravy níž); PDF je čistá funkce těch dat (`lib/invoiceReport.ts`).
- NETRIVIÁLNÍ ROZHODNUTÍ - vystavení faktury ze zakázky = podklad k
  faktuře na částku faktury; označí přesně zápisy a přejezdy z výpisu
  prací. Nevyfakturováno pak ukazuje jen novou práci (u pevné ceny pevná
  cena minus vyfakturováno). Zrušení faktury podklad zruší; zrušení
  podkladu v detailu zakázky vrátí fakturu na koncept.
- PDF: stránky A4 skládané v HTML (pevná výška, odhad výšky řádků),
  aby šlo „Strana X z Y“ a opakované záhlaví výpisu. Tisk 595 × 842 b
  bez okrajů, zmenšení na A4 dělá až tisk iOS (`lib/pdfPage.ts`). Náhled = stejné HTML ve WebView.
- Úprava (migrace v10): VYSTAVENÍ ≠ SDÍLENÍ. Koncept jde sdílet kdykoli
  (PDF s šikmým nápisem KONCEPT) a nic nemění ani nerezervuje číslo.
  „Vystavit fakturu“ (potvrzení) zamkne fakturu, přidělí další číslo z
  řady (ručně zadané jen když je volné) a odečte z Nevyfakturováno.
- NETRIVIÁLNÍ ROZHODNUTÍ - zbytek hodin při nižší fakturaci: zápisy se
  nedělí (docházka se nemění), všechny ve výpisu se označí jako
  vyfakturované a zbytek („nechat k fakturaci později“) se uloží k
  faktuře jako hodiny × průměrná hodinová sazba. Patří do Nevyfakturováno
  a příští faktura ze zakázky ho předvyplní jako položku a převezme
  (remainder_consumed_by). „Odepsat (sleva)“ = jen uložená volba.
- Zrušená faktura zůstává (stav cancelled, PDF s nápisem ZRUŠENO); řadu
  čísel tvoří všechny kdy vystavené faktury včetně zrušených, takže se
  číslo nikdy nepoužije znovu. Zrušení vrátí práci i převzaté zbytky
  k fakturaci. Zrušení podkladu v detailu zakázky = zrušení faktury.
- Testy: `npm run test:invoice` (čisté výpočty a PDF), `npm run
  test:invoice-db` (faktury nad skutečnou SQLite přes node:sqlite).

## Poznámky ke dnům (migrace v11)

- Poznámka ke dni už existovala (`day_notes`, pole pod seznamem práce v
  detailu dne, uložení při opuštění pole). Nově se zapisuje JEN změna -
  otevření ani odchod ze dne bez úpravy nic nezapíše. Popisek „Poznámka ke dni“.
- Nově poznámka k záznamu práce (`day_work_records.note`, aditivní, záloha
  `dochazka-zaloha-pred-poznamkami.db` + šifrovaná záloha před migrací).
  Pole „Poznámka k zakázce“ v panelu položky se ukáže, když je den
  rozdělený na víc zakázek (nebo když už položka poznámku má); uloží se
  tlačítkem ULOŽIT spolu s ostatními údaji položky.
- Poznámka dne do výkazu zakázky = poznámka ke dni + poznámky záznamů té
  zakázky (`dayNoteText` v `lib/orderStats.ts`).
- Kam jde ven (přepínač „Zahrnout poznámky ke dnům“ před sdílením):
  - interní export zakázky (PDF pod řádkem dne šedou kurzívou, Excel
    sloupec „Poznámka“) - výchozí ZAPNUTO; export pro odběratele nikdy
  - faktura (výpis prací) - výchozí VYPNUTO; snímek poznámek je ve
    faktuře (`invoices.work_notes_json`), přepínač platí jen pro sdílení
  - výkaz pro šéfa - výchozí VYPNUTO (dřív šla poznámka s „Podrobně“)
- Detail zakázky › Po dnech: ✎ u dne s poznámkou, celý text v detailu dne.

## Bezpečné okraje (stavový řádek / Dynamic Island, home indikátor)

- Příčina: `SafeAreaView` uvnitř RN `Modal` dostává nulové okraje, takže
  tlačítka náhledu faktury byla pod Dynamic Islandem. V RN 0.86 navíc
  stažení `pageSheet` dolů funguje jen s `allowSwipeDismissal`.
- JEDNO řešení pro celou appku:
  - `components/SafeScreen.tsx` - kořen každé obrazovky (stack: nahoře
    i dole; záložky `tab`: jen nahoře). Přímo `SafeAreaView` v `app/` nepoužívat.
  - `components/ScreenModal.tsx` - celoobrazovkový modal: iOS pageSheet
    se stažením dolů, okraje z `useSafeAreaInsets`, ovládání ve spodní
    liště (`ModalBarButton`, min. 44 pt), nahoře jen úchyt a nadpis.
  - `components/BottomSheetModal.tsx` - okna zespodu (okraje už řešila).
- Náhled faktury: dole Zavřít | Sdílet koncept | VYSTAVIT (koncept),
  Zavřít | SDÍLET (vystavená). Akce se spustí až po zavření náhledu.
- Mapa přes celou obrazovku: ZAVŘÍT MAPU dole, stažení dolů za úchyt.

## Sdílení PDF přes náhled (`components/PdfPreview.tsx`)

- Faktura, export zakázky (pro odběratele i interní) a výkaz pro šéfa:
  sdílení PDF nejdřív otevře náhled, systémové Sdílet až tlačítkem v něm.
  Excel / CSV se sdílí rovnou bez náhledu.
- Volby v náhledu mění PDF hned (HTML se přegeneruje):
  - faktura: „Zahrnout poznámky ke dnům“ (jen když výpis prací nějaké má),
    při každém otevření vypnuto - bez zapnutí je faktura nikdy neobsahuje
  - interní export zakázky: poznámky, výchozí zapnuto
  - výkaz pro šéfa: „S cenami“ a „Zahrnout poznámky ke dnům“ (vypnuto)
  - export pro odběratele: bez voleb (poznámky ani ceny bez cen neumí)

## Splatnost faktury

- Zdroj pravdy je počet dní (`invoices.due_days`), datum = vystavení + dny.
  Změna data vystavení proto posune splatnost a dny zůstanou.
- Datum splatnosti jde zvolit přímo (`components/DatePickerSheet.tsx`,
  dny před vystavením nejdou vybrat) - přepočte se na počet dní
  (`daysBetweenIso`, přes UTC kvůli změně času).
- Splatnost před vystavením: hláška a neuloží se (UI i `saveInvoice`).
- Rychlá volba 7/14/30 je zvýrazněná jen při přesné shodě dní. Výchozí dny
  z Nastavení (7). Splatnost je v PDF dvakrát, obě ze stejné hodnoty; v QR není.

## Fakturace - souhrnné úpravy (migrace v12)

- QR Platba: `SPD*1.0*ACC*AM*CC*RN*PT:IP*MSG*X-VS` (okamžitá platba, jméno
  dodavatele, bez splatnosti). Vzor se skutečným účtem je jen v `private/`,
  v repozitáři testy s ukázkovým účtem.
- Příloha (výpis prací) jen se zapnutým přepínačem - podle ní i řádek
  „Příloha: …“ a „Strana X z Y“. Přepínač ve faktuře i v náhledu.
- Datum vystavení nové faktury i konceptu = dnešek. Když se při vystavení
  nebo uložení opravy liší: Aktualizovat na dnešek / Ponechat / Zpět.
  Migrace maže uloženou výchozí splatnost 14 dní (nově platí 7).
- PDF: obsah byl zmenšený na ~80 % - HTML se zmenšovalo předem a tisk iOS ho
  zmenšil znovu. Rozměry hlídá workflow `pdf-check.yml` (iOS simulátor,
  měření stránky a rozsahu obsahu).
- Oprava faktury: `invoice_versions` (snímek + PDF). Číslo, VS a výpis prací
  zůstávají, dodavatel se bere z aktuálního Nastavení. Platí poslední verze.
- Hromadné sdílení: nativní `shareItems`, volitelně jeden ZIP. Chyba u jedné
  faktury ostatní nezastaví.
- Po splatnosti: upozornění 1. a 8. den v 8:00 (`lib/invoiceReminders.ts`,
  klíče `inv|id|pořadí`), dorovnají se při startu a po každé změně faktury.
- Upomínky: `invoice_reminders`, text ze šablony v Nastavení. S přílohami se
  text navíc zkopíruje do schránky (některé appky ho se soubory zahodí).
- ARES (`lib/ares.ts`, `components/ClientFields.tsx`): popis API
  https://ares.gov.cz/ekonomicke-subjekty-v-be/rest/v3/api-docs. Posílá se
  jen IČO, nebo hledaný text a obec. Přes 1000 výsledků vrací HTTP 400
  (subKod VYSTUP_PRILIS_MNOHO_VYSLEDKU) -> „Upřesni hledání“.
- Záloha = snímek celé databáze, takže verze, PDF i upomínky jsou v ní
  (hlídá `test:invoice-db`).

## Řazení dnů ve výpisech

- „Řazení: Od nejstaršího / Od nejnovějšího“ v náhledu PDF (interní export
  zakázky, výkaz pro šéfa, výpis prací faktury); u výkazů i před exportem do
  Excelu / CSV. Výchozí od nejstaršího. Volba se pamatuje zvlášť pro výkazy
  (`reportDayOrder`) a fakturu (`invoiceDayOrder`).
- Otáčí se jen dny (`lib/dayOrder.ts`). Uvnitř dne podle začátku, bez času
  na konci. V interním exportu se stejně řadí i výdaje.
- PDF u verze faktury se ukládá vždy od nejstaršího; s volbou „Od
  nejnovějšího“ se pro sdílení vytvoří ze stejného snímku.
- Detail zakázky › Po dnech zůstává od nejnovějšího.

## Přenos do počítače (.dprenos, migrace v13)

- Nastavení › Přenos do počítače: vše / období / jedna zakázka, výchozí „Bez
  přesných poloh“. Soubor `Dochazka_{Jmeno}_{RRRR-MM-DD}.dprenos` se sdílí
  přes systémové Sdílet. Částečný export bere i záznamy, na které se odkazuje.
- Formát popisuje `lib/transferFormat.ts`: PBKDF2-HMAC-SHA256 (600 000
  iterací, parametry v hlavičce), AES-256-GCM, kontrolní součet na konci.
  Osoba, zařízení, rozsah a počty jsou uvnitř šifry, ne v otevřené hlavičce.
- Šifruje Swift (`TransferCrypto.swift`), v Node `scripts/dprenos-crypto.ts`.
  Shodu hlídá workflow `transfer-check.yml`. Heslo je v Klíčence jen v tomhle
  telefonu a v JS se nečte.
- „Bez poloh“ vynechá souřadnice pobytů, přejezdů, tankování a míst, trasy i
  metadata fotek, včetně otisků souřadnic. Ladicí deník, surové události
  polohy a cache obcí se nepřenášejí nikdy.
- Migrace v13 (předem kopie `dochazka-zaloha-pred-prenosem.db`): `uuid` a
  `updated_at` u všech přenášených tabulek, `sync_deleted` (stopy po smazaných),
  `sync_state` (zařízení, větev, pořadí balíčku), `sync_base` (otisky z
  posledního přenosu). Čas změny a stopy zapisují triggery (`lib/syncSchema.ts`).
- Pobyty: přepočet dřív všechny odvozené pobyty smazal a vložil s novým UUID,
  takže by se v počítači zdvojily. Teď se spárují (`lib/visitMatch.ts`),
  UUID zůstává a nezměněný pobyt se vůbec nezapisuje.
- Obnova ze zálohy = totéž zařízení, nová větev.
- Import je jen připravený (`readTransfer`, `lib/transferMerge.ts` - porovnání
  nasucho). Zapne se s etapou C, spolu s předáním vystavování faktur.
- Kontrola souboru bez počítačové appky: `npm run dprenos -- "cesta"`.
  Testy: `npm run test:transfer`.
- Smazat všechna data: opravdu všechny tabulky, kopie databáze z doby před
  aktualizacemi a dočasné soubory; potvrzuje se slovem SMAZAT. Zůstávají
  zašifrované zálohy ve vybrané složce a heslo pro přenos. Nenechává stopy po
  smazaných (další přenos by jinak smazal data i v počítači), zařízení dostane
  nové ID.

## Společné jádro (packages/core)

- Výpočty, databáze (schéma, migrace, dotazy), výkazy, faktury a přenos jsou
  v `packages/core` - stejný kód používá telefon i počítač (`desktop/`). Nesmí
  importovat nic z Expo ani React Native.
- `lib/<soubor>.ts` zůstává a jen přesměrovává, importy v appce se nemění.
  Nová společná logika patří do `packages/core`, telefonní do `lib/`.
- Co se liší, doplní každá platforma: databázi `setDatabaseDriver` (`lib/db.ts`),
  mapu ve výkazu `setMapSnapshotProvider` (`lib/report.ts`). Upozornění na servis
  a tankování jsou jen v telefonu (`lib/machines.ts`).
- `desktop/` má vlastní balíčky, je vyřazený z Metra, typechecku i lintu mobilu
  a jeho změny nespouštějí iOS build.

## Záznam změn (migrace v14) a úpravy dne na počítači

- `change_log`: kdo (telefon / počítač), kdy, co a předchozí hodnota. Plní ho
  triggery z `packages/core/changeLogSchema.ts`, takže se nezapomene na žádnou
  úpravu. Odkazy se ukládají rovnou jako názvy. Čte `changeLog.ts`.
- Jen úpravy člověka: přepočty pobytů a přejezdů a samotný import se
  nezapisují, souřadnice nikdy. Místa zakázky (`order_places`) v záznamu nejsou.
- Přenáší se v balíčku (`data/_zmeny.json`) a jen se doplňuje podle uuid.
- Balíček z databáze v14 neotevře starší appka. Před posláním z počítače do
  telefonu musí mít telefon aktuální verzi; opačně to nevadí.
- `packages/core/dayEdit.ts`: rozdělaný den se zkontroluje celý a zapíše v
  jedné transakci. Sazba se mění jen se změnou práce, jednotky nebo pracovníka.
  Vyfakturovaný zápis jde upravit jen v časech a poznámce.
- Změna času pobytu dopočítá hodiny jen u jediného zápisu, který délce pobytu
  odpovídal. Ručně zadané hodiny zůstanou.

## Zakázky na počítači
- `desktop/src/screens/Orders.tsx` (seznam), `OrderDetail.tsx`, `OrderEdit.tsx`, `OrderAssign.tsx`, `Clients.tsx`. Všechny výpočty i zápisy jsou funkce z `packages/core/orders.ts`, tedy stejné jako v telefonu.
- ARES: okno smí na internet jen na `ares.gov.cz` (a mapové dlaždice), viz `csp` v `tauri.conf.json`. Dotaz odejde až po kliknutí na „Doplnit“ nebo „Najít“ a obsahuje jen IČO nebo název.
- Otázky ano/ne: `ask()` z `desktop/src/dialog.tsx`, ne `confirm()`.

## Přenos zpátky do telefonu (etapa C3)
- **Základ ze dvou stran** (`transferMerge.ts`): co jsem naposledy dostal (`sync_base`) a co druhá strana potvrdila (`acks` v balíčku). Platí novější, pozná se podle pořadí balíčků (`newerBase`, `syncPeers.ts`, v manifestu `seen`). Když to nejde poznat, musí oba vést ke stejnému výsledku, jinak je to konflikt. Nikdy tichý přepis.
- **Samé prázdné polohy se neposílají** (`buildPackage`): počítač s daty „bez poloh“ by jinak v telefonu smazal skutečné souřadnice.
- **Vystavování faktur** (`issuer.ts`): vystavuje jedno zařízení, `issueInvoice`, `startCorrection` a `correctInvoice` to hlídají samy. Roli předává dosavadní vystavovatel v souboru se všemi daty a přestává hned; stav `offered` se opakuje v dalších souborech, dokud ho druhá strana nepotvrdí. `term` roste s každým předáním, starší zpráva novější stav nezmění. Po vrácení přenosu nebo obnově zálohy viz `issuerAfterRollback`.
- **Telefon**: `app/settings/nacteni.tsx` (náhled, rozdíly, načtení), `app/settings/zmeny.tsx`, otevření ze Souborů `app/+native-intent.ts` + `CFBundleDocumentTypes` v `app.json`. Záloha před načtením leží vedle databáze; v `sync_imports.backup_path` je jen název, protože cesta ke složce appky se po aktualizaci mění.
- **Počítač**: `desktop/src/screens/Send.tsx`. Okno smí zapisovat jen do souborů a složek, které člověk vybral (`may_write` v `lib.rs`).
- `.expo/types/router.d.ts` se negeneruje samo při `tsc`; po přidání obrazovky hlásí neznámou cestu, dokud se nespustí `expo start`.

## Výkazy a faktury na počítači (etapy C4 a C5)
- **PDF**: HTML je z `packages/core` (`report.ts`, `orderReport.ts`, `invoiceReport.ts`), stejné jako v telefonu. `desktop/src/printing.ts` přidá okraje přes `@page` a písma, `src-tauri/src/pdf.rs` z něj skrytým oknem WebView2 udělá PDF. Stránka se bere z paměti (`tisk://`), na disk jde jen hotový soubor, který si člověk uložil.
- **Mapa ve výkazu**: `mapImage.ts` složí dlaždice OpenStreetMap do JPEG. Na internet jde jen výřez mapy, a jen když je zapnuté „S mapou tras“.
- **Faktury**: `Invoices.tsx` (seznam, hromadné uložení), `InvoiceEdit.tsx` (koncept, vystavení, oprava, zrušení), `InvoiceReminder.tsx`. Pravidla i číslování jsou funkce z `packages/core/invoices.ts`.
- **Hromadné sdílení** na počítači = uložit PDF do složky nebo jako ZIP. Ve vybrané složce se nic nepřepisuje, druhý soubor stejného jména dostane „(2)“ (`write_chosen` v `lib.rs`).
- `packages/core/spayd.ts` bere `qrcode` přes `import`: `require` ve Vite nefunguje. Typy jsou v `packages/core/qrcode.d.ts`.

## Zámek appky na počítači (etapa C6)
- `desktop/src/lock.ts` (heslo, záchranný kód, nečinnost), `LockScreen.tsx`, `screens/Settings.tsx`, `src-tauri/src/hello.rs`. Nastavení je ve `spolecne.db` pod klíčem `zamek`, ukládají se jen otisky (PBKDF2).
- Chrání před zvědavým kolegou, databázi nešifruje. Zamčená appka zůstává pod zámkem rozdělaná, neuložené úpravy se neztratí.
- **Windows Hello** funguje i mimo Microsoft Store, dotaz musí patřit k oknu appky (`IUserConsentVerifierInterop`), jinak se otevře za ním. Na počítači bez nastaveného Hello se volba neukáže.
- **Ztracené heslo i kód**: se zavřenou appkou smazat ve `spolecne.db` řádek `nastaveni` s klíčem `zamek`. O data se nepřijde.

## Úpravy 1–5 (prosinec 2026)
- **PC nikdy nesleduje polohu**: okno má `Permissions-Policy: geolocation=()` (`tauri.conf.json`) a `scripts/check-desktop-location.js` při každém sestavení hlídá, že se v kódu počítače žádný přístup k poloze neobjeví.
- **Práce bez polohy** (`packages/core/orderWork.ts`, v15): obyčejný zápis práce s ruční zakázkou a `no_location = 1`, ne nová tabulka. Sám se tak počítá do zakázky, výkazů, faktur i kalendáře. S pobyty dne nesouvisí: žádný neodškrtne a bez své zakázky nespadne do zakázky dne. Jakmile dostane místo, je to běžný zápis.
- **Nové sloupce v přenosu**: sloupec přidaný po v14 patří do `added` v `syncSchema.ts`. Výchozí hodnota se do záznamu nepíše, takže otisky starších záznamů zůstanou stejné. Bez toho by první přenos po aktualizaci hlásil falešné rozdíly.
- Testy: `npm run test:upravy`.
- **Soukromé jízdy** (`packages/core/tripKind.ts`, v16): ruční volba je u jízdy (`is_private` = soukromá, `is_business` = služební, obojí 0 = automaticky), zbytek dopočítá `effectiveOrders`. Automaticky služební je jízda se zakázkou, s km v Práci a strojích, nebo na pracovní místo (z něj), kde má řidič ten den zápis práce. Jinak je soukromá. Jízdy pro zobrazení vždy brát z `tripKind.ts`, ne `raw…` funkcemi z `db.ts`.
- Ručně soukromá jízda do zakázky nepatří, ani když má zakázku vybranou ručně (dokud není vyfakturovaná).
- Přejezd přes půlnoc je ve výkazu jen jednou, u dne, kdy začal.
- **Výkaz podle zakázek** (`packages/core/ordersReport.ts`): dny skládá stejná `collectDays` jako výkaz za období, jen s jiným výběrem (`DayPick` v `report.ts`). Částka dne obsahuje i účtované km, takže sedí s detailem zakázky; u pevné ceny je částka zakázky pevná a rozpis jen podle ceníku. Náklady ani výsledek v něm nejsou.
- Soukromá jízda, kterou zakázka vyfakturovala dřív, než byla označená, v ní zůstává (částka by jinak neseděla s fakturou).
- Názvy listů v Excelu: `sheetNames` (nejvýš 31 znaků, bez nepovolených znaků, bez opakování).
- **Příležitostné příjmy** (`packages/core/sideIncome.ts`, databáze v17, tabulka `side_incomes`): nic jiného na tabulku neodkazuje a do záznamu změn se nepíše (byl by to druhý, nezamčený pohled na ně).
- V přenosu jsou jen s `ExportOptions.sideIncomes` a jen se všemi daty. Jinak o nich balíček mlčí úplně: záznamy, stopy po smazaných, potvrzení, počty i hranice (`isSideIncome` v `syncSchema.ts`). Nová část balíčku = nezapomenout na stejný filtr.
- Protože většina balíčků příjmy nemá, vede se pro ně vlastní pořadí (`syncPeers.ts`, kanál `prijmy`). Obecné „načetli můj balíček“ by tu lhalo.
- Zapnutí sekce a zámek jsou nastavení zařízení, přenáší se jen hranice. Zámek: telefon `authenticateOwner` (Face ID, jinak kód telefonu), počítač vlastní heslo a záchranný kód (`LockPanel.tsx`, stejný jako zámek appky, klíč `zamek-prijmy|osoba`). Databázi nešifruje.
- Výchozí hranice 30 000 Kč je jen předvyplněná hodnota, u pole je „ověř aktuální výši“.

## Rozklik a ruční záznamy v zakázce (migrace v18)
- **Rozklik řádku zakázky** (`packages/core/orderItems.ts`): součet záznamů musí přesně sedět s řádkem v `orderStats.ts`, hlídá to test. Nový druh řádku v „K fakturaci“ = doplnit obojí.
- **„+ Přidat“** (`packages/core/orderEntries.ts`; telefon `components/OrderEntrySheet.tsx`, počítač `desktop/src/OrderEntry.tsx`): práce, ruční jízda, nákup / výdaj, vlastní položka. Na telefonu je všechno v jednom okně zespodu, protože iOS neumí jedno zavřít a ve stejnou chvíli otevřít druhé.
- **Ruční jízda** je řádek `trips` s `is_manual = 1` (začátek = konec = poledne, km v `km_override`, místa jako text). Přepočet pobytů, dopočet po silnici a hlídání výpadků GPS ji musí vynechat, jinak by ji smazaly.
- **Nákup** je rozšířený výdaj (`order_expenses`). `rebill = 0` mají všechny výdaje z doby před v18, aby se staré zakázky samy nezdražily. Zákazník nikdy nevidí obchod, číslo dokladu ani přirážku.
- **Pevná cena**: nákupy k přeúčtování a vlastní položky se k ní přičítají. S filtrem osoby se nákupy, výdaje a položky nepočítají.
- **Koš**: jízdy, nákupy a položky mají `deleted_at` a přenáší se. Smazaná práce bez polohy je jen v místní tabulce `order_trash`, obnovit ji jde jen na zařízení, kde se smazala.
- Výkaz za období ukazuje ruční práci a jízdy, nákupy a položky ne (patří zakázce, ne dni).
- Databázi v18 neotevře starší appka: aktualizovat telefon i počítač.
