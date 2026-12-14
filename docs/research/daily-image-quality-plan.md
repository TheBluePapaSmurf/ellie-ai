# Daily Drop-beelden: onderzoek en verbeterplan

Datum: 2026-12-12. Vervolg op [tiktok-carousel-patterns.md](tiktok-carousel-patterns.md), dat over het verhaal en
de tekst ging. Dit stuk gaat over **het beeld en waar de tekst staat**.

## 1. Wat ik bekeken heb

- **TikTok:** van @meesterproductverkoper en @meesteroogwgay de bestandsformaten van de slides van de top 40
  carrousels per account (gemeten), en ~40 slides van de best scorende posts met een raster erover
  (derden + de onderste 20% die TikTok afdekt): waar het gezicht staat, waar het product staat en waar de tekst staat.
- **Ellie:** de 54 laatste Daily Drop-slides uit de lokale database (`posts.purpose = 'daily'`, de
  weergaveversie met de tekst erover), en de code van de beeldprompt en de tekstplaatsing.

## 2. Wat de twee accounts doen

### Formaat en resolutie

| | Account 1 (top 40) | Account 2 (top 40) |
|---|---|---|
| 3:4 (1080×1440) | 62 slides | 7 (+ ~16 in iPhone-maat 1206×1608) |
| 9:16 (1080×1920 / 1206×2144) | 46 | 78 |
| Overig (schermafbeeldingen, 4:5) | 10 | 15 |

Alles is minstens **1080 px breed**. Veel slides hebben iPhone-maten: de beelden gaan door een telefoon
(CapCut of TikTok zelf), waar ook de tekst op komt.

### Beeldtypes die steeds terugkomen

1. **Selfie van dichtbij**: gezicht vult het beeld, telefoon- of autolicht, echte huid (sproeten, poriën), grimas of glimlach.
2. **Spiegelselfie** in een slaapkamer of gang, telefoon voor het gezicht, hele outfit in beeld.
3. **In de auto 's avonds**: stel of persoon, donker met lampjes; sfeer, geen product.
4. **Product in de hand**, een gewone telefoonfoto in een huiskamer.
5. **Product op tafel of in een sfeervolle setting**: kerstboom, kaarsjes, koffie, plaid. Het product staat
   midden-onder, groot (40–70% van de breedte), met **lege ruimte erboven**.
6. **Flat lay** van varianten op een bed of deken (sokken, longsleeves in drie kleuren).
7. **Collage van 2–4 vakken** (Ma/Di/Wo/Vr, voor/na).
8. **Schermafbeelding**: chat, social-media-post, TikTok Shop-pagina.
9. **Emotionele sfeerfoto** zonder product: knuffel op het vliegveld, huis bij zonsondergang.

Kenmerkend voor de kwaliteit:
- Het ziet eruit als een telefoon, niet als een fotostudio: licht schuin, wat ruis, gemengd licht, gewone kleding.
- Mensen zijn aantrekkelijk maar "echt": huidtextuur, rommelig haar, gewone kamers met spullen.
- Bijna alles staat in een **seizoenscontext** (december = kerst).
- De productfoto's zijn scherp en het etiket is leesbaar.

### Waar de tekst staat (het belangrijkste)

De tekst staat **nooit over ogen of mond, en nooit over het product**. Altijd op een van deze plekken:

| Situatie | Plek van de tekst | Voorbeeld |
|---|---|---|
| Gezicht van dichtbij | **onder de kin, op kleding** (55–75% hoogte) of **op het voorhoofd en haar** (klein) | tanden-selfies, "IK TROUW MET MIJN VRIEND…" |
| Persoon ten voeten uit | **naast het lichaam** in de lege helft, of **op romp en heupen** | spiegelselfie, festivalfoto |
| Product op tafel | **boven het product**, in de lege bovenste derde | lamp, rozenlamp, mondspoeling |
| Donkere sfeerfoto | **midden in een lege donkere vlakte** | "HOE JE JE KAMER UN**KT" |
| Mensen in een omgeving | **linksboven in de achtergrond** | auto, vliegveld |

Het beeld is daarop gemaakt: **de lege plek bestaat al**. Productfoto's hebben veel ruimte boven het
product, selfies zijn zo gekaderd dat er kleding onder de kin zit.

Verder over de tekst:
- **Eén tekstblok per slide** (soms een klein tweede regeltje), 1–4 regels, ~50–70% van de breedte.
- Grootte: ongeveer 3,5–5% van de beeldhoogte.
- Stijlen:
  - wit met een dunne zwarte rand
  - TikTok-geel met een rand
  - een witte balk met zwarte tekst (TikTok's tekstachtergrond)
  - soms een schreef- of handschriftletter
- **Geen knoppen**: de oproep is een emoji-pijl (👇👇) of een kort zinnetje ("Pak hem hieronder 👇").
- Productinfo staat soms in kleine witte labels naast het product, niet erover.

## 3. Hoe wij het nu doen

- **Formaat:** Daily Drops in 3:4. Flare levert **864×1152, kwaliteit `medium`** (`DEFAULT_SIZES` in
  `packages/ai-providers/src/openai/openai-image-adapter.ts`; registry `params.sizes`). Tot 9 dec was dat 9:16 op 720×1280.
- **Beeldprompt:** `PostSlideLayer` (`modules/prompt-engine/domain/layers/post-slide.layer.ts`).
  - Het beeldtype komt uit `IMAGE_KIND` (foto: "candid photo that looks taken with a phone…").
  - Per layout één zin over de tekstruimte (`SPACE`, bv. "keep the lower third calm").
  - `safeLine`: houd gezicht en product uit de onderste tiende.
  - Het template `post-slide` voegt geen stijl-, compositie- of scènepresets toe.
- **Tekstplaatsing:** het beeld is tekstvrij; de worker zet de tekst erop (`applyPostOverlay` → `postLayers`,
  `modules/editor/domain/post-layers.ts`).
  - Een tekstmodel meet eerst waar hoofd en product staan (`TextModelFocusLocator`, `FocusFinderV1`).
  - **Wel gemeten:** caption-bottom, caption-center, caption-outline, ad-benefits, de oproepknop.
  - **Altijd vaste zones:** `yellow-caps` (vanaf 44% hoogte), `top-outline`, de borden, het hoeklabel en de collagelabels.
  - Past de tekst nergens op ≥ 85% van zijn grootte, dan valt hij terug op de vaste zone, **ook als die over het gezicht valt**.
  - De oproepknop wordt in het uiterste geval "toch gecentreerd".
  - Niets controleert achteraf of er tekst over een gezicht of product staat.
- **Eval:** er is geen kwaliteits- of plaatsingseval voor posts; `eval/quality-set.json` dekt alleen
  product-only en person-with-product in 9:16.

## 4. Wat er bij ons misgaat (40 slides bekeken)

| Probleem | Hoe vaak (van 40) | Voorbeelden | Oorzaak |
|---|---|---|---|
| Tekst over **gezicht of hoofd** | ~9 | WDYM-gele tekst over de mond (3×), meme-tekst over de kop van een hond/lama, kop over voorhoofd, tekst die bij de mond begint | `yellow-caps` en `top-outline` zijn vaste zones; bij een groot gezicht in beeld valt 44% hoogte op de mond |
| Tekst, voordelen of **knop over het product** | ~10 | oproepknop over de lamp of het boeket, voordeelpanelen over de verpakking, kop over de outfit die het product is | de knop wordt toch geplaatst; ad-benefits-panelen naast een groot product; er was geen lege ruimte in het beeld |
| **Te veel tekst** per slide | de meeste | kop + uitleg + knop = 3 blokken | layout staat 2 teksten + oproep toe |
| **Product te klein** | ~3 | oordopjes, raamcamera, mini in een grote kamer | de prompt vraagt "clearly visible", geen grootte |
| **Te gepolijst / stockfoto** | het merendeel | perfecte modellen, symmetrisch, studiolicht | "candid phone photo" is één zin; er is geen echt opnametype |
| **Knop ziet eruit als een advertentie** | alle | donkere pil "Tik snel op het winkelmandje" | eigen UI-stijl, niet TikTok-native |
| **Te suggestief** | 1 | strapless bh gedragen in close-up | het product wordt "gedragen" (audience-shot) |
| **Resolutie lager** | alle | 864×1152 / 720×1280 tegen 1080+ bij TikTok | bewuste kostenkeuze (1K) |

## 5. Plan

De volgorde is gekozen op effect per euro. Fase 1 en 2 kosten geen extra AI-geld per beeld.

### Fase 0: meten voordat we iets veranderen (eerst)

- **Post-eval** `pnpm quality:eval --set=eval/post-set.json`: vaste set van ~12 producten (cosmetica, kleding,
  gadget, supplement, cadeau) × alle 7 templates × 3:4. Elke slide wordt gemaakt, de tekst erop gezet, en een
  blind A/B-blad gemaakt, net als nu.
- **Automatische overlapcontrole**: de focusmeting draait op het kale beeld, en we leggen de tekstvakken uit
  `postLayers` ertegen. Per slide de overlap met hoofd en product. Uitkomst: "% slides met tekst over een gezicht"
  en "% over het product".
  - Nulmeting nu: ~22% en ~25% (handmatig geteld).
  - Doel: < 3%.
- Kost eenmalig ~84 slides × ~$0,02 ≈ **$2 per run** (Flare 1K).

### Fase 1: tekst komt nooit meer over een gezicht of product (editor, geen AI-kosten)

1. **Ook `yellow-caps` en `top-outline` laten meten** (`post-layers.ts`): `around()` met de focusboxen. De
   vaste zone is alleen de terugval zonder meting.
2. **Gezicht en product zijn verboden terrein, ook bij terugval**. Past de tekst nergens, dan in deze volgorde:
   1. kleiner tot 70%
   2. de tweede tekstregel weglaten
   3. de tekst in een witte TikTok-balk aan de rand zetten (boven of onder, buiten het hoofd)
   4. nooit "toch" over het onderwerp
3. **Oproep zonder knop als er geen plek is**: geen donkere pil over het product. In plaats daarvan "👇👇" achter
   de laatste tekstregel, of de knop vervalt (de caption heeft het winkelmandje al).
4. **Ad-benefits-panelen alleen naast het product**: aan de kant waar de meting ruimte ziet; anders 2 in plaats van 3.
5. **Overlapcontrole na de opmaak** (dezelfde rekensom als in fase 0) als laatste stap in `applyPostOverlay`:
   blijft er overlap > 5% van het gezicht of product, dan wordt de minst belangrijke tekst weggelaten en wordt
   het gelogd. Nooit opnieuw genereren (dat kost geld en de gebruiker betaalt per beeld).

### Fase 2: de lege plek in het beeld plannen (prompt, geen extra kosten)

Dit is de grootste winst: TikTok-makers fotograferen **met de tekstplek erin**. Wij vragen nu alleen
"keep the lower third calm".

1. **De code kiest per slide eerst de tekstplek** (`top`, `under-chin`, `side-left`, `side-right`, `middle-dark`)
   op basis van layout en beeldtype, en geeft die aan de beeldprompt én aan de editor als voorkeur.
2. **De beeldprompt beschrijft de compositie positief** (`post-slide.layer.ts`, `SPACE` vervangen door een
   compositieregel per plek). Bijvoorbeeld:
   - `top`: "the product stands in the lower-middle and fills about half the width; the upper third is calm,
     plain background (wall, sky, soft bokeh)".
   - `under-chin`: "close selfie framing: the face in the upper half, shoulders and plain sweater below it".
   - `side-left`: "the person stands in the right half; the left half is an empty wall or doorway".
3. **Productgrootte vastleggen**: op productslides "the product fills 40–60% of the frame width, sharp, label readable".
4. **Productslide-standaard**: product midden-onder met ruimte erboven (zoals bij de accounts); de tekst komt boven.

### Fase 3: echtere beelden (prompt, geen extra kosten)

1. **Opnametypes als vaste lijst** (zoals de invalshoek, door de code gekozen, passend bij template en invalshoek):
   close selfie, spiegelselfie, auto 's avonds, product in de hand, product op tafel met sfeer, flat lay,
   over-de-schouder.
   - Elk type heeft concrete cameratermen: "phone front camera, slight wide-angle distortion, natural skin
     texture with pores, a little grain, mixed indoor light, slightly imperfect framing".
   - Daarnaast een korte "niet": "not a studio shoot, not a stock photo, no beauty retouching".
2. **Gewone mensen in plaats van modellen**: "attractive in an everyday way, natural hair, casual clothes".
   Past bij `CONTENT_RULES_IMAGE` en voorkomt de glamourlook.
3. **Seizoen uit de datum**: in december kerstinterieur en -licht; daarna gewoon.
   Een kleine `seasonFor(date)` in de prompt-engine; Daily Drops kennen de datum al.
4. **Gedragen ondergoed en badkleding**: productshot automatisch `display` of flat lay
   (in `choosePost`, net als de doelgroepregel), zodat er niets suggestiefs ontstaat.

### Fase 4: TikTok-eigen tekststijl (editor)

1. **Lettertype dichter bij TikTok**: nu Bricolage Grotesque 800.
   - TikTok Sans is volgens mij open-source (OFL), maar **dat moet ik eerst nakijken**.
   - Anders een vergelijkbare vrije letter (bv. Inter/Instrument Sans in vet, met een dunne zwarte rand).
   - Browser en server moeten hetzelfde font laden (`TEXT_LAYOUT`).
2. **Drie stijlen** in plaats van panelen en knoppen:
   - wit met dunne rand
   - TikTok-geel met rand
   - witte balk met zwarte tekst
3. **Maximaal één tekstblok** + optioneel een klein tweede regeltje; de oproep als emoji-pijl
   (aanpassing in `LAYOUT_TEXTS` en de planner).
4. **Grootte 3,5–4,5% van de hoogte**, maximaal ~70% van de breedte.

### Fase 5: resolutie (kost geld: eerst testen) — NIET UITVOEREN (besluit 2026-12-12: te duur)

- Nu 864×1152 `medium`. TikTok-makers posten 1080×1440. Flare rekent per output-token, en die groeien met
  het aantal pixels: 1080×1440 is ~1,56× zoveel pixels, dus de output kost ongeveer 1,5× zoveel.
- Plan:
  1. In de post-eval blind vergelijken tussen 864×1152 medium, 1080×1440 medium en 864×1152 `high`.
  2. Als goedkope tussenstap: een lokale upscale naar 1080×1440 met lichte verscherping vóór de tekst
     (scherpere tekst, geen extra AI-kosten), en de tekst op 1080×1440 renderen. Dat laatste alleen al maakt
     de letters veel scherper.
- Dit is een registry-wijziging (`params.sizes`), geen code, maar het raakt de creditprijs: alleen na jouw akkoord.

### Stand (2026-12-12): fase 0 en 1 gebouwd

- `pnpm posts:overlap` meet het op echte slides (87 posts uit Studio en Daily Drops, laatste 30 dagen). Het
  vergelijkt de opgeslagen tekst met de nieuwe opmaak op hetzelfde beeld:

  | | Opgeslagen | Nieuwe opmaak |
  |---|---|---|
  | Tekst over een gezicht | 24% (13/55) | **4%** (2/55) |
  | Tekst over een product | 38% (23/61) | **3%** (2/61) |
  | > 25% van een groot product (gedragen kleding, product vult het beeld) | 50% | 54% |

- Grote producten tellen apart: tekst op een trui onder de kin is precies wat de accounts doen. Het percentage
  steeg omdat tekst en knop nu van het gezicht af naar de kleding gaan.
- De knop valt bij 20 van de 39 slides weg. Daar laat de foto geen plek voor knop én tekst zonder gezicht of
  product te raken. Vroeger stond de knop dan op het product. Fase 2 (plek plannen in het beeld) lost dit aan de bron op.
- Weggelaten ondersteunende teksten: 10 (van ~150).

### Stand (2026-12-12): fase 2 gebouwd

- De code kiest per slide vóór het beeld een tekstplek (`postTextSpot`): boven, onder de kin, links, rechts of
  onder. De beeldprompt beschrijft de compositie met die plek leeg, en vraagt een productgrootte (alleen: halve
  breedte; vastgehouden: minstens een vijfde). De editor probeert die plek eerst.
- ENGINE_VERSION 1.25.0.
- Testrun 2026-12-12 met echte beelden (Flare): 4 Studio-posts (12 slides, 9:16) plus een volledige Daily Drop
  (32 slides, 3:4). De worker startte die drop zelf bij het opstarten: het schema stond aan en vandaag had nog
  niet gedraaid. Kosten in die periode samen: $0,84. Gemeten met `posts:overlap` op 44 slides, als opgeslagen:

  | | Voor fase 1+2 (87 slides) | Na fase 1+2 (44 nieuwe slides) |
  |---|---|---|
  | Tekst over een gezicht | 24% | **5%** (2/39) |
  | Tekst over een product | 38% | **0%** (0/29) |
  | > 25% van een groot product | 50% | 43% (6/14) |
  | Een van deze | 47% | **14%** (6/44) |

- Op het oog: bijna elk beeld heeft de gevraagde lege plek (ruimte boven het hoofd, een lege muur naast de
  persoon, kleding onder de kin, product laag met ruimte erboven). Wat overblijft is vooral tekst op een gedragen
  product (een shirt met print, een badjas). Kleine bovenkoppen lezen slecht: dat is fase 4 (tekststijl).

### Stand (2026-12-12): fase 3 gebouwd

- **Opnametypes:** `postCapture` (prompt-engine `domain/post-capture.ts`) kiest per slide, geseed per post en
  slide, een van zeven types: close selfie, spiegelselfie, door een vriend gefotografeerd, over de schouder,
  product in de hand (POV), product op tafel, flat lay. Alleen types die passen bij wie er in beeld is én bij
  de tekstplek uit fase 2 (onder de kin = selfie; een zijkant = de persoon in één helft). Bewerkingen van
  slide 1 houden de camera van slide 1; memes, advertenties, cartoons en chats houden hun eigen stijl.
  - "Auto 's avonds" uit het plan zit er níet in: dat is een plek, en botst met de scène die de planner al
    schrijft (een keuken wordt dan een auto). Kan terugkomen als de planner zelf de plek kiest.
- **Echte foto, gewone mensen:** elke echte fotoslide krijgt `REAL_PHOTO` (huidtextuur, wat korrel, gemengd
  licht, niet perfect gekaderd; geen studio, geen stockfoto, geen retouche) en `EVERYDAY_PEOPLE`. Negatieven:
  studiolicht, stockfoto, retouche, modellenpose.
- **Seizoen:** `seasonFor(datum)`: 1–26 december = kerst (lampjes, een boompje, warm licht binnen; een
  winterse dag buiten). De job creator geeft de dag van de job mee; de rest van het jaar niets.
- **Ondergoed en badkleding:** `isIntimateWear` herkent ze aan hele woorden in de titel (dus niet
  "bikinilijn" of "anti-slip"). `choosePost` maakt de shot dan altijd `display`, ook als de gebruiker een
  persoon koos; de planner (1.9.0) en elke slide zeggen dat niemand het product draagt.
- ENGINE_VERSION 1.26.0.
- Testrun 2026-12-12 (Flare): 4 Studio-posts (12 slides, 9:16) en de 21 slides die de Daily Drop van die
  ochtend nog moest maken (3:4; de worker maakte ze af na de herstart). Kosten: $0,24 voor de 12 slides, $0,37
  voor de rest van de drop (die liep toch al).
  - **Wat werkt:** kerstsfeer in vrijwel elk beeld; de opnametypes zijn zichtbaar (spiegelselfie met telefoon,
    selfie met gestrekte arm, product in de hand, product op tafel tussen spullen); huid en licht ogen minder
    als studio.
  - **Wat nog niet werkt:** dezelfde paar gezichten komen steeds terug (een donkerharige vrouw met knotje, een
    man met stoppelbaard); "gewone mensen" alleen in woorden is te zwak. Volgende stap: per post een geseede
    persoonsbeschrijving (leeftijd 20–45, haar, postuur, bril) zoals de opnametypes.
  - **Plaatsing (`posts:overlap`, 27 slides):** opgeslagen 10% op een gezicht en 12% op een product (2 van 21
    en 2 van 17); bij opnieuw meten 5% en 0%. Het verschil komt vooral van de focusmeting zelf (het tekstmodel
    meet een tweede keer anders); fase 3 verandert de tekstplaatsing niet. Te klein om conclusies te trekken.
  - Geen ondergoed of badkleding in de testcatalogus: die regel is alleen met tests gecontroleerd.
- **Daarna gebouwd: een eigen persoon per post** (ENGINE_VERSION 1.27.0, 1.28.0). `postPerson` (prompt-engine
  `domain/post-person.ts`) kiest per post, geseed, een gewone volwassene: leeftijd 20–45, huidskleur,
  haarkleur die daarbij past, kapsel, postuur, soms een bril, bij mannen wel of geen baard. Elke slide van die
  post beschrijft dezelfde persoon. Het geslacht staat er alleen bij op slides met de shot van de post (de
  drager, ook bij een cadeau-shot); andere slides met een persoon krijgen alleen de neutrale kenmerken, zodat
  ze niet botsen met de scène van de planner. Met een opgeslagen avatar doet dit niets.
- Testrun personen 2026-12-12 (4 Studio-posts, 12 slides, $0,24): vier duidelijk verschillende mensen
  (een vrouw met getinte huid en bril, een roodharige man met volle baard en voller postuur, een zwartharige man
  met sproeten, een vrouw met getinte huid en lang zwart haar), elk herkenbaar dezelfde binnen de post.
  - **Fout gevonden:** slide 1 kreeg alleen de neutrale kenmerken en slides 2–3 nemen het gezicht van slide 1
    over, dus het kapsel of de baard van de beschrijving ging verloren (bob werd lang haar; slide 1 zonder baard,
    slide 2 met). **Opgelost (ENGINE_VERSION 1.28.0):** bij een post met een persoon als shot staat de hele
    beschrijving (geslacht, kapsel, baard) op elke slide; alleen posts met het product los blijven neutraal.
    Deze oplossing is nog niet op echte beelden bekeken.
  - Ze zijn nog steeds aantrekkelijk en verzorgd, maar niet meer steeds dezelfde twee modellen.

### Stand (2026-12-12): fase 4 gebouwd

Beslissingen (2026-12-12): de oproepknop wordt emoji-pijlen, en het lettertype wordt TikTok Sans.
TikTok Sans is open source: SIL Open Font License 1.1, © 2024 TikTok Inc. Het staat op Google Fonts en de
licentie zit in het npm-pakket.

- **Lettertype**: editor-font `tiktok` (`FONT_FAMILIES.tiktok` = TikTok Sans).
  - De server laadt de TTF's (500–800) uit `@expo-google-fonts/tiktok-sans`.
  - De browser laadt hetzelfde font via `next/font/google` (`--font-tiktok`).
  - In de editor heet het "TikTok style". De rest van Ellie houdt Bricolage Grotesque en Instrument Sans.
- **Drie stijlen** in `post-layers.ts`, zonder panelen en zonder knop:
  - `WHITE`: wit met een dunne zwarte rand (0,1 em), voor alle bijschriften.
  - `YELLOW`: TikTok-geel #FCE14B met een rand, voor `yellow-caps`.
  - `BAR`: zwarte tekst op een witte balk, voor voordelen, het aanbiedingslabel en collagelabels.
  - Het merkpalet geldt niet voor posts, want tekst van creators heeft dat ook nooit.
- **Grootte**:
  - hook 4,5% van de hoogte, gewone tekst 4,2%;
  - een tweede regel en de oproep 3,5%; gele hoofdletters 5%;
  - hooguit ~70% van de breedte (`MAX_WIDTH` 0,72; hoofdletters 0,8).
  - De tweede tekst van een bijschrift staat altijd kleiner onder de eerste.
- **Oproep**: een gewone regel in de wit-met-randstijl, met daarachter 👇👇.
  - Pijlen of 🛒 van de planner worden vervangen, zodat de regel op 3:4 op één regel past.
  - Hij staat net boven TikToks captionzone. Komt het product daar, dan staat hij op de laagste vrije plek
    vanaf 40% van de hoogte. Nooit op een gezicht of het product: is er geen plek, dan is er geen oproep.
- **Planner** 1.10.0:
  - de oproep is gewone tekst en Ellie zet zelf 👇👇 erachter, dus de planner schrijft geen pijlen;
  - een tweede tekstvlak is een korte toevoeging die kleiner eronder komt.
- Geen vrije plek: de bovenste of onderste rand wordt nu ook op 67% van de grootte geprobeerd, omdat kleinere
  tekst minder bedekt. Dat bleek nodig omdat de grotere TikTok-tekst anders vaker op het product viel.
- Gecontroleerd zonder AI-kosten:
  - de editortests (74);
  - een render met de echte server-renderer op vier bestaande slides (top-outline, yellow-caps,
    bijschrift met oproep, voordelen op balken).
  - Nog niet gedaan: een testrun op nieuwe beelden met gemeten focus.

## 6. Volgorde en inschatting

| Fase | Wat | Raakt | Extra kosten per beeld | Omvang |
|---|---|---|---|---|
| 0 | post-eval + overlapmeting | eval/, editor | — (≈ $2 per eval-run) | 1 dag |
| 1 | tekst nooit over gezicht/product | editor `post-layers.ts`, worker overlay | geen | 1–2 dagen |
| 2 | tekstplek plannen in de prompt | prompt-engine `post-slide.layer.ts`, contracts | geen | 1–2 dagen |
| 3 | opnametypes, gewone mensen, seizoen | prompt-engine, `choosePost` | geen | 1–2 dagen |
| 4 | TikTok-tekststijl | editor (browser + server), planner | geen | 1–2 dagen |
| 5 | resolutie | registry `params.sizes` | +~50% output (alleen na akkoord) | ½ dag + eval |

Elke fase wordt beoordeeld met dezelfde post-eval (blind A/B + overlappercentage) vóór hij live gaat,
`ENGINE_VERSION` gaat omhoog bij elke promptwijziging, en snapshots worden bijgewerkt.

## 7. Beslissingen voor jou

1. ~~Mag de oproepknop verdwijnen ten gunste van emoji-pijlen?~~ Ja (2026-12-12).
2. ~~Lettertype?~~ TikTok Sans (2026-12-12; OFL 1.1).
3. ~~Resolutie: testen met 1080×1440?~~ Nee (2026-12-12): fase 5 gaat niet door. Het maakt elk beeld duurder en de beeldgeneratie is nu al te duur.
