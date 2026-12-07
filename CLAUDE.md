# Ellie.ai — working agreements

Plan & architecture: `docs/PLAN.md` (source of truth for scope and phasing).

## Architecture rules
- Modular monolith. Features live in `modules/<name>/` with layers `contracts/ domain/ api/ server/ ui/ prisma/ tests/` (see `modules/README.md`).
- Cross-module access ONLY via `contracts/`. Enforced by `pnpm boundaries`; never weaken a rule to make code pass.
- `domain/` is framework-free; infrastructure is injected through ports + DI tokens (`@ellie/nest-kit` tokens).
- Templates are declarative config; prompt text lives in the Prompt Engine layers and the prompt-library seed data.
- New AI models are Model Registry rows, not code. New providers = a `ProviderAdapter` in `packages/ai-providers`.
- Validation: one Zod schema in `contracts/`, used by both the frontend and the API (`ZodPipe`).

## Performance & reliability rules
- No N+1: explicit Prisma `select`/`include`; cursor pagination (`@ellie/core` pagination helpers).
- Files go through signed URLs (`StoragePort`), never streamed through the API.
- Database is the source of truth for job/item status; queue jobs are idempotent (jobId = entity id).
- Business change + outbox event in one transaction; never enqueue directly from a request.

## Tooling notes
- pnpm 12 via Corepack. Dependency build scripts must be approved (`allowBuilds` in pnpm-workspace.yaml).
- api/worker run TypeScript source with `@swc-node/register` (decorator metadata) using `tsconfig.runtime.json`.
- Prisma 7: module schemas are copied by `packages/db/scripts/sync-module-schemas.mjs`; run `pnpm db:generate` after schema changes.
- Tailwind scans `modules/` and `packages/ui` via `@source` in `apps/web/src/app/globals.css` (directory paths; globs failed).
- Auth: every API route requires a session (global SessionGuard); mark open routes with `@Public()`.
- Seeds: `pnpm db:seed` (apps/worker/src/seed.ts) inserts models + prompt presets idempotently; never overwrites admin edits. To change a preset, add a new `version` in modules/prompt-library/seed.
- Template example images: `modules/templates/previews/<id>.webp` (committed; `pnpm presets:previews --only=templates`). `pnpm db:seed` uploads them under content-hashed keys; the templates API reads the folder once at startup (`TemplateDto.previewUrl`, `GET /api/templates/previews` incl. internal templates such as the carousel for Daily Drops).
- Preset example images: `pnpm presets:previews` generates them ONCE (real Gemini Flash, ≈ $0.08 each; `--dry-run`, `--only=styles/anime`, `--force`) into modules/prompt-library/seed/previews (committed). `pnpm db:seed` uploads them per environment under content-hashed keys and links every version; no generation needed on deploy.
- Quality evaluation (see eval/README.md): `pnpm quality:eval --label=… [--pin=styles/ugc@1]` runs the fixed set in eval/quality-set.json through the real engine + models (paid; `--dry-run` first); `pnpm quality:compare --a=… --b=…` makes a blind A/B sheet. Judge a preset or engine change with it before shipping.
- Prompt text is server-only: `PresetDto`/`AiModelDto` must never carry fragments, rate limits or provider ids (tests enforce).
- Prompt Engine changes: update snapshots with `pnpm vitest run -u` and review the diff; bump `ENGINE_VERSION` when output changes.
- Run `pnpm check` before declaring work done.

## Production (phase 10) — see docs/DEPLOY.md
- GCP project `ellie-app-production` (europe-west4). One image (`docker/Dockerfile --target server`) runs API, worker and the `ellie-release` job (ROLE env, `docker/start.sh`); `--target web` is Next standalone and needs `API_URL` at BUILD time (rewrites are baked in).
- API and worker have internal ingress; web reaches the API through Direct VPC egress. Cloud SQL via unix socket (`?host=/cloudsql/...` in DATABASE_URL), Redis over the VPC.
- `infra/gcp/setup.sh` (idempotent infra) and `infra/gcp/deploy.sh` (build → release job → api → worker → web). Shell scripts must stay LF.
- Admins in production: `ADMIN_EMAILS` (registered users are promoted by the release job). No test account in production.

## Deploy notes (collect for phase 10)
- GCS bucket needs a CORS rule (origin = APP_URL, methods PUT/GET, header Content-Type) for direct browser uploads.
- GCS lifecycle rule: delete objects under `uploads/` older than 1 day (abandoned product uploads).
- GCS lifecycle rule: delete `.zip` objects (`matchesSuffix: [".zip"]`) older than 1 day — media zip exports; their download links last 15 minutes.
- Cloud Run service account needs `iam.serviceAccounts.signBlob` on itself to create V4 signed URLs.

## Generation pipeline (phase 4)
- Flow: API validates + builds prompts → ONE transaction (credit holds + job/items + outbox) → outbox relay (worker) → BullMQ → GenerationProcessor.
- Item status machine lives in `modules/generation/domain/lifecycle.ts`; never write statuses that `canTransition` doesn't allow.
- Retries are scheduled through the outbox (`requeue`), not BullMQ retries, so the DB stays the source of truth.
- Uncertain provider outcomes (possibly billed): max 1 retry; the user is charged once per item (hold per item).
- `pnpm test:int` runs pipeline tests against a SEPARATE database (`ellie_test`, override with TEST_DATABASE_URL; migrated automatically) so a running dev worker never races test data. Needs `pnpm infra:up`. CI runs them too.
- Dev restarts (nodemon, see nodemon.json) kill in-flight jobs hard on Windows; recovery takes model timeout + 60s (redelivery) or ≤5 min (reconciler). Don't use `node --watch`: it also watches node_modules and restarts spuriously on Windows.
- `AI_FAKE_PROVIDERS=true` (default) = free fake images; set false in .env and restart the worker for real OpenAI/Gemini calls.

## Media & editor (phase 5)
- Media assets keep the ORIGINAL untouched; an edit is a JSON layer document (editor module) rendered server-side into the asset's "display" version (media module owns storage + variants).
- Browser editor and server renderer must agree: both use `TEXT_LAYOUT` (editor contracts) and the same fonts (Bricolage Grotesque / Instrument Sans; server loads TTFs from @expo-google-fonts via @napi-rs/canvas). Font size = fraction of image height (`cqh` in the browser).
- "overlay" text mode: the generation worker calls the editor's `OverlayApplier` after storing the image; overlay failure never fails or re-bills the item.
- Zip exports go through the outbox → `media` queue → `MediaExportProcessor`, streamed into storage (`StoragePort.openWriteStream`).
- Editor extras: text `outline` (+`outlineWidth` em), `shadow`, inline `icon` (before first / after last word) and free `stickers`. Icon/sticker shapes are Lucide paths in `modules/editor/contracts/icons.ts`, GENERATED by `node modules/editor/scripts/build-icons.mjs` (browser draws `<path d>`, server `Path2D`: same data). Stickers render under the text.
- Media grid is virtualised (@tanstack/react-virtual) and only loads 512px WebP thumbnails.
- Deleting media: `deletedAt` + a `purge` job on the media queue in ONE transaction (image hidden at once); `MediaPurgeProcessor` removes every stored object (`assetStorageKeys`: original, display version, all thumbnails), calls `MediaPurgeListener`s (editor drops its document) and then deletes the row. Avatar portraits can't be deleted here.
- Outbox dedupe keys become BullMQ job ids: no `:` (writeOutbox rejects them). A message the queue refuses is retried with backoff and never blocks the rest of the outbox.

## Bulk & limits (phase 6)
- Single and bulk share ONE creation path (`GenerationService.createJob`); single = one product line. Items carry their own `productId`.
- Large batches are staggered at creation (`domain/schedule.ts`, from registry rpm/concurrency) via outbox `availableAt`.
- Hard limits are shared across workers in Redis (`@ellie/queue` Limiter): per-model concurrency (leases), per-model requests/minute (window), per-user concurrency (fairness). No capacity → the item is deferred via the outbox; a deferral is NOT an attempt and costs nothing.
- API rate limits: `@RateLimit({ name, limit, windowSeconds })` from nest-kit (per user, Redis); 429 + Retry-After.
- Bulk cancel releases all held credits in one batch (`CreditLedger.releaseMany`).
- Live progress UI polls while SSE is down and reopens a connection the browser gave up on.

## Avatars (phase 7)
- An avatar = attributes (prompt-library "avatars" preset keys) + an identity portrait. The portrait is a normal generation job (`purpose: 'avatar'`, internal template `avatar-portrait`, no product) so credits, outbox and recovery apply; its media asset has `kind: 'avatar'` and is hidden from the library.
- Generation declares the ports it needs (AvatarSource, GenerationRequester, GenerationCompletionListener in generation contracts); the avatars module implements them. This avoids a package cycle between the two modules.
- Portrait job ids are pre-assigned and stored on the avatar BEFORE the job starts (`pendingJobId`), so a fast completion can't be missed; the listener only applies results for the current pending job.
- Person-with-product uses the portrait as AVATAR_IDENTITY_REFERENCE when the model supports that role; otherwise the avatar is described in text.
- Attribute groups are defined ONCE: `AVATAR_GROUPS` in prompt-library contracts (order = description order); avatars and Prompt Engine import it. `features`, `distinctiveFeatures`, `accessories` are multi-choice (lists, max 3). Option presets may carry `data.genders` (e.g. facial hair → male); validation and the Studio respect it. Only female/male (non-binary retired via a disabled v2).
- Never change an existing avatar preset's text in place (existing avatars must keep their description): add options or new versions. Each option has a preview tile (`pnpm presets:previews --only=avatars`).

## Billing (phase 8)
- Plans live in `billing_plans` (seed: modules/billing/seed/plans.json); `pnpm billing:sync` creates/links Stripe prices per environment (lookup key includes amount → a price change creates a new Stripe price).
- Stripe is behind a `BillingGateway` port; webhooks are normalised into provider-neutral `BillingEvent`s (Stripe moved period/price fields in recent API versions — only stripe-gateway.ts knows the payload shapes).
- Webhooks: signature over the RAW body (`rawBody: true` in main.ts), each Stripe event id applied once (`stripe_events`), credits granted once per invoice (`invoice:<id>` idempotency key).
- Credits: plan credits are a bucket (`subscription_remaining`) spent first and expired at renewal — never credits held for running generations; starter credits never expire.
- Credit scale (docs/research/credit-pricing.md): 1 credit ≈ €0.01; credits per image = provider cost × 1.05 / (1 − 0.65 margin) / Business net €/credit. Seeds never update existing rows: change prices for existing environments with a data migration (see `20261204090000_credit_scale_x10`).
- Without STRIPE_SECRET_KEY the billing page shows plans but checkout/portal answer 503 "not set up".

## Admin (phase 9)
- `/admin` is for `role: 'admin'` only: the web layout answers 404 for others and every endpoint carries `@RequireRole('admin')`. The seeded test account is an admin.
- Admin write paths live in their OWNER module (`models` → PATCH /api/admin/models/:key, `billing` → PATCH /api/admin/plans/:key, prompt-library `PresetAdmin`); the `admin` module only composes read-only stats ports (GenerationStats, CreditStats, BillingStats, UserStats) and adds cross-module rules.
- Registry/preset edits invalidate caches on EVERY process via `INVALIDATION_BUS` (Redis pub/sub, topics in `@ellie/queue` `InvalidationTopic`); the worker subscribes too.
- Preset edits always insert version N+1; the newest version decides (disabled newest = preset off). Disabling a preset a template uses is refused.
- Provider cost is an estimate: `params.costPerImageUsd` on the model × (succeeded + uncertain attempts). Unset = shown as "—".
- A plan price change moves the old Stripe price to `legacyPriceIds` (existing subscribers keep mapping to the plan) and creates a new Stripe price when Stripe is configured.
- Overview periods are whole UTC days ending today (`periodStart`/`fillDays`), so the chart always has one bar per day.

## Studio (layout, prompt, voice)
- Single and bulk share one layout (`StudioWorkspace`): settings panel left (product, template, avatar, text, scene), the generation large in the middle, `PromptBar` at the bottom (prompt, voice, model, format, amount). Quality isn't offered: requests use the model's first quality option.
- Studio defaults: the listed templates use style `ugc` (templates 1.1.0); the model picker preselects the first model by `sortOrder` (GPT Image 2.5 Flare, sortOrder 5). `AiModel.badge` (`best-results`, admin checkbox) shows "★ Best results" next to a model; set on existing rows by migration, seeds only cover fresh databases.
- Scene "Automatic": an overridable category WITHOUT a template default is left to the model (`autoCategories` → `ArtDirectionLayer`, `PromptSpec.autoScene`); templates 1.2.0 keep only style (and pose) defaults. Batches vary automatic scenes with seeded shot ideas in `VariationLayer`.
- Headline suggestions: `POST /api/copy/headlines` (generation api `HeadlineService`, rate-limited, free, nothing stored) → `HEADLINE_WRITER` (prompt-engine `domain/headline-writer.ts`: problem-question headlines, no invented claims). Fake mode answers with `sampleHeadlines`. On-image text limits: `TEXT_LIMITS` (prompt-engine contracts).
- Generate is two steps: the first click shows the credit preview, the second confirms. Keep it that way — it's the user's guard against spending credits by accident.
- The Studio prompt is `prompt` in `GenerationSettings` → `PromptInput.brief` → `BriefLayer` (section `brief`, after the scene). Empty prompt = identical output to before; ENGINE_VERSION 1.1.0 added it.
- Voice prompts: browser records (MediaRecorder) → `POST /api/generations/transcriptions` with the raw audio as body (`audio/*` raw parser in main.ts, max 4 MB / 2 min) → `Transcriber` port in `@ellie/ai-providers` (OpenAI `OPENAI_TRANSCRIBE_MODEL`, fake when AI_FAKE_PROVIDERS). Deliberate exception to "files via signed URLs": clips are small, transient and never stored.


## Carousels (product focus)
- Two steps. 1) `POST /api/carousels/plan`: a text model (registry row with capability `text`, adapter `TextModelAdapter` in @ellie/ai-providers) studies the product + cover photo and returns a `CarouselPlan` (prompt-engine contracts; planner instructions in prompt-engine `domain/carousel-planner.ts`). Free, rate-limited, not stored; one quiet retry. 2) `POST /api/generations/carousel` with the (edited) plan → `GenerationService.createJob` (type `carousel`, internal template `product-carousel`, 3 items, item index = slide: problem/solution/conversion).
- Slide copy is painted in by the image model via `CarouselSlideLayer`; TextLayer/BriefLayer don't apply to slides. Each slide names its exact texts as the ONLY words in the design and the close-up inset is photo-only (ENGINE_VERSION 1.9.0): image models otherwise add their own captions. `CRISP_TEXT` (brand-look.ts) asks for vector-clean text with no glow, halo or smudged paint on slides and in-model text (1.10.0). The problem slide never gets product references.
- Same person: with a saved avatar all slides run in parallel on its portrait. Without one, slides 2–3 start `blocked` (no outbox message) with a `carousel-slide-1` placeholder reference; slide 1's success transaction releases them with slide 1's image as identity reference (only for models validated for that role; otherwise the plan persona carries it). Slide 1 failing for good fails them and releases their credits.
- `blocked` is a real item status: cancel and the active-items limit include it; never write it for anything but chained slides.
- Slide text modes (`CreateCarouselInput.textMode`, default `overlay`; Studio "Slide text"). `overlay`: a full-bleed, text-free photo in the job's shape (3:4) whose FOCUS (person, product, inset) the prompt keeps inside the safe area (`OVERLAY_SPACE`: centred on problem/solution, right half on the sales slide); text may leave the safe zone but NEVER covers the focus. The spec carries `slideOverlay` (copy per role, offer resolved). After generation the worker measures the focus: `TextModelFocusLocator` (generation server) → first text model (vision) with `FocusFinderV1` (prompt-engine domain/focus-finder.ts: boxes on a 0–1000 grid; positions only, never who someone is; fake mode `fakeFocusAnswer`) → `OverlayApplier.applySlideOverlay` with `content.focus`. `carouselLayers` (editor domain) merges boxes stacked in one column (a person), then places each block (heading top, captions/price+CTA bottom, sales column top) in the first free span beside the focus, shrinking a little if needed; no room or no measurement = the fixed zones. Captions, lines and benefits are plain white text with a drop shadow (no panel); headings, badges and buttons keep their fills. Measurement or overlay failure never fails or re-bills the item. `in-model`: CarouselSlideLayer paints the copy. EditDocument allows 16 text layers.
- Fake mode: the API's text model answers with `fakeCarouselPlanAnswer` (prompt-engine api), so the whole flow works offline.

## Copy principles (carousels, headlines)
- Text-model copy is written from ONE shared block: `COPY_PRINCIPLES` (prompt-engine `domain/copy-principles.ts`, our own wording: one buyer, every line/slide earns the next, concrete details only from the product information, answer the buyer's doubt, no empty praise). Change the principles there, not per writer.
- `CarouselPlannerV2` makes the model fill a hidden `strategy` (buyer, moment, open question, doubt, details) before the slides; parsing drops it, the Studio only sees `CarouselPlan`. `HeadlineWriterV2` has no fixed example headlines. V1 classes stay as the A/B baseline (their `review` returns nothing).
- `review` (deterministic checks in `domain/copy-check.ts`: bare-label hook, product on slide 1, empty praise, numbers not in the product information — digits and written-out numbers like "één", minus words that are usually not numbers (`NOT_A_CLAIM`) —, invented urgency/scarcity (`URGENCY`: "zolang de deal loopt", "op = op"; allowed only when the seller's direction names a deadline, `TIME_BOUND`), long lines, emojis) drives ONE rewrite via `draftWithReview` (generation `server/text-draft.ts`); never a hard failure. The first usable draft is kept if the rewrite fails or is worse. Max two text-model calls per request.
- Judge a principles/writer change with `pnpm copy:eval` + `pnpm copy:compare` (eval/README.md: copy-set.json, `--writer=v1|v2`) before shipping. The fake text-model answers live in prompt-engine `domain/fake-answers.ts` (re-exported by api and server).

## Brand house style
- `BrandStyle` (prompt-engine contracts; palette roles primary/secondary/accent/text/background, typography, graphicStyle, mood, source detected|edited) is saved per product (`products.brand_style`). Products depends on prompt-engine contracts, never the reverse.
- Detection (`BrandStyleService`, products api; `POST /api/products/:id/brand-style/detect`): exact colours from the photos via `extractPalette` (@ellie/imaging), then a text model (BrandStyleAnalyst, prompt-engine domain) assigns roles and describes type/graphics/mood; `ensureReadable` enforces WCAG ≥ 4.5 text/background. An `edited` style is never replaced without `force`.
- Runs automatically: the product page detects when there is no style (and after a cover change, unless edited); carousel planning calls `BrandStyleProvider.ensure`. Generation itself never waits for detection.
- Used by: CarouselSlideLayer and in-model TextLayer via `brandLook()` (no style = neutral look, unbranded output unchanged); `PromptSpec.brandPalette` → overlay text colours (`defaultLayers` palette). The Studio product picker shows the palette strip.
- Text-model calls take 10–40 s: `experimental.proxyTimeout` is 120 s in apps/web next.config (the default 30 s cut detection off). `TEXT_MODELS`/`TRANSCRIBER` are nest-kit tokens provided by `apps/api/src/ai.module.ts`.

## Prices & offers
- `Product.priceCents` = standard price (euro cents). An `Offer` (prompt-engine contracts) combines ONE price action (`price.kind`: none | standard | sale | percent) with an optional `bundle` ("1+1 GRATIS") and optional `freeShipping`; at least one must be set. Sale and percent never combine (both are "the new price"). Offers are chosen per generation and resolved ONLY by `formatOffer` against the product's price (also used by the Studio preview) into `OfferText` {price, wasPrice, deal, bundle, shipping}, so prompt, overlay and preview always show the same words.
- Single/bulk: `text.offer` (+ `text.language` for deal/shipping wording) → `context.texts` → TextLayer (in-model) or `PromptSpec.overlayText` → editor `defaultLayers` (roles `was-price` with `strike`, `shipping`, `deal` for both badges). A fixed sale price is single-product only.
- Carousels: `offer` on the carousel input → shown on the conversion slide only (`priceBlock`); the planner is told about the deal but never writes prices itself, nor deadlines or scarcity (we don't know when a deal ends; planner 2.2.0).

## Self avatars ("Myself")
- `Avatar.kind` = `fictional | self`; one non-deleted self avatar per user (partial unique index `avatars_one_self_per_user`). Its photos live in `avatar_photos` (3–12, position 0 = main photo), ingested from direct uploads via `ingestUploadedImage` (@ellie/imaging; shortest side ≥ 768 px, duplicates refused). The photo grid UI is shared with products (`PhotoGrid`/`usePhotoUploads` in @ellie/ui); upload-list planning is `planImageList` in @ellie/core.
- Consent: creating or re-saving photos requires `consent: true` (stored as `consentAt` + `consentVersion` = `SELF_AVATAR_CONSENT_VERSION`; bump it when the consent text changes). Every generation with a self avatar requires `selfConsent: true` (PromptBar's "This avatar is me" check); `GenerationService` refuses without it. No face recognition/celebrity check: that would be biometric processing.
- Only models with `AVATAR_IDENTITY_REFERENCE` can use a self avatar (UI filters, API and Prompt Engine refuse). Portrait: the photos are the identity references; later images: portrait + up to 2 photos, the product gets the remaining reference slots. `SELF_FLATTERING` replaces `PERSON_APPEAL`; the name never goes into a prompt.
- Photos are private (owner-only signed URLs, never in Media or admin). Deleting the self avatar hard-deletes the rows and writes a `purge-objects` media job (photos, thumbnails, portrait asset) in the same transaction; removed photos on update are purged the same way.

## Daily Drops (modules/daily)
- Access: admins and custom-plan customers only (`mayUseDailyDrops`, daily domain; `DailyAccess` reads roles via `USER_DIRECTORY.findMany` and plans via `CUSTOM_PLAN_MEMBERS`). `DailyAccessGuard` on every daily endpoint (403), `GET /api/daily/access` for the web (menu item + `daily/layout.tsx` 404), and `DailyMaintenance.startDue` skips schedules of users without access (settings kept).
- Opt-in per user (`daily_schedules`): products/day (1–50), local hour + IANA time zone, model, language, optional FICTIONAL avatar (self avatars are refused: nobody confirms consent for an automatic run), template mix from `DAILY_TEMPLATES` (product-only, person-with-product, whatsapp-status, product-carousel).
- Worker: BullMQ job scheduler `daily-tick` (Maintenance queue, every 15 min) → `DailyMaintenance.startDue()` claims the day (`lastRunDate`) and writes a `daily` outbox message in ONE transaction → `Daily` queue → `DailyRunner.run`. "Run now" (API, two steps: preview → confirm) writes the same message via `queueRun`.
- Pick (domain/selection.ts, seeded `userId:runDate`): pins ("extra in the next drop", optional deal, consumed by the run) → favourites (`products.favorite`, always in) → the rest, least recently in a drop first. `assignTemplates` is balanced and never repeats a product's previous template (when another is allowed). `planJobs` groups into jobs: one per template, one per carousel product, one per product with its own deal; WhatsApp Status shows the standard price when set.
- Idempotent: `daily_runs` unique (user, local date); entries get pre-assigned job ids, so a retried run only requests jobs that don't exist yet. Not enough credits for the whole drop = run `skipped` (nothing created, pins kept).
- Jobs go through the normal pipeline via `GenerationRequester.requestDailyBatch/requestDailyCarousel` → `purpose: 'daily'` → media assets `kind: 'daily'` (never in the library). Carousels skip the Studio's review: the text model's plan is used as is.
- Creation logic lives in `generation/server/job-creator.ts` (`JobCreator`) + `server/carousel-planning.ts`; the API's `GenerationService`/`CarouselPlanningService` only add Nest DI. The worker composes them by hand (it may only use `server/`).
- Pins ("extra in the next drop") use the Studio's full deal editor (`DealEditor` in generation ui, plugged in by the page): price action incl. a fixed sale price, bundle buy N + M free, free shipping, combined freely. A deal is validated against the product's price (`formatOffer`) when pinned.
- Call to action: every caption and the carousel's conversion button end with `CART_CTA[language]` ("Nu verkrijgbaar via het winkelmandje"; prompt-engine contracts). The copywriter is told to and `parse` enforces it (`withCartCta`); the planner doesn't write the button text (the layer paints `CART_CTA`), the plan editor shows it read-only. No "AI generated" label in captions or images: TikTok's post setting covers that.
- Captions + hashtags: `PostCopywriterV1` (prompt-engine domain), 10 posts per text-model call; best effort (a post without copy keeps its image).
- After 24 h (`expiresAt`), `DailyMaintenance.sweepExpired()` cancels unstarted items, deletes the images via `MediaRetention.removeForJobs` (deletedAt + purge outbox in one transaction), clears captions and marks the run `expired`. Entries stay as rotation history; expired runs are swept once more within a day for images that finished late.
## Batch delivery & revisions ("Adjust")
- Bulk and carousels offer Economy (`delivery: 'batch'`, the Studio default there) or Fast (`direct`). Price via `creditCostFor(model, quality, delivery)` (batch = half, rounded up); the UI uses the same rule (`batchCreditCost`). Single images and revisions are always direct. Rationale and margins: docs/research/revisions-and-margin.md.
- Batch items: the worker calls `ProviderAdapter.submitBatch` (one provider batch per item), sets `provider_pending` + `batchSubmittedAt` and polls via outbox messages (`schedulePoll`, `nextBatchPollMs`); a queue message for a `provider_pending` batch item is a POLL, not an attempt. The reconciler and abandoned-item recovery skip waiting batch items. A batch that didn't run (expired/unavailable, > `BATCH_MAX_WAIT_MS`) switches the item to `direct` and goes through the normal retry policy. Fake mode: `FakeImageAdapter` batches finish after `batchLatencyMs`.
- Revisions: `POST /api/generations/items/:itemId/revisions`; free (no credit hold), `FREE_REVISIONS_PER_IMAGE` = 3 per original image across its chain (failed/cancelled don't count), then refused. A revision is an item in the SAME job (`revisionOfItemId`/`revisionRootId`/`revisionMode`); views nest them as `versions` of the original, `JobViews.item` always returns the original, and `refreshJobStatus` derives the outcome from originals only (`deriveJobStatusWithRevisions`). Never give revision items their own job.
- Adjust = `EDIT_SOURCE` reference (models with capability `editing`) + `PromptBuilder.revise` (prompt-engine `domain/revision.ts`). Overlay text is re-applied by the worker as usual; a self-avatar job needs `selfConsent` again for each revision.


## Fill in from a shop page (TikTok Shop & co.)
- `POST /api/products/read-details` (products api `ProductDetailsService`; rate-limited, free) takes pasted text (≤ 10.000 chars, may contain a TikTok Shop link) and/or ≤ 4 screenshots (normal upload keys, deleted after reading) → `PRODUCT_DETAILS_READER` (prompt-engine `domain/product-details-reader.ts`: page text and listing title are data, regular price not the sale price, euro prices only) → pre-filled form; the seller saves.
- TikTok Shop links: `TikTokLinkReader` (products server, `SHOP_LINK_READER` port) works like a link-preview service: follows the share redirect (https TikTok hosts only, checked on every hop; honest `EllieLinkPreview` user agent; no retries) and takes TikTok's own preview data (`og_info` in the redirect, else the page's og tags): title + product photo (asked at 1200 px from TikTok's image CDN only). Never the price or a full description: those load behind a bot check we never try to pass (`unreadable` → hint to paste text/screenshots). The photo is stored as the user's upload and added to the form's photos (`usePhotoUploads.addUploaded`). Other shops' links alone are refused (`hasTikTokLink`/`onlyLinks`).
- Full data (exact standard price, all photos) comes from the seller's OWN connected TikTok Shop: module `shop-connections` (Open API 202309, per-seller OAuth). `ProductDetailsService` asks `SHOP_CATALOG.findProduct(userId, productId)` (shop-connections contracts) for the link's product id first; `found` → source `shop` (price from `regularPriceCents`, never a sale price; up to 4 photos); otherwise the link preview with a `shopNotice` (connect / not-in-shop / reconnect / unavailable). The shop's price overrides the model's.
- `shop-connections`: OAuth state HMAC-signed (15 min, must match the session user), tokens AES-256-GCM encrypted (keys derived from AUTH_SECRET), refreshed 10 min before expiry. Only `server/tiktok-shop-gateway.ts` knows TikTok's URLs, signing and payloads (VERIFY markers: check against a development shop). Without `TIKTOK_SHOP_*` keys: `DemoShopGateway` in development (consent skipped, sample product with a sale price), feature hidden in production. Going live: docs/DEPLOY.md → "TikTok Shop".
- Text-model calls in products share `askTextModel` (products `server/text-model-call.ts`: first text model, one quiet retry).

## TikTok Studio scheduler (Chrome extension, modules/post-scheduler + apps/extension)
- Admin-only for now: download in Admin → Extension (the API zips `apps/extension/dist/template` with APP_URL filled in, `ExtensionPackager`; signed URL), connect at `/admin/extension/connect` (page ↔ content script via same-window `postMessage`; the token is never in a URL).
- Auth: `extension_tokens` (auth module; SHA-256 hash only, prefix `ellie_ext_`, revocable). `SessionGuard` accepts `Authorization: Bearer` ONLY on routes marked `@ExtensionAccess()` (nest-kit); anywhere else a Bearer header is a 401.
- Flow: `DAILY_POSTS.completeDrop` (daily contracts; a drop counts once `dropInProgress` is false, display versions = with overlay text, signed fresh) → `POST /api/post-scheduler/claim` creates the drop's tasks ONCE (`tiktok_post_tasks`, unique entry id; unusable entries `skipped`) with `planSlots` times (domain/slots.ts: random, seeded by run id, 5-minute grid, 07:00–23:00 in the schedule's time zone, ≥ 20 min apart, ≥ 20 min ahead, overflow to the next day) and leases one task (15 min, max 3 attempts; a time that came too close moves to `nextFreeSlot`). `result`: scheduled | failed (attempt) | blocked (logged out/tab: claim given back). Unscheduled tasks of an expired drop show as `expired`.
- The extension NEVER posts: it schedules (TikTok publishes at the time). Test mode fills everything and stops before "Schedule" (reports `blocked`/test-mode and pauses automatic runs). It uses the user's own TikTok session; never stores or types a TikTok password.
- TikTok Studio DOM knowledge lives ONLY in `apps/extension/src/studio/selectors.ts` (captured form: `tests/studio-fixture.html`, checked by `selectors.test.ts`). Description = caption + hashtags (`postDescription`, ≤ 4000); the "AI-generated content" switch is turned on; product link via Add link → Products → search `Product.tiktokProductId` (products; filled from a TikTok Shop link or typed) — not found = scheduled without link (`productLinked: false`).
- The extension imports `@ellie/mod-post-scheduler/contracts/extension` (zod-free, keeps bundles small); depcruise rule `extension-uses-contracts-only`. `pnpm extension:build` → `dist/unpacked` (Load unpacked, `EXTENSION_APP_URL`, default localhost:3000) and `dist/template`.
- Local databases may hold leftover `scheduled_posts` / `extension_keys` / `extension_releases` tables from an abandoned experiment: they're not in any schema; ours is `tiktok_post_tasks`.

## WhatsApp chats (Studio → WhatsApp)
- Two steps, like carousels. 1) `POST /api/chats/plan` (generation api `ChatPlanningService`; free, rate-limited, not stored) → `CHAT_WRITER` (prompt-engine `domain/chat-writer.ts`, hidden `strategy` first) returns a `ChatScript` (prompt-engine contracts: `contactName`, `before` messages, product `card` {title, subtitle, scene}, `after` messages; sender `friend` | `me`). Story: the friend notices what the product does and is jealous/doubts the price, "me" shares the deal, sends the card, friend can't believe it, the LAST message is "me" pointing to the shopping cart. `reviewChatScript` (copy-check) drives one rewrite: emoji ≤ 1 per message, only numbers from the product info or the offer, no price without an offer.
- 2) `POST /api/generations/chat` → `GenerationService.createJob` (type `chat`, internal template `whatsapp-chat`, subject `chat-screenshot`, 9:16, 1–4 versions of the same chat). The IMAGE MODEL draws the whole screenshot (`ChatScreenLayer`), copy included, with the product photo as reference for the card photo; the card price comes from the optional `offer` (resolved like everywhere else). Text, safe-area and scene layers don't apply to chats. No editor overlay.
- WhatsApp-style look only: no WhatsApp logo or app name in the image (negatives). UI words in the chat's language: `CHAT_UI_WORDS` (shared by prompt and Studio preview). The Studio editor (`ChatScriptEditor`) shows the chat as bubbles you type in.

## Custom plan (pay-as-you-go at cost)
- Module `custom-plans`. An admin assigns it per user in /admin → Users (`PUT/DELETE /api/admin/users/:userId/custom-plan`; the list is the admin module composing auth `UserDirectory` + `CustomPlanDirectory` + `BillingStats.subscriptionsOf`). Terms: margin % (default 0) and an optional monthly cap in € (UTC calendar month).
- Funding goes through the credits ledger: `PrismaCreditLedger` asks the `MeteredFunding` port (credits contracts, `METERED_FUNDING`, implemented by `PrismaMeteredFunding`) first. A custom-plan user's hold becomes a `usage_charges` row (id = item id, price snapshot in micro-euros); capture/release/releaseMany settle it exactly once; the credit balance is untouched (it comes back if the plan is removed). Generation and Daily Drops stay plan-agnostic.
- Every `CreditHold` carries `providerCostUsd` (model `costPerImageUsd`, batch = half) and `modelKey`. Price = `usagePriceMicros` (custom-plans contracts): cost × `USD_EUR_RATE` × 1.05 cloud overhead × (1 + margin). A model without `costPerImageUsd` is refused on a custom plan. Revisions place a 0-credit hold: free for credit users, billed at cost on a custom plan.
- `costPerImageUsd` = official per-token price × tokens measured per image (`generation_attempts`); table and sources in docs/research/credit-pricing.md. Change it for existing environments with a data migration that only touches rows still on the old value.
- Cap check under a `FOR UPDATE` lock on the plan row (held + captured this month + new ≤ cap) → `PAYMENT_REQUIRED` with `details.reason: 'monthly_cap'`. Up-front checks (Daily Drops) use `ledger.canCover`, never `balance().available`.
- Invoicing: billing `UsageInvoicer` (worker, Maintenance scheduler `usage-invoice`, every 6 h) claims captured, uninvoiced charges from before the current UTC month and creates a pending `usage_invoices` row in ONE transaction, then calls `BillingGateway.createUsageInvoice` (one line per model in cents, `pending_invoice_items_behavior: exclude`, idempotent per row, searches Stripe for an earlier attempt first). Pending rows are retried; < €0.50 carries over. `invoice.paid` with `metadata.usageInvoiceId` marks it paid (never grants credits). Deploy notes: docs/DEPLOY.md → "Custom plans".
- UI: `CreditBalanceDto.funding` (`credits` | `custom`) switches the Studio to € prices (`useSpending`, `GET /api/custom-plan`), the badge to "Pay per use" and /account to the usage card (`CustomPlanUsage`, plugged into `BillingPage` by the page) + invoices. The Studio keeps its two-step Generate.
