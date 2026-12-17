# Docházka pro Windows – plán

Stav: **schváleno 16. 12. 2026**, včetně etap A–H (kapitola 9). Datový model,
export z mobilu a kontrola balíčku jsou hotové (migrace v13); podrobnosti
v `POZNAMKY.md`.

## 1. Co se staví

Počítačová aplikace pro zaměstnavatele / OSVČ s vlastními daty na PC. Telefon a
PC si data předávají souborem (balíčkem) oběma směry. Žádný server, nic
placeného, žádné sledování polohy na PC.

Změna na PC zůstává jen na PC, dokud se balíček nepošle zpět do telefonu
(a naopak). Nic se nepřenáší samo.

## 2. Architektura

```
/ (mobilní appka zůstává v kořeni, nic se nestěhuje)
├─ app/ components/ lib/ modules/   mobil
├─ packages/core/                   sdílená logika (čisté TypeScript, bez podsložek)
│     výpočty, formátování, schéma a dotazy nad rozhraním Database,
│     HTML pro PDF a data pro Excel, formát balíčku a slučování
└─ desktop/                         Tauri 2 + React + TypeScript (Vite)
    ├─ src/       obrazovky
    └─ src-tauri/ Rust: SQLite, šifrování, soubory, tisk, ARES, mapy
```

**Jak nerozbít mobil**
- Soubory v `lib/` zůstanou jako tenké přesměrování na `packages/core`
  (relativní cestou). Obrazovky se nemění a mobilní `package-lock.json` také ne.
- `desktop/` má vlastní `package.json` a `node_modules`. Vyřadí se z mobilního
  `tsconfig`, lintu i Metra a jeho změny nespouštějí iOS build.
- Výpočty jsou většinou už dnes čisté funkce. Na platformu jsou navázané
  `db.ts` (expo-sqlite), mapový snímek ve výkazu a písma faktury – ty dostanou
  rozhraní, které si každá platforma doplní.

**Databáze**
- `core/db` pracuje s malým rozhraním (`exec`, `run`, `getFirst`, `getAll`,
  `transaction`). Stejný tvar dnes používá testovací náhrada nad `node:sqlite`.
- Na PC ho plní vlastní příkazy v Rustu s jedním připojením. Hotový SQL plugin
  ne: používá fond připojení a ten se nehodí k našim transakcím.
- Jedna sada migrací pro obě platformy, před migrací vždy záloha.

## 3. Data na PC a více lidí

**Návrh: každý člověk má vlastní databázový soubor se stejným schématem.**

```
%APPDATA%\Dochazka\
├─ spolecne.db              seznam lidí, zařízení, propojení, nastavení PC
├─ lide\<id>\dochazka.db    data jednoho člověka
└─ zalohy\<id>\...          zálohy před importem, migrací a denní
```

Proč ne jedna databáze: celá appka počítá s tím, že „já“ je osoba č. 1, a
v každém telefonu je to někdo jiný. V jedné databázi by se musely přepsat
všechny dotazy a přestalo by platit „stejné schéma“. Oddělené soubory navíc
znamenají, že export pro jednu osobu **nemůže** obsahovat data jiné osoby a že
obnova zálohy jednoho člověka se ostatních nedotkne.

- Souhrny za všechny = stejný výpočet pro každý soubor, výsledky se sečtou.
- Stejná zakázka, stroj nebo odběratel u více lidí má v každém telefonu jiné ID.
  Propojení je v `spolecne.db`; appka ho navrhne (IČO, SPZ, výrobní číslo,
  název) a uživatel potvrdí.
- Faktury a odběratelé patří do profilu zaměstnavatele. Hodiny zaměstnance se na
  fakturu dostanou převzetím do zakázky zaměstnavatele (etapa D) se zapamatovaným
  původem, aby nešly převzít dvakrát.

## 4. Synchronizace – datový model

### 4.1 Co v mobilu chybí

| Data | UUID | updated_at | Mazání dnes | Doplnit |
|---|---|---|---|---|
| práce, přejezdy, místa, stroje | ano | trigger | práce natvrdo, ostatní příznakem | tombstone |
| pobyty | ano, ale při přepočtu nové | trigger | natvrdo při přepočtu | stálé UUID, viz 4.4 |
| zakázky, odběratelé, faktury, lidé | ano | ručně, někde chybí (např. označení zaplaceno) | příznak | trigger |
| položky faktury | ano, při uložení nové | ne | natvrdo | přenášet uvnitř faktury |
| výdaje, podklady k faktuře, tankování, zásoba, servis, závady, odečty, fotky, mezery v knize jízd, šablony | ano | ne | příznak (fotky ne) | updated_at + trigger |
| poznámky ke dnům, uzavřené měsíce, návrhy pro místa, místa zakázky | ne | většinou ne | různě | přirozený klíč (datum; stroj + měsíc; …) |
| nastavení | ne | ne | – | updated_at, rozdělit na sdílené a místní |

### 4.2 Nová migrace (jen přidává, se zálohou jako vždy)

Číslo: **v13** (v12 patří verzím faktur a upomínkám v mobilu). Hotovo,
`syncSchema.ts`.
- chybějící `uuid`, `updated_at` a triggery
- `sync_deleted`: stopy po smazaných, plní je trigger při DELETE, takže se
  stávající kód mazání nemusí měnit
- `sync_base`: základ = otisk verze z posledního úspěšného přenosu, zvlášť pro
  každé zařízení a větev
- `sync_peers`: nejnovější načtený balíček od každého zařízení
- `sync_imports`: načtené balíčky a cesta k záloze pro vrácení
- `sync_state`: ID zařízení (náhodné, ne z hardwaru), ID větve, pořadí balíčku
- `places.coords_hidden`: místo přenesené bez souřadnic

Při importu se triggery vypnou, aby se nepřepsal původní čas změny.

### 4.3 Jak se pozná změna a konflikt

Nerozhodují hodiny zařízení (můžou jít jinak), ale otisk obsahu. Pro každý
záznam a každé zařízení se pamatuje **základ**: otisk verze z posledního
úspěšného přenosu.

| Situace | Výsledek |
|---|---|
| lokální = balíček | nic |
| lokální = základ | vzít z balíčku (i smazání) |
| balíček = základ | nechat lokální |
| oba se liší od základu i od sebe | **konflikt – rozhoduje uživatel** |
| bez základu (první přenos), stejný obsah | nic, obsah se stane základem |
| bez základu, jiný obsah | **konflikt** |
| smazáno na jedné straně, upraveno na druhé | **konflikt** |
| záznam jen v balíčku / jen u mě | přidat / nechat |
| záznam v balíčku chybí | nic; maže jen výslovný tombstone |

**Kdy se základ posune.** Při úspěšném importu hned. Odesílající ale neví, jestli
druhá strana balíček opravdu načetla. Každý balíček proto nese i potvrzení:
otisky verzí, které má odesílatel od příjemce. Teprve tím se základ posune i
u původního odesílatele. Bez toho by první úprava z PC byla v telefonu falešný
konflikt.

**Starší balíček po novějším.** Samotná pravidla výše by tu data tiše vrátila
zpět (lokální = základ, balíček je starší verze). Balíčky proto mají pořadí:
starší, než je poslední načtený od téhož zařízení, nic nepřepíše a appka to
ohlásí.

**Po obnově zálohy** dostane databáze nové ID větve a druhá strana pro ni nemá
základ. Rozdíly se ukážou jako konflikty, starý stav nikdy tiše nepřepíše nový.

`updated_at` slouží jen k zobrazení („upraveno na PC 14. 12. 18:20“).

Vazby mezi záznamy jsou v balíčku přes UUID, ne přes místní čísla. Platí to i
pro čísla schovaná v hodnotách (výchozí stroje v nastavení, převzaté zbytky
hodin ve faktuře).

### 4.4 Zvláštní případy

- **Automatické pobyty** se při přepočtu dřív mazaly a vkládaly s novým UUID,
  v počítači by se zdvojily. Teď se spárují a UUID zůstává.
- **„Smazat všechna data“** v telefonu nesmí vytvořit tombstony, jinak by další
  balíček smazal i PC. Telefon dostane nové ID zařízení a tombstony se vymažou.
- **Vystavená faktura** je neměnný snímek. Přenáší se celá s položkami i
  podkladem; měnit se smí jen její stav (zaplaceno, zrušeno, oprava).

### 4.5 Čísla faktur – vystavovací zařízení

Když telefon i PC vystaví fakturu mezi dvěma přenosy, dostanou stejné číslo a
slučování to samo neopraví. Proto:

- Vystavuje jen jedno **vystavovací zařízení**, výchozí je PC. Druhé dělá
  koncepty.
- Dokud první přenos neproběhl, vystavuje telefon jako dosud. Při něm PC převezme
  všechny faktury z telefonu (i zrušené) a pokračuje od nejvyššího známého čísla.
- Přepínač v Nastavení jde použít jen **hned po úspěšném přenosu**, než se na
  zařízení cokoli fakturačního změní.
- Roli předává **dosavadní** vystavovací zařízení: přestane vystavovat a předání
  jde druhé straně v balíčku. Nové začne až po jeho načtení. Nikdy tak
  nevystavují obě, nejvýš chvíli žádné.
- Když se zařízení ztratí nebo rozbije, jde roli převzít ručně s varováním a
  kontrolou posledního čísla.
- Potkají-li se přesto dvě faktury se stejným číslem, je to konflikt. Nic se samo
  nepřečísluje.

## 5. Balíček `.dprenos`

| | Záloha | Balíček pro přenos |
|---|---|---|
| Přípona | `.dochazka` (beze změny) | `.dprenos` |
| Hlavička | `DOCHZK01` | `DPRENOS1` |
| Název | `Dochazka-zaloha-…` | `Dochazka_<Jmeno>_<RRRR-MM-DD>` |
| Klíč | náhodný, Klíčenka | z hesla pro přenos |
| Načtení | nahradí vše | sloučí po náhledu |

iOS: vlastní UTType, soubor jde otevřít přímo ze Souborů nebo ze Sdílet.
Windows: asociace přípony v instalátoru. Druh souboru se pozná podle hlavičky,
ne podle přípony. Při záměně jasná hláška: „Tohle je záloha, ne přenos. Zálohu
obnovíš v Nastavení → Záloha.“ a obráceně.

```
DPRENOS1 | délka hlavičky | hlavička: verze formátu, KDF, iterace, sůl, nonce
         | AES-256-GCM( ZIP: manifest.json, data/*.json, fotky/*, faktury/* )
         | SHA-256 všeho předchozího
```

- **Nešifrovaná část neobsahuje žádné jméno ani rozsah dat.** Je ověřená spolu
  se šifrou, změna se pozná. Jméno osoby je jen v názvu souboru, ten jde před
  odesláním přejmenovat.
- **Součet na konci** nechrání obsah (to dělá GCM), jen odliší poškozený soubor
  od špatného hesla.
- **Klíč: PBKDF2-HMAC-SHA256, nejméně 600 000 iterací.** Pro každý balíček nová
  náhodná sůl 16 B a nonce 12 B. Parametry jsou v hlavičce, takže jde počet
  později zvýšit. Při čtení se odmítne méně než 600 000 i nesmyslně vysoký počet
  (poškozený nebo podvržený soubor).
- **Heslo** min. 12 znaků, appka nabídne vygenerované. Uloží se do Klíčenky (jen
  toto zařízení) a do Správce přihlašovacích údajů Windows. Zapomenuté heslo:
  nastavit nové a poslat nový balíček, data v telefonu a PC zůstávají.
- **Manifest:** verze formátu a schématu, ID a pořadí balíčku, ID zařízení a
  větve, potvrzení přijatých verzí, vystavovací zařízení, osoba, čas,
  rozsah, volby, počty záznamů.
- **Starší schéma** v balíčku se při načtení převede. **Novější** se odmítne
  s výzvou k aktualizaci appky.

**Export:** vše, období, nebo jedna zakázka. U části dat se vždy přidají i stroje, místa, zakázky
a lidé, na které záznamy odkazují.

**Bez přesných poloh:** vynechají se GPS body, trasy, souřadnice pobytů,
přejezdů, tankování i uložených míst a ladicí deník. Balíček nese informaci, že
pole byla *vynechána*, takže cesta zpět souřadnice v telefonu nesmaže. Ladicí
deník a surové události polohy se nepřenášejí nikdy.

**Import**
1. výběr souboru, dešifrování, kontrola
2. náhled: nové / změněné / smazané / konflikty, rozkliknutelné po dnech
3. u konfliktů obě verze vedle sebe: moje / z balíčku (i hromadně)
4. záloha
5. zápis v jedné transakci – projde celý, nebo nic
6. „Vrátit import“ obnoví zálohu. Pokud se mezitím něco upravilo, appka nejdřív
   ukáže, o co by uživatel přišel.

Balíček jiné osoby se nikdy nenačte do rozdělaného profilu; PC nabídne založení
nové osoby.

## 6. Funkce na PC

| Funkce | Řešení |
|---|---|
| Vzhled | barvy a rozměry ze `theme.ts`, Barlow přibalené, okno od 1100 px |
| Kalendář, detail dne | měsíc přes celé okno, den v panelu vpravo, šipky / Enter / Esc / Ctrl+S |
| Mapa | Leaflet + OpenStreetMap, s uvedením zdroje; bez internetu se skryje |
| PDF | stejné HTML jako mobil, tisk do PDF přes WebView2, A4 bez okrajů |
| Tisk | systémové okno tisku s výběrem tiskárny |
| Excel | stejný generátor jako mobil |
| Faktury, ARES, upomínky, opravy | převzít z mobilu po dokončení právě rozdělané úpravy |
| Hromadné ukládání | výběr faktur → složka → jeden soubor na fakturu |
| Po splatnosti | pruh a počet v appce, bez notifikací na pozadí |

**Mapy:** podmínky OSM zakazují hromadné stahování a offline mapy. Načítá se jen
to, na co se uživatel dívá, s vlastní identifikací aplikace. Servery OSM přitom
vidí IP adresu a prohlíženou oblast, proto půjde mapa v nastavení vypnout. Na
mapový obrázek v PDF výkazu je v mobilu použitá mapa Apple; na PC bude ve verzi
1 jen čára trasy bez podkladu.

## 7. Bezpečnost

- Ven jde jen dotaz do ARES (IČO nebo název, na kliknutí) a mapové podklady.
  Ostatní adresy se v aplikaci zakážou (CSP a oprávnění Tauri).
- Databáze na PC není šifrovaná, chrání ji účet Windows. U notebooku se
  zaměstnaneckými daty doporučuji zapnout šifrování disku. Zálohy šifrované
  klíčem ze Správce přihlašovacích údajů, s obnovovacím klíčem jako v mobilu.
- `.gitignore` hlídá zálohy, balíčky i databáze; s desktopem přibudou
  `desktop/node_modules/`, `desktop/dist/`, `desktop/src-tauri/target/`,
  `*.pdf`, `*.xlsx`. Testy jen s vymyšlenými daty.
- Zaměstnavatel uvidí polohy zaměstnanců, pokud je pošlou. U druhých osob proto
  bude v exportu z telefonu „bez přesných poloh“ předvolené.

## 8. Sestavení a instalace

- Na PC je Node a WebView2. Chybí **Rust** a **Microsoft C++ Build Tools**
  (zdarma, několik GB, instalace chce potvrzení správce). Instalují se až
  v etapě B.
- Mobilní testy se spouštějí ve WSL (skripty `TZ=…` ve Windows nefungují),
  desktop se sestavuje ve Windows. Proto oddělené `node_modules`.
- Výstup `.msi` a `.exe`. Volitelně GitHub Actions s windows runnerem, spouštěný
  ručně.
- **SmartScreen:** nepodepsaný instalátor ukáže „Systém Windows ochránil váš
  počítač“ → *Další informace* → *Přesto spustit*. Na firemním PC to může
  správce blokovat.

## 9. Etapy

Schváleno 16. 12. 2026. Pořadí je A → H, po každé etapě se čeká na vyzkoušení.

### Pravidla pro všechny etapy

- Žádný server, nic placeného, data jen lokálně.
- **PC nikdy nesleduje polohu** (viz Úpravy 1–5, bod 1).
- Migrace databáze jen přidávají a vždy jim předchází záloha.
- Do repa nikdy žádná data, balíčky ani zálohy. Testy jen s vymyšlenými údaji.
- **Zákonné sazby, limity a termíny nikdy natvrdo.** Vždy jsou nastavitelné
  s platností od data a s poznámkou „ověř aktuální hodnotu“. Výchozí hodnoty se
  ověří v platném znění až při stavbě dané etapy.
- Po každé etapě commit + push + zpráva „co je hotovo, jak otestovat“.
- Mobilní testy, typecheck a iOS build musí po každé etapě projít.
- Etapa s migrací mění schéma i v mobilu (je společné). Balíček z novějšího
  schématu starší appka odmítne, proto se u takové etapy nejdřív aktualizuje
  telefon i PC a teprve pak se přenáší.

| Etapa | Cíl | Závisí na | Změna v mobilu |
|---|---|---|---|
| A | data jdou bezpečně ven z telefonu | – | ano |
| B | prohlížení na PC | A | ne |
| C | práce a faktury na PC, cesta zpět | B | ano |
| D | víc lidí | C | ano |
| E | peníze a zisk | C | jen schéma |
| F | mzdy a docházka zaměstnanců | D | ano |
| G | auta a stroje | C | ano |
| H | OSVČ a doplňky | C, E | jen schéma |

### A · Základ přenosu

**Cíl:** telefon vytvoří šifrovaný balíček, který jde bezpečně a opakovaně
načíst jinde.

**Obsah**
- sdílené jádro `packages/core`
- UUID, `updated_at`, tombstony a základ (otisk z posledního přenosu)
- formát `.dprenos` (PBKDF2 ≥ 600 000 iterací, AES-256-GCM)
- export z mobilu, kontrola balíčku z příkazové řádky
- oprava zdvojování automatických pobytů
- oprava „Smazat všechna data“

**Změny v mobilu:** Nastavení → Přenos do počítače, migrace v13, mazání dat se
zálohou a slovem SMAZAT.

**Závislosti:** žádné.

**Jak otestovat**
1. `npm run test:engine`, `test:invoice`, `test:invoice-db`, `test:transfer`
2. nainstalovat novou .ipa přes starou, zkontrolovat dny, zakázky a faktury
3. v telefonu vytvořit balíček a na PC spustit `npm run dprenos -- "cesta"`;
   počty musí sedět s telefonem

**Hotovo když:** testy, typecheck i iOS build projdou, balíček ze skutečného
telefonu jde otevřít a po přepočtu pobytů mají nezměněné pobyty stejné UUID.

### B · PC appka – prohlížení

**Cíl:** nainstalovat appku na Windows, načíst balíček a prohlížet docházku.

**Obsah**
- Tauri kostra, vlastní SQLite v `%APPDATA%\Dochazka`, stejné migrace
- vzhled podle předlohy `predloha-pc`
- načtení `.dprenos`: heslo, náhled rozdílů (nové / změněné / smazané /
  konflikty), výběr verze, záloha před zápisem, vrácení importu
- přehled měsíce, detail dne jen pro čtení
- instalátor `.msi`

**Změny v mobilu:** žádné.

**Závislosti:** A; Rust a Microsoft C++ Build Tools na PC.

**Jak otestovat**
1. nainstalovat `.msi` (SmartScreen viz kapitola 8)
2. načíst balíček z telefonu, porovnat hodiny, km a částky za měsíc
3. načíst tentýž balíček znovu: 0 změn
4. vrátit import: stav jako předtím

**Hotovo když:** součty za měsíc se shodují s telefonem, opakovaný import nic
nezdvojí, špatné heslo a poškozený soubor dají srozumitelnou hlášku a appka
funguje bez internetu.

### C · Úpravy a faktury

**Cíl:** na PC se dá pracovat stejně jako v telefonu a změny se dostanou zpět.

**Obsah**
- úpravy dnů, zakázky, stroje, sazby a příplatky
- výkazy: PDF A4, Excel, tisk
- faktury jako v mobilu: QR Platba, verze a oprava, kontrola data, hromadné
  sdílení a ukládání do složky, upomínky, splatnost, odběratelé a ARES
- vystavovací zařízení (4.5)
- export `.dprenos` zpět
- záznam změn: kdo, kdy, co a předchozí hodnota
- zámek appky: Windows Hello nebo heslo

**Změny v mobilu:** Načíst z počítače (náhled, konflikty, záloha, vrácení),
přepínač vystavovacího zařízení, otevření `.dprenos` ze Souborů, záznam změn.

**Závislosti:** B.

**Jak otestovat**
1. úprava na PC → telefon → zpět na PC: 0 změn
2. stejná položka upravená na obou stranách: konflikt k výběru
3. faktura z PC navazuje na poslední číslo z telefonu; porovnat PDF z obou
4. naskenovat QR platbu z vytištěné faktury (platbu neodesílat)
5. zamknout appku, otevřít přes Windows Hello i heslem

**Hotovo když:** kolečko telefon → PC → telefon nic neztratí ani nezdvojí, dvě
zařízení nevydají stejné číslo faktury a každá změna je v záznamu dohledatelná.

**K ověření předem:** PDF přes WebView2, Windows Hello v appce mimo Microsoft
Store. Zámek chrání před zvědavým kolegou, databázi nešifruje (kapitola 7).

### Úpravy 1–5 (17. 12. 2026) · HOTOVO

Po dokončení etapy C, před etapou D. Po každém bodu commit a push. Migrace jen
přidávají, se zálohou a synchronizačními poli (UUID, `updated_at`, tombstone,
základ). Výpočty jsou v `packages/core`, ať mobil i PC počítají stejně. Pořadí:
1, 2, 4, 3, 5 (sdílení zakázek používá přepínač soukromých jízd).

**1 · PC nikdy nesleduje polohu** (jen PC)
- Žádné sledování ani přístup k poloze. Polohy a trasy PC jen přijímá z telefonu,
  vše ostatní se zadává ručně.
- Hlídá to `scripts/check-desktop-location.js` (spouští ho sestavení PC appky)
  a hlavička `Permissions-Policy: geolocation=()` v `tauri.conf.json`.

**2 · Práce v zakázce bez polohy** (mobil + PC)
- Detail zakázky → „+ Přidat“ → Práce (od v18 i Jízda, Nákup / výdaj a Položka): datum, čas od–do nebo jen hodiny, práce /
  stroj, kdo, poznámka. Bez místa a trasy.
- Všude se počítá jako běžná práce: zakázka, Nevyfakturováno, výkazy, faktury
  a výpis prací, kalendář. V detailu dne označení „ruční záznam bez polohy“.
- Jde upravit a smazat stejně jako ostatní práce.

**3 · Sdílení zakázek** (mobil + PC)
- Výkazy: „Období“ / „Zakázky“. Výběr jedné nebo více (zaškrtávání, Vybrat vše,
  filtr podle odběratele a stavu).
- Po zakázkách: hlavička (název, odběratel, období od první do poslední práce,
  hodiny, km, částka) a její dny, na konci souhrn všech.
- Stejné volby jako období: ceny, řazení, poznámky, výpis po dnech, km, bez
  soukromých jízd, náhled.
- Jeden PDF (každá zakázka od nové stránky) nebo soubor pro každou zakázku (PC
  i ZIP / složka). Excel: list na zakázku + Souhrn. Jde spustit i z detailu zakázky.

**4 · Soukromé jízdy** (mobil + PC)
- Cesta nepřiřazená k práci ani zakázce = soukromá. Ručně jde přepnout
  Soukromá / Služební, ruční volba má přednost.
- Výkazy: „Bez soukromých jízd“, výchozí zapnuto. Vynechá km i trasy, náhled
  ukáže „Vynecháno: 3 soukromé jízdy, 84 km“.
- Stejný příznak používá kniha jízd (etapa G).

**5 · Příležitostné příjmy** (mobil + PC)
- Zapnutí v Nastavení (vypnuto = skryté, data zůstanou), zámek zvlášť, ptá se
  při každém otevření (mobil Face ID / kód, PC Windows Hello / heslo).
- Datum, pro koho, popis, částka, hotově / na účet, poznámka; volitelně PDF
  příjmového dokladu (bez QR a čísla faktury).
- Oddělené od živnosti: výkazy, faktury, číselná řada, zakázky, přehledy ani
  exporty pro jiné osoby o nich nevědí.
- Roční součet proti hranici (nastavitelná, výchozí 30 000 Kč, „ověř aktuální
  výši“), upozornění při 80 % a při překročení.
- `.dprenos`: jen mezi zařízeními téže osoby a jen s volbou „Včetně
  příležitostných příjmů“ (výchozí vypnuto). Import do databáze jiné osoby se odmítne.
- Roční přehled příjmů (etapa H): samostatný řádek. Součet za rok dává
  `sideIncomeTotal(rok)`; řádek jen když je sekce zapnutá a odemčená.

### D · Více lidí

**Cíl:** zaměstnavatel vidí všechny a hodiny zaměstnance jdou do jeho zakázky.

**Obsah**
- vlastní databáze pro každou osobu, přepínač osob
- souhrny za všechny, propojení stejných zakázek, strojů a odběratelů
- převzetí hodin zaměstnance do mé zakázky nebo faktury, s původem, aby nešly
  převzít dvakrát
- export „bez přesných poloh“, u druhých osob předvolený
- automatické mazání starých tras po nastavené době; hodiny a km zůstanou
- evidence, že byl zaměstnanec informován o sledování polohy (kdo, kdy, jaké
  znění, podpis)

**Změny v mobilu:** doba uchování tras, zobrazení informace o sledování a
potvrzení, že ji zaměstnanec četl.

**Závislosti:** C.

**Jak otestovat**
1. načíst dva vymyšlené balíčky různých lidí, souhrn = součet obou
2. převzít hodiny do zakázky, zkusit to podruhé: nejde
3. export jedné osoby neobsahuje nic od druhé
4. zkrátit dobu uchování: trasy zmizí, km a hodiny se nezmění

**Hotovo když:** data lidí se nikde nesmíchají, souhrny sedí a promazané trasy se
dalším přenosem nevrátí.

**Pozor:** evidence je pomůcka, ne právní posouzení. Znění informace pro
zaměstnance a dobu uchování si nech zkontrolovat.

### E · Peníze

**Cíl:** vědět, kdo zaplatil a co zakázka opravdu vydělala.

**Obsah**
- import bankovního výpisu: CSV a ABO/GPC
- párování plateb podle variabilního symbolu: jen návrh → potvrzení, nikdy samo
- výdaje a náklady k zakázkám: nafta z tankování, materiál, servis, subdodávky
- skutečný zisk zakázky
- export faktur ve formátu ISDOC

**Změny v mobilu:** jen společné schéma; zaplacení se tam dostane přenosem.

**Závislosti:** C (faktury, zakázky). Práce zaměstnanců v nákladech až s D.

**Jak otestovat**
1. načíst vymyšlený výpis: přesná shoda, jiná částka, chybějící VS, jedna platba
   za dvě faktury, vratka
2. načíst tentýž výpis dvakrát: nic se nezdvojí
3. zisk zakázky přepočítat ručně
4. ISDOC ověřit proti zveřejněnému schématu a otevřít v účetním programu

**Hotovo když:** bez potvrzení se žádná faktura neoznačí za zaplacenou a žádný
náklad se nepočítá dvakrát (nafta z tankování a zároveň jako výdaj).

**Pozor:** CSV má každá banka jiné; bude potřeba ukázka z tvé banky s vymyšlenými
údaji. Výpis zůstává jen na PC, do balíčku nejde.

### F · Mzdy a docházka zaměstnanců

**Cíl:** měsíc uzavřít, schválit a předat podklady mzdové účetní.

**Obsah**
- absence: dovolená, nemoc, náhradní volno, zbývající dovolená
- uzávěrka a schválení měsíce: zámek, pozdější změna jen s důvodem
- podklady pro mzdy: přesčasy, soboty, neděle, svátky, noc. Sazby příplatků
  nastavitelné, výchozí = zákonná minima podle aktuálního znění
- docházkový list k podpisu (PDF)
- stravné z doby mimo pracoviště, sazby nastavitelné po letech

**Změny v mobilu:** zadání absence, zobrazení uzavřeného měsíce.

**Závislosti:** D, záznam změn z C.

**Jak otestovat**
1. vymyšlený měsíc se svátkem, noční přes půlnoc a přesčasem spočítat ručně
2. uzavřít měsíc a zkusit změnu: chce důvod a zůstane v záznamu
3. balíček z telefonu se změnou v uzavřeném měsíci: upozornění, ne tichý zápis
4. změna sazby od data nezmění starší měsíce

**Hotovo když:** podklady sedí s ručním výpočtem a uzavřený měsíc nejde změnit
bez důvodu žádnou cestou, ani importem.

**Pozor:** appka dává podklady, mzdu nepočítá. Souběhy příplatků (třeba noc o
víkendu) a pravidla stravného ověřit s mzdovou účetní.

### G · Auta a stroje

**Cíl:** kniha jízd a servis bez dopisování.

**Obsah**
- kniha jízd z tras: datum, odkud, kam, km, účel, služební / soukromá, export
- servisní kniha: STK, pojištění, servisy, termíny s upozorněním
- náklady na stroj

**Změny v mobilu:** účel jízdy a služební / soukromá přímo u trasy. Kniha jízd,
servisní položky a závady v mobilu už jsou, přibudou STK a pojištění.

**Závislosti:** C. Náklady na stroj navazují na výdaje z E; vozidla víc lidí na D.

**Jak otestovat**
1. měsíc knihy jízd porovnat s mobilem a tachometrem
2. soukromá jízda se nepočítá do služebních km ani do exportu bez soukromých
3. termín STK za pár dní: upozornění po spuštění PC appky i v telefonu

**Hotovo když:** kniha jízd z PC a z mobilu je stejná a blížící se termín nejde
přehlédnout. PC upozorňuje jen při spuštěné appce, na pozadí neběží.

### H · OSVČ a doplňky

**Cíl:** hlídat povinnosti a zrychlit opakovanou fakturaci.

**Obsah**
- kalendář plateb: zálohy na pojištění, daň; termíny a částky nastavitelné
- roční přehled příjmů (příležitostné příjmy samostatným řádkem, viz Úpravy 1–5)
- hlídání obratu kvůli DPH, hranice nastavitelná
- záloha na externí disk nebo do složky OneDrive
- zálohové faktury, dobropisy, šablony a opakované faktury, ceník položek

**Změny v mobilu:** jen společné schéma a zobrazení nových druhů dokladů.

**Závislosti:** C; přehled příjmů podle skutečných plateb z E.

**Jak otestovat**
1. změnit termín a hranici v nastavení: upozornění se řídí novou hodnotou
2. roční přehled porovnat se součtem zaplacených faktur
3. zálohová faktura → vyúčtování → dobropis: součet i číselné řady sedí
4. zálohu z externího disku obnovit; odpojený disk dá hlášku a appku nezastaví

**Hotovo když:** přehledy sedí s fakturami, opakovaná faktura vznikne jen jako
koncept a obnova zálohy je vyzkoušená.

**Pozor:** appka daně nepočítá, jen připomíná. Do OneDrive jde záloha vždy
šifrovaná; soubor pak opouští PC přes účet Microsoftu, proto je to vypnuté,
dokud se složka nevybere.

### Později

Rozpočet zakázky proti skutečnosti, rozpis prací na další dny.

## 10. Testy

- stávající `test:engine`, `test:invoice`, `test:invoice-db` beze změny výsledků
- migrace z v11 i z prázdné DB; obě platformy skončí se stejným schématem
- slučování: každý řádek tabulky v 4.3, dvojí import téhož balíčku, starší balíček
  po novějším, potvrzení základu tam a zpět, obnova zálohy mezi přenosy
- vystavovací zařízení: první převzetí řady, předání, zákaz přepnutí po změně
- mazání, období, bez poloh, špatné heslo, poškozený soubor, starší a novější
  verze, přerušení uprostřed importu
- náhodné úpravy na obou stranách → po výměně stejný stav, nic se tiše neztratí
- šifrování: balíček ze Swiftu otevře Rust a naopak, pevné testovací vektory

## 11. Rizika

| Riziko | Řešení |
|---|---|
| Souběžná práce na mobilu ve stejné složce (kolize migrací a souborů) | etapa A až po jejím commitu; číslo migrace určit až pak |
| Přesun `db.ts` (přes 2 500 řádků) rozbije mobil | přesun bez změn chování, po částech, testy po každé |
| Chyba ve slučování poškodí data | náhled, záloha, jedna transakce, vrácení, test s náhodnými úpravami |
| Dvě faktury se stejným číslem | jedno vystavovací zařízení, předání až přes balíček |
| PDF z WebView2 se bude lišit od iOS | pokus hned na začátku B; náhrada: systémový tisk do PDF |
| Velké balíčky kvůli fotkám | vypínač fotek, ukázat velikost před odesláním |
| Podpis mobilní appky po 7 dnech vyprší | přenos na něm nezávisí, data zůstanou; před migrací záloha |
| OSM omezí přístup | mapa je doplněk, appka funguje bez ní |

Není ověřeno: tisk do PDF z Tauri přes WebView2 (samotné rozhraní WebView2 to
umí) a chování mapových serverů k desktopové appce. Obojí se zkusí na začátku B.

## 12. Rozhodnuto (16. 12. 2026)

1. Faktury vystavuje jedno vystavovací zařízení, výchozí PC (4.5).
2. Každý člověk má vlastní databázi, souhrny přes všechny. Převzetí hodin do
   zakázky a faktury zaměstnavatele tlačítkem v etapě D.
3. Přenos má vlastní příponu `.dprenos`, `.dochazka` patří jen zálohám.
4. Na mobilní appce nikdy nepracují dvě relace současně.
5. Etapy A–H v rozsahu kapitoly 9. Zákonné sazby a termíny vždy nastavitelné.
