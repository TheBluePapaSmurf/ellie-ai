# Ellie.ai — Plan voor de alpha

## Context
> **Update 2026-12-09:** Gemini is uit alle beeld- en tekstgeneratie gehaald (te duur); Ellie draait alleen nog op OpenAI. Zie CLAUDE.md → "AI providers". Gemini-passages hieronder zijn historisch.

Ellie.ai is een SaaS waarmee verkopers TikTok Shop-content (productfoto's) genereren. Het draait bovenop OpenAI (gpt-image) en Google Gemini (image) en is dus geen zelf-getraind model. Wat Ellie.ai onderscheidt, is de **Prompt Engine** met **pre-prompt templates**. Inspiratie: hixfields.ai. Doel: snel een alpha live, met een architectuur die lang meegaat. De projectmap `D:\_Ellie.AI` is leeg.

**Stack:** TypeScript-monorepo (pnpm + Turborepo) · Next.js (web) · NestJS (API) · BullMQ-workers (Redis) · PostgreSQL + Prisma · Better Auth · Stripe · Google Cloud Storage · Docker · Google Cloud Run · Engelse UI, i18n-klaar.

**Architectuurvorm:** een **modulaire monoliet** met aparte workers. Modules zijn logische grenzen en geen microservices. Er zijn drie deploybare processen: `web`, `api` en `worker`.

---

## 1. Projectstructuur

```
ellie-ai/
├─ apps/
│  ├─ web/      Next.js shell: routes, layout, navigatie → importeert modules/*/ui
│  ├─ api/      NestJS shell: laadt modules/*/api + outbox-relay
│  └─ worker/   BullMQ-proces: laadt modules/*/server jobs (graceful shutdown)
├─ modules/
│  ├─ auth/            authenticatie en sessies
│  ├─ dashboard/       dashboard en statistieken
│  ├─ products/        productbibliotheek
│  ├─ templates/       pre-prompt templates (declaratief)
│  ├─ prompt-engine/   modulaire promptgeneratie          (nieuw)
│  ├─ prompt-library/  styles, lighting, camera, lenses, composition, environments,
│  │                   poses, avatars, typography, safe-areas, negative-prompts (nieuw)
│  ├─ models/          AI Model Registry                   (nieuw)
│  ├─ generation/      single- en bulkgeneratie
│  ├─ avatars/         Avatar Studio
│  ├─ media/           mediabibliotheek
│  ├─ editor/          canvas, overlays, safe areas        (nieuw)
│  ├─ billing/         Stripe-abonnementen en betalingen
│  ├─ credits/         creditbeheer en transacties         (nieuw)
│  └─ admin/           modelbeheer, kosten, monitoring     (nieuw)
│
│  Elke module heeft dezelfde vorm:
│  <module>/
│   ├─ contracts/  Zod-schema's, DTO's, events: de ENIGE publieke API van de module
│   ├─ domain/     entiteiten, regels, ports (interfaces); framework-vrij
│   ├─ api/        NestJS module: controller → service → repository
│   ├─ server/     worker-jobs, infra-adapters (Prisma-repo's, externe API's)
│   ├─ ui/         React-componenten, hooks (TanStack Query), pagina's
│   ├─ prisma/     <module>.prisma (eigen tabellen)
│   └─ tests/
├─ packages/
│  ├─ core/          Result/AppError, ID's, paginering, logger, clock
│  ├─ ai-providers/  ProviderAdapter-interface + OpenAI/Gemini/Fake-adapters
│  ├─ storage/       StoragePort + GCS-adapter (lokaal: fake-gcs-server)
│  ├─ db/            Prisma client (multi-file schema), transactiehelper
│  ├─ queue/         BullMQ-wrappers, outbox-relay, retry-beleid
│  ├─ observability/ gestructureerde logging (pino → Cloud Logging), metrics, tracing
│  ├─ ui/            design system (Tailwind + shadcn/ui), app-shell, i18n
│  └─ config/        tsconfig, eslint, dependency-cruiser, env-validatie (Zod)
└─ docker/           docker-compose.yml
```

**Codeprincipes (SOLID/OOP)**
- **Grenzen worden afgedwongen** met dependency-cruiser in CI: een module importeert van een andere module alleen `contracts/`. Wijzigingen binnen bijvoorbeeld `avatars/` breken de rest dus niet.
- **Dependency inversion:** de domeinlaag kent alleen interfaces (`ProviderAdapter`, `StoragePort`, `CreditLedgerPort`). Concrete implementaties komen binnen via NestJS DI, en tests gebruiken fakes.
- **Strategy + registry** voor prompt-lagen, templates en provider-adapters. Iets toevoegen betekent een nieuwe klasse registreren, zonder bestaande code aan te passen (open/closed).
- **Eén bron van waarheid:** Zod-schema's in `contracts/` valideren zowel in de frontend als in de backend. Er is geen gedupliceerde validatie en er zijn geen dubbele types.

---

## 2. Prompt Engine (kernmodule)

Templates bevatten **geen promptteksten**. Een template is een *declaratieve configuratie* die zegt wélke bouwstenen nodig zijn. De Prompt Engine stelt daar een prompt van samen via een pijplijn van **lagen** (Chain of Responsibility / Composite):

```
PromptContext (product, avatar?, template, model, aspect ratio, tekst, variatie-index, seed)
   │
   ▼  PromptPipeline — elke laag is een klasse die PromptLayer implementeert
   ├─ SubjectLayer            product (naam, merk, beschrijving, referentiebeelden)
   ├─ ProductConsistencyLayer "behoud exact vorm/kleur/label/logo uit referenties"
   ├─ AvatarConsistencyLayer  vaste avatarbeschrijving + referentieportret (alleen indien avatar)
   ├─ CompositionLayer        compositie, cameraperspectief, lens, framing (uit prompt-library)
   ├─ SceneLayer              licht, omgeving, visuele stijl (uit prompt-library)
   ├─ SafeAreaLayer           TikTok safe areas: onderwerp weg uit UI-zones (rechterkolom, onderste ~20%)
   ├─ TextLayer               none / in-model (tekst + positie binnen safe area) / overlay (lege zone vrijhouden)
   ├─ VariationLayer          deterministische variatie per index (camera, pose, achtergrond) → bulk wordt niet eentonig
   ├─ NegativePromptLayer     standaard negatives + per template/stijl
   └─ ModelAdapterLayer       model-specifieke formattering (OpenAI: één tekstprompt; Gemini: multimodale parts; negatives inline vs. apart)
   │
   ▼
PromptSpec { positive, negative, referenceImages[], params, engineVersion, templateVersion, layerTrace }
```

- **Promptversies:** `engineVersion` en `templateVersion` (semver) worden per `GenerationItem` opgeslagen, samen met de volledige `PromptSpec`. Daardoor is elk resultaat reproduceerbaar en kun je versies A/B-vergelijken in admin.
- **Safe areas en typografie** worden één keer gedefinieerd in `prompt-library` en via de contracts gebruikt door zowel de Prompt Engine (SafeAreaLayer/TextLayer) als de `editor` (overlay-hulplijnen, tekstpresets).

### Prompt Library (`prompt-library/`)
Herbruikbare bouwstenen als **data**, niet als code. Elke preset heeft `key`, `category`, `label` (i18n), `promptFragment`, optionele `negativeFragment`, `modelOverrides` (per provider een afwijkende formulering), `previewImage`, `tags`, `version` en `enabled`.

| Categorie | Presets (alpha-seed) | Gebruikt door laag |
|---|---|---|
| `styles` | Realistic, Ultra Realistic, Cinematic, UGC, Anime, 3D Cartoon | SceneLayer |
| `lighting` | Studio, Natural, Golden Hour, Softbox, Dramatic | SceneLayer |
| `camera` | Close-up, Wide shot, Eye level, Low angle, Top-down | CompositionLayer |
| `lenses` | 24mm, 35mm, 50mm, 85mm, Macro | CompositionLayer |
| `composition` | Centered, Rule of thirds, Symmetrical, Negative space | CompositionLayer |
| `environments` | Kitchen, Bedroom, Gym, Outdoor, Christmas, Studio | SceneLayer |
| `poses` | Holding product, Presenting, Sitting, Standing, Using product | AvatarConsistencyLayer / CompositionLayer |
| `avatars` | lichaamsbouw, kapsels, outfits, leeftijd, uiterlijk (de opties van de Avatar Studio) | avatars-module + AvatarConsistencyLayer |
| `typography` | headline-, prijs- en CTA-stijlen + tekstposities | TextLayer + editor |
| `safe-areas` | TikTok (9:16), Instagram (feed/story), per aspect ratio: veilige zones als rechthoeken in % | SafeAreaLayer + editor |
| `negative-prompts` | algemene set + template-specifieke sets | NegativePromptLayer |

- **Opslag:** de tabel `PromptPreset` (category, key, version) met als bron versiebeheerde seed-bestanden in `modules/prompt-library/seed/<categorie>/*.json`. Admin kan presets later aanpassen. Wijzigingen maken een nieuwe versie aan, zodat oude generaties reproduceerbaar blijven.
- **Caching:** de hele library wordt één keer geladen en in het geheugen gecachet (invalidatie via Redis pub/sub), dus er zijn geen queries per prompt.
- **Templates** verwijzen naar presets via een key: ze leggen defaults vast (bijv. `person-with-product` → pose `holding-product`, camera `eye-level`, lens `50mm`) en bepalen welke categorieën de gebruiker in de Studio mag overschrijven.
- **Validatie:** een seed-check in CI controleert unieke keys, verplichte velden en dat elke door een template genoemde preset bestaat.
- **Studio-UI:** de categorieën verschijnen als visuele keuzekaarten (met preview) onder "Advanced". De defaults komen uit het gekozen template, zodat beginners niets hoeven te kiezen.
- **Templates (alpha):** `product-only` en `person-with-product`. Later volgen `ugc-selfie`, `person-on-bench`, enz., en dan alleen als configuratie (welke lagen, welke library-presets en welke inputs verplicht zijn).
- De engine is puur (geen I/O) en volledig unit-testbaar met snapshot-tests per template × model × tekstmodus.

---

## 3. AI Model Registry (`models/`)

De UI kent geen "OpenAI" of "Gemini". Ze haalt `GET /models?capability=image` op en toont wat er actief is.

`AiModel`-tabel (beheerd via admin, met seed voor de alpha):
`provider` · `providerModelId` · `displayName` · `capabilities[]` (image, video, editing) · `aspectRatios[]` · `maxReferenceImages` · `qualityOptions[]` · `creditCost` (per kwaliteit) · `rateLimit` (rpm + concurrency) · `timeoutMs` · `enabled` · `sortOrder`.

- **ProviderAdapter** per *provider* (niet per model) in `packages/ai-providers`: `OpenAIImageAdapter`, `GeminiImageAdapter`, `FakeAdapter`. Een nieuw model van een bestaande provider = alleen een nieuwe rij in de registry, zonder code.
- De registry wordt in het geheugen gecachet met invalidatie via Redis pub/sub, dus er is geen DB-query per request.
- Video blijft in de UI een "Coming soon"-item. De capability `video` staat al wel in het schema.

---

## 4. Credits en generatiebeveiliging (`credits/` + `generation/`)

**Ledger-model:** `CreditAccount` (balance, reserved) + een append-only `CreditTransaction` (type, amount, itemId, idempotencyKey UNIQUE). Het saldo verandert alleen via een transactie in dezelfde DB-transactie (row-lock op het account).

| Situatie | Creditactie |
|---|---|
| Generatie aangevraagd | `RESERVE` voor alle items (faalt bij onvoldoende saldo → 402) |
| Item succesvol | `CAPTURE` voor dat item |
| Item definitief mislukt | `RELEASE` voor dat item |
| Automatische retry | geen actie (reservering blijft staan, idempotent op itemId) |
| Batch gedeeltelijk succesvol | per item afgerekend → alleen succesvolle items gecaptured |
| Geannuleerd vóór verwerking | `RELEASE` voor alle items die nog `queued` zijn |
| Reservering blijft hangen (bug/crash) | een reconciler-job geeft reserveringen ouder dan X uur vrij |

**Transactional Outbox:** `GenerationJob`, `GenerationItem`s, de `RESERVE`-transactie en `OutboxEvent`-rijen worden in **één Postgres-transactie** geschreven. Een outbox-relay (in de worker, `SELECT … FOR UPDATE SKIP LOCKED`) zet de events in BullMQ en markeert ze als verzonden. Consumers zijn idempotent (jobId = itemId), dus dubbele publicatie is onschadelijk.

**Dubbele externe kosten beperken.** Een interne idempotency-key voorkomt dit niet volledig. Daarom:
- **Statusmachine per item:** `queued → dispatching → provider_pending → storing → succeeded | failed`. Elke provider-aanroep wordt vooraf als `GenerationAttempt` gelogd (met tijdstip en request-id).
- **OpenAI:** we gebruiken waar mogelijk de Responses API in **background mode**. Het `response.id` wordt opgeslagen *voordat* we wachten. Valt de verbinding weg, dan haalt de worker het resultaat op via dat id in plaats van opnieuw te genereren.
- **Gemini:** er is geen ophaalbaar request-id. Bij een onduidelijke uitkomst (timeout of netwerkfout na verzending) wordt het item `uncertain` en volgt **maximaal één** automatische retry. De extra kosten worden als intern verlies gelogd en **niet** aan de gebruiker doorberekend.
- Een harde cap op het aantal pogingen per item, en een circuit breaker per provider bij een foutpiek. Later voor bulk: Gemini Batch API / OpenAI Batch, die goedkoper zijn en hun resultaat ophaalbaar maken.
- De opslag naar GCS gebeurt met een deterministische key (`itemId`). Opnieuw uploaden overschrijft en dupliceert niet.

---

## 5. Overige modules

| Module | Inhoud |
|---|---|
| **auth** | Better Auth (e-mail/wachtwoord, later Google), sessies, route guards, seed-testaccount. |
| **dashboard** | Credits/abonnement, recente creaties, statistieken (via één geaggregeerde query). |
| **products** | Naam, merk, beschrijving, 1–4 referentiefoto's (directe upload via signed URL). Picker-component die Studio hergebruikt. |
| **generation** | Studio: **Single image** en **Bulk** (honderden). Keuzes: product, template, avatar, model (uit de registry), formaat, kwaliteit, aantal, tekstmodus. Kosten zijn vooraf zichtbaar. |
| **avatars** | Attributen (geslacht, etniciteit, leeftijd, haarstijl/-kleur, huidskleur, lichaamsbouw, stijl). Genereert een referentieportret dat de AvatarConsistencyLayer gebruikt. |
| **media** | Virtueel grid, filters (product/template/datum), download (los of als zip via een worker-job), open in editor. |
| **editor** | Canvas (Konva) met tekstlagen, safe-area-overlay (toggle), presets. Lagen worden als JSON opgeslagen; de server rendert de eindafbeelding met sharp. Dezelfde renderer verzorgt de tekstmodus `overlay`. |
| **billing** | Stripe Checkout, Customer Portal, webhooks (idempotent op `event.id`) → `credits` via een contract-event `SubscriptionRenewed`. |
| **daily** | **Daily Drops**: elke dag (opt-in, credits van de gebruiker) kiest Ellie tot 50 producten (eerst extra toegevoegde producten, dan favorieten, daarna de rest op volgorde van wie het langst niet aan de beurt was). Elk product krijgt een template uit de gekozen mix (product only, person with product, WhatsApp Status, carousel), nooit hetzelfde als de vorige keer. Ellie schrijft per post een caption en hashtags. Na 24 uur wordt alles gewist. |
| **admin** | Model Registry beheren (enabled, kosten, limieten), prompt-library beheren, overzicht van kosten per provider/model/dag, foutpercentages en generatieduur. Alleen voor de rol `admin`. |

**Navigatie (topbar):** Dashboard · Studio (Image / Bulk / Avatar / Video *coming soon*) · Products · Daily Drops · Media · Account/Billing · (Admin).

---

## 6. Performance en betrouwbaarheid (vastgelegde eisen)
- **Mediabibliotheken:** lazy loading plus een **virtueel grid** (TanStack Virtual) met cursor-paginering.
- **Thumbnails in meerdere resoluties** (bijv. 256 / 512 / 1024 px WebP), gegenereerd in de worker. Originelen worden alleen geladen bij download of in de editor.
- **Uploads en downloads direct via signed URLs** (de API streamt geen bestanden). Signed URLs worden kort gecachet in Redis.
- **De database is de definitieve bron** voor statussen. SSE is alleen een notificatiekanaal.
- **SSE met automatische reconnect** (`Last-Event-ID`, heartbeat elke 15 s). Bij een reconnect haalt de client eerst de actuele status uit de DB. Dit is nodig omdat Cloud Run requests na maximaal 60 minuten afbreekt. Als fallback pollt de client.
- **Rate limits:** per gebruiker (API, Redis-token-bucket) en per provider/model (BullMQ-limiter op basis van de registry).
- **Queries:** expliciete `select`, geen N+1, indexen op `(userId, createdAt)` en `(jobId, status)`, aggregaties in SQL.
- **Observability:** gestructureerde logs per attempt (duur, provider, model, tokens/kosten, fout) → tabel `ProviderCostLog` + Cloud Logging. Dashboards in admin.
- **Graceful shutdown** van de workers op SIGTERM: geen nieuwe jobs aannemen, lopende jobs afronden binnen de grace period van Cloud Run, anders terugzetten. Items die in `provider_pending` blijven staan, worden door de reconciler opgepakt.

---

## 7. Datamodel (kern)
`User`, `Session` · `Subscription` · `CreditAccount`, `CreditTransaction` · `Product`, `ProductImage` · `Avatar` · `AiModel` · `PromptPreset` (style/pose/setting/camera) · `Template` (config + version) · `GenerationJob`, `GenerationItem` (promptSpec JSON, versions, status), `GenerationAttempt` (providerRequestId, outcome, cost) · `MediaAsset` (+ `MediaVariant` per resolutie) · `MediaEdit` (layers JSON) · `OutboxEvent` · `ProviderCostLog`.

---

## 8. Infrastructuur
- **Lokaal (Docker Compose):** postgres, redis, fake-gcs-server, mailpit, stripe-cli, plus web, api en worker met hot reload.
- **Productie (alpha):** Cloud Run (web, api, worker apart; de worker met min-instances 1 en CPU always-on), Cloud SQL, Memorystore, een privé GCS-bucket, Secret Manager, Artifact Registry, en GitHub Actions (lint → boundaries → test → build → deploy).
- `.env.example` met alle sleutels. De echte keys vul je zelf in.

---

## 9. Fasering
0. **Fundament:** monorepo, packages, Docker Compose, boundary-checks, CI, observability-basis.
1. **Auth + app-shell:** login, testaccount, topbar, dashboard-skelet, i18n.
2. **Products:** bibliotheek met uploads via signed URLs.
3. **Models + prompt-library + Prompt Engine:** registry (seed OpenAI + Gemini), lagen, snapshot-tests.
4. **Credits + generation (single):** ledger, outbox, statusmachine, adapters, SSE.
5. **Media + editor:** virtueel grid, thumbnails, overlay-editor, tekstmodus `overlay`.
6. **Bulk generation:** batches, voortgang, rate limits, annuleren.
7. **Avatar Studio** + AvatarConsistencyLayer.
8. **Billing (Stripe)** → credits.
9. **Admin:** modelbeheer, kosten- en foutdashboard.
10. **Alpha-deploy** naar Cloud Run + smoke tests.

---

## 10. Verificatie
- **Unit (Vitest):** Prompt Engine-snapshots (template × model × tekstmodus × variatie), creditledger-scenario's (alle rijen uit de tabel in §4), statusmachine-transities.
- **Integratie** (Postgres + Redis in Docker, FakeAdapter): outbox-relay na een gesimuleerde crash, gedeeltelijk mislukte batch, annuleren, timeout → `uncertain` → één retry, webhook-idempotentie.
- **Chaos-tests:** de worker killen tijdens `provider_pending` → reconciler herstelt, en de credits kloppen.
- **E2E (Playwright, testaccount):** product → single image → media → overlay → download. Daarnaast: bulk van 20, avatar maken en gebruiken, SSE-reconnect (verbinding verbreken).
- **Stripe test mode** via `stripe listen`: abonnement → credits bijgeschreven.
- **Handmatig:** één echte generatie per model met je eigen keys, en het kostenlog controleren in admin.

## Wat ik van jou nodig heb (per fase)
OpenAI API-key, Google AI-key, een Google Cloud-project + service account, Stripe test-keys en de prijsplannen (namen, prijs, credits per maand, creditkosten per model). Die zet je zelf in `.env`.
