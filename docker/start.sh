#!/bin/sh
# Entry point of the server image. Cloud Run sets PORT; secrets arrive as environment variables.
set -e
cd /app
case "$ROLE" in
  api)
    cd apps/api && exec node -r @swc-node/register src/main.ts
    ;;
  worker)
    cd apps/worker && exec node -r @swc-node/register src/main.ts
    ;;
  release)
    # One-off job per deploy: apply migrations, then reference data (idempotent, never overwrites admin edits).
    (cd packages/db && ./node_modules/.bin/prisma migrate deploy)
    cd apps/worker
    node -r @swc-node/register src/seed.ts
    # Stripe prices + Customer Portal for this environment (idempotent); skipped until Stripe is set up.
    if [ -n "${STRIPE_SECRET_KEY:-}" ]; then
      exec node -r @swc-node/register src/billing-sync.ts
    fi
    ;;
  *)
    echo "Unknown ROLE '$ROLE' (api | worker | release)" >&2
    exit 1
    ;;
esac
