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
- Prompt text is server-only: `PresetDto`/`AiModelDto` must never carry fragments, rate limits or provider ids (tests enforce).
- Prompt Engine changes: update snapshots with `pnpm vitest run -u` and review the diff; bump `ENGINE_VERSION` when output changes.
- Run `pnpm check` before declaring work done.

## Deploy notes (collect for phase 10)
- GCS bucket needs a CORS rule (origin = APP_URL, methods PUT/GET, header Content-Type) for direct browser uploads.
- GCS lifecycle rule: delete objects under `uploads/` older than 1 day (abandoned product uploads).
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
- Media grid is virtualised (@tanstack/react-virtual) and only loads 512px WebP thumbnails.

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

## Billing (phase 8)
- Plans live in `billing_plans` (seed: modules/billing/seed/plans.json); `pnpm billing:sync` creates/links Stripe prices per environment (lookup key includes amount → a price change creates a new Stripe price).
- Stripe is behind a `BillingGateway` port; webhooks are normalised into provider-neutral `BillingEvent`s (Stripe moved period/price fields in recent API versions — only stripe-gateway.ts knows the payload shapes).
- Webhooks: signature over the RAW body (`rawBody: true` in main.ts), each Stripe event id applied once (`stripe_events`), credits granted once per invoice (`invoice:<id>` idempotency key).
- Credits: plan credits are a bucket (`subscription_remaining`) spent first and expired at renewal — never credits held for running generations; starter credits never expire.
- Without STRIPE_SECRET_KEY the billing page shows plans but checkout/portal answer 503 "not set up".

## Admin (phase 9)
- `/admin` is for `role: 'admin'` only: the web layout answers 404 for others and every endpoint carries `@RequireRole('admin')`. The seeded test account is an admin.
- Admin write paths live in their OWNER module (`models` → PATCH /api/admin/models/:key, `billing` → PATCH /api/admin/plans/:key, prompt-library `PresetAdmin`); the `admin` module only composes read-only stats ports (GenerationStats, CreditStats, BillingStats, UserStats) and adds cross-module rules.
- Registry/preset edits invalidate caches on EVERY process via `INVALIDATION_BUS` (Redis pub/sub, topics in `@ellie/queue` `InvalidationTopic`); the worker subscribes too.
- Preset edits always insert version N+1; the newest version decides (disabled newest = preset off). Disabling a preset a template uses is refused.
- Provider cost is an estimate: `params.costPerImageUsd` on the model × (succeeded + uncertain attempts). Unset = shown as "—".
- A plan price change moves the old Stripe price to `legacyPriceIds` (existing subscribers keep mapping to the plan) and creates a new Stripe price when Stripe is configured.
- Overview periods are whole UTC days ending today (`periodStart`/`fillDays`), so the chart always has one bar per day.
