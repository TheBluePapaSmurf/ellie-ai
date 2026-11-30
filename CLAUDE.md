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
- `pnpm test:int` runs pipeline tests against local Postgres (needs `pnpm infra:up`). CI runs them too.
- Dev on Windows: `node --watch` restarts kill in-flight jobs hard; recovery takes model timeout + 60s (redelivery) or ≤5 min (reconciler).
- `AI_FAKE_PROVIDERS=true` (default) = free fake images; set false in .env and restart the worker for real OpenAI/Gemini calls.

## Media & editor (phase 5)
- Media assets keep the ORIGINAL untouched; an edit is a JSON layer document (editor module) rendered server-side into the asset's "display" version (media module owns storage + variants).
- Browser editor and server renderer must agree: both use `TEXT_LAYOUT` (editor contracts) and the same fonts (Bricolage Grotesque / Instrument Sans; server loads TTFs from @expo-google-fonts via @napi-rs/canvas). Font size = fraction of image height (`cqh` in the browser).
- "overlay" text mode: the generation worker calls the editor's `OverlayApplier` after storing the image; overlay failure never fails or re-bills the item.
- Zip exports go through the outbox → `media` queue → `MediaExportProcessor`, streamed into storage (`StoragePort.openWriteStream`).
- Media grid is virtualised (@tanstack/react-virtual) and only loads 512px WebP thumbnails.
