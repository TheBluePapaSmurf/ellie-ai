# Onderzoek: wat kunnen we van Higgsfield leren voor generatiekwaliteit?

*Datum: 2026-12-03 · Status: §6 (evaluatieset) en §4.2 (authenticiteit) gebouwd, nog niet met echte modellen gemeten*

> **Voortgang**
> - Evaluatieset: `eval/quality-set.json` + `pnpm quality:eval` / `pnpm quality:compare` (zie `eval/README.md`).
> - Authenticiteit: `styles/realistic` v2 en `styles/ugc` v2. Het zijn nieuwe versies, dus templates blijven gelijk. De anti-AI-look-negatieven horen bij de stijl, zodat anime en 3D-cartoon ze niet krijgen.
> - **Eerste meting (2026-12-03, 6 beelden: serum × 3 scenario's × Gemini Flash):** in 4 van de 6 beelden, baseline én kandidaat, tekent het model een **nep-TikTok-interface**: statusbalk, "For You", likes en een verminkte caption. In één beeld staan zelfs "10%"/"20%"-markeringen. De oorzaak is de safe-area-preset `tiktok-9-16` v1 (*"…because the app overlays its interface there"*). Dat speelt bij elke 9:16-generatie in productie. Voorstel: `safe-areas/tiktok-9-16` v2 zonder "app/interface"-woorden, plus negatieven tegen schermafbeelding/UI. Over de stijl: UGC v2 geeft zichtbaar echtere huid en haar, maar één keer zijn het te weinig beelden voor een conclusie.
> - **Jouw blinde stemmen (Gemini, 3 paren):** de kandidaat won hero (product, echtheid, totaal). Bij person was alles gelijk. Bij person-ugc won de kandidaat op product, maar de baseline op echtheid; totaal gelijk. De lichte voorkeur gaat naar de nieuwe stijlen, maar de steekproef is te klein.
> - **Safe-area v2 (`safe-areas/tiktok-9-16` v2, 3 beelden met OpenAI GPT Image 2, ≈ $0,21):** 0 van 3 beelden tonen app-UI, en de labels zijn correct gespeld. Kanttekening: dit is een ander model dan de Gemini-run waar de UI optrad, dus niet volledig vergelijkbaar. **Bevestigd op Gemini Flash (3 beelden, ≈ $0,27): 0 van 3 met app-UI**, tegen 4 van 6 met v1. Wel zijn de kleine labelteksten bij Gemini nog soms verminkt ("Glow Serom", onleesbare ingrediëntenregels) en was de pipetdop in de hero vreemd van vorm. Echte productfoto's als referentie (`eval/products/`) moeten dat verbeteren. In de UGC-afbeelding zit de fles nog vrij dicht bij de rechterrand.
> - **Open bevinding:** de attractiveness-laag (`appeal.ts`) vraagt bij elke persoon om "a model in a premium social-media campaign" met "clear glowing skin". In de UGC-stijl botst dat met de echte-telefoonfoto-look. Voorstel: de appeal-formulering laten afhangen van de stijl, bijvoorbeeld "attractive like a popular TikTok creator, natural and unretouched". Eerst meten met de evaluatieset.

**Vraag:** hoe haalt Higgsfield hoogwaardige afbeeldingen en video's, en wat kunnen we daarvan overnemen in Ellie, zonder dat de templates, de prompt-library of onze focus op TikTok Shop eronder lijden?

---

## 1. Eerst een correctie: de repo is niet van Higgsfield

`github.com/TechBeme/open-higgsfield` is **geen code van Higgsfield**. Het is een losstaand, MIT-gelicenseerd "Higgsfield-alternatief" van één ontwikkelaar (TechBe; alle commits zijn van één auteur). In de README staat dat het een *"open-source, multi-provider alternative to Higgsfield"* is.

Wat er wél in zit:

- Een Next.js-studio die prompts doorstuurt naar Magnific, Google (AI Studio/Vertex), Vercel AI Gateway, ToAPIs en Runware. Samen zijn dat ruim 700 model-varianten.
- De prompt wordt **letterlijk doorgegeven**. In `src/server/generation/image.ts` wordt hij alleen getrimd en op lengte gecontroleerd. Er is geen prompt-engineering, geen presets-logica en geen kwaliteitsstap. Er zitten ook geen Higgsfield-modellen in, zoals Soul of Soul ID.

**Conclusie:** uit deze code is níet te halen *hoe* Higgsfield kwaliteit haalt. Op het gebied van prompts doet Ellie al veel meer: een gelaagde Prompt Engine, presets met versies, consistentie-lagen, brand style en tekstlagen.

> Volgens een blog heeft Higgsfield in september 2026 een eigen betaal-per-generatie-API geopend en daarna de code van een Next.js-studio gepubliceerd. Dat heb ik niet bij een primaire bron kunnen bevestigen. Heb je de link naar dié release, dan analyseer ik die apart.

Hieronder staan daarom twee bronnen naast elkaar:
- **(A)** wat bruikbaar is uit deze repo (techniek en infrastructuur);
- **(B)** wat Higgsfield publiek laat zien over hun aanpak (product, blog en guides), vertaald naar Ellie.

---

## 2. (A) Bruikbaar uit open-higgsfield

| Idee | Hoe zij het doen | Ellie nu | Advies |
|---|---|---|---|
| Model-capabilities bepalen de UI | Elk model heeft een capability-contract (ratio's, resolutie, duur, media-slots) en de UI rendert controls daaruit | Model Registry met `aspectRatios`, `referenceRoles`, `maxReferenceImages` | Hebben we al. Uitbreiden zodra video komt (duur, start/end-frame, audio). |
| Schema-validatie vóór een betaalde call | Per model wordt het request-schema gevalideerd (Ajv, uit OpenAPI) vóór upload of betaling | Zod op onze eigen input, niet per provider | Klein winstpunt. Doen bij een nieuwe provider-adapter. |
| Aggregators (Runware, Magnific) | Eén adapter geeft toegang tot honderden modellen: Seedream, Flux, Kling, Seedance, Wan, upscalers | Alleen OpenAI en Google | **Interessant voor video en upscaling** (zie §4.4 en §4.6). Eén `ProviderAdapter` + Registry-rijen, precies hoe onze architectuur het wil. |
| "Enhance"-categorie | Upscalers/enhancers als aparte modellen zonder prompt | Geen post-processing | Zie §4.4. |
| Onzeker-ingediend, niet opnieuw betalen | SQL-grens die automatisch opnieuw indienen na een crash voorkomt | Hebben we al (max 1 retry bij onzeker resultaat) | Geen actie. |

Kortom: de repo bevestigt vooral dat onze architectuur goed staat. De enige nieuwe kans is **toegang tot meer modellen via een aggregator**.

---

## 3. (B) Wat Higgsfield publiek laat zien over hun kwaliteit

Uit Higgsfields eigen blogs en productpagina's, plus een paar externe guides:

1. **Presets zijn het product.** Er zijn 70+ camera- en motion-presets en daarnaast stijl- en UGC-presets. De gebruiker kiest een *recept*, niet losse woorden. Hun eigen slogan is ongeveer "vergeet prompten, sleep er een afbeelding in".
2. **Weinig prompten voor de gebruiker, veel structuur erachter.** Een community-guide (geen officieel document) beschrijft hun promptopbouw als Model → Camera → Subject → Look → Action, onder de 200 woorden, met vaste vocabulaire uit het platform.
3. **Eerst een sterk keyframe, dan pas video.** Hun UGC-flow: maak een sterk character-keyframe, plaats daarin het product (met Nano Banana) en animeer dat daarna. UGC Factory maakt 4 keyframes per run, elk met een productvariatie.
4. **Identiteit via training (Soul ID).** Een getraind personage op basis van foto's van de gebruiker. Het genoemde aantal varieert per bron: 3–5 of minimaal 20 foto's. Training duurt ongeveer 3 minuten.
5. **Een eigen realistisch, "niet-AI-glossy" fotomodel (Soul).** De kracht zit in de esthetiek: mode- en telefoonfoto-realisme, natuurlijke huid, geen plastic look.
6. **Van product naar video vanuit een link.** Ze halen naam, beschrijving en afbeeldingen uit een productpagina en kiezen dan een stijl: UGC, CGI-commercial of cinematic.
7. **Een eerste UGC-ad kost 4 keuzes:** product, creator, preset en beeldverhouding.

Punten 1, 2 en 7 zijn precies wat Ellie al doet met templates, de prompt-library en de Studio. **Onze aanpak is dus de goede.** Het verschil zit in de *diepte en rijkdom* van de presets en in de stappen vóór en na de generatie.

---

## 4. Wat we kunnen overnemen, zonder onze TikTok Shop-identiteit te verliezen

Uitgangspunt: templates blijven declaratief en presets veranderen alleen via **nieuwe versies**, nooit door bestaande tekst te overschrijven. Wat hieronder staat versterkt de TikTok Shop-focus juist.

### 4.1 Rijkere, TikTok-eigen presets (grootste winst, laag risico)

Nu hebben we 5 camera-, 5 licht-, 5 lens-, 4 compositie- en 6 omgevingspresets, elk met één korte zin (bijvoorbeeld *"Close-up shot filling most of the frame with the subject."*). Bij Higgsfield is een preset een compleet, uitgetest recept.

Voorstel:
- **Bestaande presets verdiepen** (nieuwe `version`): beschrijf ook camerahoogte, scherptediepte, lichtrichting, kleurgrading en textuur, zodat het model minder hoeft te raden.
- **TikTok-eigen recepten toevoegen** die geen generieke tool heeft. Bijvoorbeeld:
  - *Front-camera selfie*: armlengte, licht groothoek-effect, ring- of raamlicht;
  - *GRWM-spiegelshot*;
  - *Unboxing top-down* op een bureau;
  - *"TikTok made me buy it"*-reveal;
  - *Badkamerplank-shelfie*;
  - *Auto/daglicht-review*;
  - *Livestream-setup met producttafel*;
  - *Hand-in-frame POV*.
- Iedere preset krijgt een previewtegel (`pnpm presets:previews`, ≈ $0,08 per stuk).

*Waar:* alleen seed-data in `modules/prompt-library/seed`. Er is geen codewijziging nodig.

### 4.2 Een "authenticiteit"-laag tegen de AI-look (hoge impact voor UGC)

Higgsfields Soul wint op realisme. Op TikTok presteert content die eruitziet als een echte telefoonfoto beter dan glossy reclame. We kunnen dat sturen zonder eigen model:
- Een nieuwe stijl of variant `ugc-authentic`: telefooncamera-kenmerken (lichte ruis, natuurlijke witbalans, niet-perfecte kadrering), echte huidtextuur met poriën, gewone omgevingsrommel.
- Negatieven tegen de AI-look: plastic huid, oververzadigd, te symmetrisch, "stock photo"-licht en wasachtige handen.
- Ook de bestaande `ugc`-stijl een nieuwe versie geven met deze aanwijzingen.

*Waar:* presets (`styles`, `negative-prompts`). Eventueel een kleine `RealismLayer` die per model andere formulering gebruikt, als GPT Image en Gemini verschillend reageren. Bij een wijziging in de output: `ENGINE_VERSION` ophogen en snapshots bijwerken.

### 4.3 Identiteitsset in plaats van één portret (zonder training)

Soul ID traint een model op de foto's van de gebruiker. Dat doen we bewust níet: het is duur en het raakt aan biometrische verwerking (zie onze consent-regels). Wel kunnen we het idee lenen:
- Maak bij een avatar naast het frontale portret **een kleine identiteitsset**: 3/4-aanzicht links, 3/4-aanzicht rechts en een halflichaam. Dat zijn gewone generaties via het bestaande `avatar-portrait`-pad.
- `AvatarConsistencyLayer` kiest dan de referentie die het best bij de pose van de template past. Zo blijft het gezicht stabieler bij zijaanzichten en houden-poses.
- Dit kost extra credits per avatar: maak het optioneel ("versterk gelijkenis").

### 4.4 Optionele upscale/enhance-stap na de generatie

Higgsfield en de aggregators behandelen upscaling als aparte stap. Voor TikTok (1080×1920) en voor scherpe productlabels is dat zinvol:
- Een `ImageEnhancer`-port (generation contracts) met een adapter via Runware of Magnific.
- Draait in de worker ná het opslaan, zoals de `OverlayApplier`. Het origineel blijft onaangeroerd en de enhance wordt een extra versie (media module).
- Mislukt het, dan faalt het item niet en wordt er niet opnieuw gefactureerd. Dat is dezelfde regel als bij de overlay.

### 4.5 Automatische kwaliteitscontrole (best practice, niet specifiek Higgsfield)

De meeste "magie" bij topplatforms zit in het weggooien van mislukte resultaten. Voorstel:
- Een `QualityJudge` (tekstmodel met beeldinvoer, zoals de BrandStyleAnalyst) controleert drie dingen. (1) Klopt het product met de referentie: vorm, label, logo? (2) Hebben de handen vijf vingers en een realistische grip? (3) Is de gevraagde tekst correct gespeld?
- Bij een duidelijke fout volgt **één** automatische nieuwe poging via de outbox (`requeue`). De gebruiker betaalt per item maar één keer, dus de extra kosten zijn voor ons.
- Begin in **"alleen meten"**-modus: sla de score op en draai nog geen nieuwe poging. Dan zien we eerst hoe vaak het misgaat en wat het kost.

### 4.6 Video: keyframe-eerst (voorbereiden voor de video-fase)

Video staat in het plan als "coming soon". Higgsfields lessen zijn: maak eerst een goed keyframe, animeer dat daarna met camera-motion-presets, en houd de prompt kort.
- Onze afbeeldingen zíjn al die keyframes. Bewaar de `PromptSpec` (scene, presets) bij het media-item, zodat image-to-video later dezelfde context hergebruikt.
- Motion-presets worden een nieuwe prompt-library-categorie, bijvoorbeeld:
  - productrotatie;
  - een hand die het product oppakt;
  - een push-in op het label;
  - een selfie-walk-and-talk.
- Modellen zoals Kling, Seedance, Veo en Wan zijn via een aggregator als Registry-rijen toe te voegen (§2).

### 4.7 Product importeren vanuit een TikTok Shop-link (kleiner, wel TikTok-eigen)

Higgsfield vult producten vanuit een URL. Voor ons zou een **TikTok Shop-productlink** de naam, prijs, beschrijving en foto's in één keer vullen. Dat past precies bij onze niche. Eerst checken: welke data mag je ophalen volgens de TikTok-voorwaarden en is er een officiële API?

---

## 5. Prioriteit

| # | Onderdeel | Impact | Inspanning | Risico voor templates |
|---|---|---|---|---|
| 1 | Evaluatieset opzetten (zie §6) | voorwaarde | S | geen |
| 2 | Authenticiteit-stijl + negatieven (§4.2) | hoog | S | geen (nieuwe versies) |
| 3 | Rijkere en TikTok-eigen presets (§4.1) | hoog | S–M | geen (seed-data) |
| 4 | Kwaliteitscontrole, eerst alleen meten (§4.5) | hoog | M | geen |
| 5 | Upscale/enhance-stap (§4.4) | middel | M | geen |
| 6 | Identiteitsset voor avatars (§4.3) | middel | M | geen |
| 7 | Aggregator-adapter + video-keyframes (§2, §4.6) | hoog (later) | L | geen |
| 8 | TikTok Shop-link import (§4.7) | middel | M | geen |

## 6. Hoe we meten of het beter wordt

Zonder meting is "betere kwaliteit" een mening. Daarom:
- Een **vaste evaluatieset**: bijvoorbeeld 8 producten (cosmetica, gadget, kleding, food), × 3 templates (product-only, person-with-product, carousel), × 2 modellen.
- Draai die set vóór en na elke presetwijziging, met een vaste `variation`-seed waar dat kan. De kosten zijn ruwweg 48 × €0,05–0,20 per ronde.
- Beoordeel **blind** (A/B door elkaar) op vier punten: productgetrouwheid, realisme/"TikTok-gevoel", handen/anatomie en tekstcorrectheid. De QualityJudge uit §4.5 kan later een deel automatiseren.
- Leg de resultaten vast per `ENGINE_VERSION` en presetversie. Die zitten al in elke `PromptSpec`.

## Bronnen

- open-higgsfield repo (commit `7d06c70`, 2026-11-16): https://github.com/TechBeme/open-higgsfield
- Higgsfield, UGC Factory: https://higgsfield.ai/blog/Higgsfield-UGC-Factory-Explained
- Higgsfield, UGC Builder: https://higgsfield.ai/blog/Higgsfield-UGC-Builder-Gives-You-the-Director-Every-Scene
- Higgsfield, AI UGC video's maken: https://higgsfield.ai/blog/how-to-make-ai-ugc-videos
- Higgsfield, Product-to-Video: https://higgsfield.ai/blog/4i7nKFM2vnCoJMbsUjANB3
- Higgsfield, 20 nieuwe presets: https://higgsfield.ai/blog/Introducing-20-New-Experimental-Presets
- Higgsfield, Soul: https://higgsfield.ai/soul-intro
- Creatify (extern), Higgsfield Soul prompts: https://creatify.ai/blog/higgsfield-soul-prompts-for-product-ads
- Community prompt-skill (niet officieel): https://skills.sh/osidemedia/higgsfield-ai-prompt-skill/higgsfield
- Blog over Higgsfield API/open source (één bron, onbevestigd): https://pasqualepillitteri.it/news/18086/higgsfield-ai-free-open-source-api-a-consumo
