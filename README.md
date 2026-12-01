# Ellie.ai

AI content studio for TikTok Shop sellers: product photos generated from pre-prompt templates,
a product library, bulk generation, Avatar Studio and a media library with editor.

Full plan and architecture: [docs/PLAN.md](docs/PLAN.md).

## Stack

TypeScript monorepo (pnpm + Turborepo) · Next.js (web) · NestJS (api) · BullMQ worker · PostgreSQL +
Prisma 7 · Redis · Google Cloud Storage · Stripe · Docker · Google Cloud Run.

```
apps/      web · api · worker          thin shells (composition roots)
modules/   feature modules             each with contracts/ domain/ api/ server/ ui/ prisma/
packages/  shared infrastructure       core · config · db · storage · queue · ai-providers · observability · nest-kit
docker/    local infrastructure        postgres · redis · fake-gcs-server · mailpit · stripe-cli
```

## Getting started

Requirements: Node 24+, Docker Desktop, pnpm via Corepack (`corepack enable pnpm`).

```powershell
copy .env.example .env      # then set AUTH_SECRET (and your API keys later)
pnpm install
pnpm infra:up               # postgres, redis, GCS emulator, mailpit
pnpm db:generate
pnpm db:migrate
pnpm db:seed                # AI models, prompt presets, local test account (TEST_ACCOUNT_* in .env)
pnpm dev                    # web :3000 · api :4000 · worker :4100
```

Health: `http://localhost:4000/health/ready` (api) · `http://localhost:4100/health/ready` (worker) ·
mail UI `http://localhost:8025`.

`AI_FAKE_PROVIDERS=true` (default in `.env.example`) uses the free fake image provider: no external
calls and no costs.

## Quality gates

| Command | What it checks |
|---|---|
| `pnpm lint` | ESLint (typescript-eslint + prettier) |
| `pnpm boundaries` | Module architecture rules (`.dependency-cruiser.cjs`) |
| `pnpm typecheck` | `tsc` per package (Turborepo) |
| `pnpm test` | Vitest unit tests |
| `pnpm check` | All of the above (also run in CI) |

## Payments (Stripe test mode)

1. Put your **test** keys in `.env`: `STRIPE_SECRET_KEY=sk_test_…`.
2. Create the plan prices in your Stripe test account (safe to repeat):
   ```powershell
   pnpm billing:sync
   ```
3. Forward Stripe webhooks to your local API, and copy the `whsec_…` it prints into `.env` as `STRIPE_WEBHOOK_SECRET`:
   ```powershell
   docker compose -f docker/docker-compose.yml --env-file .env --profile stripe up -d stripe
   ```
   ```powershell
   docker compose -f docker/docker-compose.yml logs stripe
   ```
4. Restart the API, open **Account**, choose a plan and pay with test card `4242 4242 4242 4242`.
