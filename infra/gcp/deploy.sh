#!/usr/bin/env bash
# Builds the images and rolls out a release: release job (migrations + seed), then API, worker, web.
# Used by GitHub Actions (.github/workflows/deploy.yml) and for manual deploys:
#
#   PROJECT_ID=ellie-app-production bash infra/gcp/deploy.sh
#
# Optional: TAG (default: git short sha), ADMIN_EMAILS (users promoted to admin), OPENAI_PROJECT_ID,
# GCP_BILLING_EXPORT_TABLE (project.billing_export.gcp_billing_export_v1_…, docs/DEPLOY.md),
# SKIP_BUILD=1 (reuse images already pushed for TAG).
set -euo pipefail

: "${PROJECT_ID:?set PROJECT_ID}"
REGION="${REGION:-europe-west4}"
TAG="${TAG:-$(git rev-parse --short HEAD)}"
PROJECT_NUMBER=$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')
REGISTRY="${REGION}-docker.pkg.dev/${PROJECT_ID}/ellie"
SERVER_IMAGE="${REGISTRY}/server:${TAG}"
WEB_IMAGE="${REGISTRY}/web:${TAG}"
API_URL="https://ellie-api-${PROJECT_NUMBER}.${REGION}.run.app"
APP_URL="${APP_URL:-https://ellie-web-${PROJECT_NUMBER}.${REGION}.run.app}"
RUNTIME_SA="ellie-runtime@${PROJECT_ID}.iam.gserviceaccount.com"
WEB_SA="ellie-web@${PROJECT_ID}.iam.gserviceaccount.com"
CLOUD_SQL=$(gcloud sql instances describe ellie-db --project="$PROJECT_ID" --format='value(connectionName)')
REDIS_HOST=$(gcloud redis instances describe ellie-redis --region="$REGION" --project="$PROJECT_ID" --format='value(host)')

step() { printf '\n== %s\n' "$*"; }

if [ "${SKIP_BUILD:-}" != "1" ]; then
  step "Build and push images (${TAG})"
  gcloud auth configure-docker "${REGION}-docker.pkg.dev" --quiet >/dev/null
  docker build -f docker/Dockerfile --target server -t "$SERVER_IMAGE" .
  docker build -f docker/Dockerfile --target web --build-arg "API_URL=${API_URL}" -t "$WEB_IMAGE" .
  docker push "$SERVER_IMAGE"
  docker push "$WEB_IMAGE"
fi

# Shared by API, worker and release job. Secrets come from Secret Manager, never from the image.
ENV_VARS="NODE_ENV=production,LOG_LEVEL=info,APP_URL=${APP_URL},REDIS_URL=redis://${REDIS_HOST}:6379"
ENV_VARS+=",GCS_BUCKET=${PROJECT_ID}-media,GCS_USAGE_LOG_BUCKET=${PROJECT_ID}-media-logs,GCS_PROJECT_ID=${PROJECT_ID},AI_FAKE_PROVIDERS=false"
[ -n "${OPENAI_PROJECT_ID:-}" ] && ENV_VARS+=",OPENAI_PROJECT_ID=${OPENAI_PROJECT_ID}"
[ -n "${GCP_BILLING_EXPORT_TABLE:-}" ] && ENV_VARS+=",GCP_BILLING_EXPORT_TABLE=${GCP_BILLING_EXPORT_TABLE}"
SECRETS="DATABASE_URL=DATABASE_URL:latest,AUTH_SECRET=AUTH_SECRET:latest,OPENAI_API_KEY=OPENAI_API_KEY:latest"
# Payments switch on once both Stripe secrets exist (docs/DEPLOY.md → "Payments (Stripe)").
if gcloud secrets describe STRIPE_SECRET_KEY --project="$PROJECT_ID" >/dev/null 2>&1   && gcloud secrets describe STRIPE_WEBHOOK_SECRET --project="$PROJECT_ID" >/dev/null 2>&1; then
  SECRETS+=",STRIPE_SECRET_KEY=STRIPE_SECRET_KEY:latest,STRIPE_WEBHOOK_SECRET=STRIPE_WEBHOOK_SECRET:latest"
fi
# "Connect TikTok Shop" switches on once all three Partner Center secrets exist (docs/DEPLOY.md → "TikTok Shop").
if gcloud secrets describe TIKTOK_SHOP_APP_KEY --project="$PROJECT_ID" >/dev/null 2>&1   && gcloud secrets describe TIKTOK_SHOP_APP_SECRET --project="$PROJECT_ID" >/dev/null 2>&1   && gcloud secrets describe TIKTOK_SHOP_SERVICE_ID --project="$PROJECT_ID" >/dev/null 2>&1; then
  SECRETS+=",TIKTOK_SHOP_APP_KEY=TIKTOK_SHOP_APP_KEY:latest,TIKTOK_SHOP_APP_SECRET=TIKTOK_SHOP_APP_SECRET:latest,TIKTOK_SHOP_SERVICE_ID=TIKTOK_SHOP_SERVICE_ID:latest"
fi
NETWORK=(--network=default --subnet=default --vpc-egress=private-ranges-only)
COMMON=(--project="$PROJECT_ID" --region="$REGION" --service-account="$RUNTIME_SA" --set-secrets="$SECRETS" "${NETWORK[@]}")

step "Release job: migrations + reference data"
gcloud run jobs deploy ellie-release "${COMMON[@]}" --image="$SERVER_IMAGE" \
  --set-cloudsql-instances="$CLOUD_SQL" --set-env-vars="ROLE=release,${ENV_VARS},ADMIN_EMAILS=${ADMIN_EMAILS:-}" \
  --memory=1Gi --task-timeout=900 --max-retries=0 --quiet
gcloud run jobs execute ellie-release --project="$PROJECT_ID" --region="$REGION" --wait

step "API (internal only; reached through the web app)"
gcloud run deploy ellie-api "${COMMON[@]}" --image="$SERVER_IMAGE" \
  --add-cloudsql-instances="$CLOUD_SQL" --set-env-vars="ROLE=api,${ENV_VARS}" \
  --ingress=internal --allow-unauthenticated --timeout=3600 --cpu=1 --memory=1Gi \
  --min-instances=0 --max-instances=3 --concurrency=80 --labels=ellie-service=api --quiet

step "Worker (always on: relays the outbox and processes generation jobs)"
gcloud run deploy ellie-worker "${COMMON[@]}" --image="$SERVER_IMAGE" \
  --add-cloudsql-instances="$CLOUD_SQL" --set-env-vars="ROLE=worker,${ENV_VARS}" \
  --ingress=internal --no-allow-unauthenticated --no-cpu-throttling --cpu=1 --memory=2Gi \
  --min-instances=1 --max-instances=1 --labels=ellie-service=worker --quiet

step "Web (public)"
gcloud run deploy ellie-web --project="$PROJECT_ID" --region="$REGION" --image="$WEB_IMAGE" \
  --service-account="$WEB_SA" --set-env-vars="NODE_ENV=production,API_URL=${API_URL},APP_URL=${APP_URL}" \
  --network=default --subnet=default --vpc-egress=all-traffic \
  --ingress=all --allow-unauthenticated --cpu=1 --memory=512Mi --min-instances=0 --max-instances=3 --labels=ellie-service=web --quiet

step "Live"
echo "App: ${APP_URL}"
