#!/usr/bin/env bash
# One-time (idempotent) setup of the Ellie.ai production environment on Google Cloud.
# Re-running is safe: every step checks whether its resource already exists.
#
#   PROJECT_ID=ellie-prod-xxxx BILLING_ACCOUNT=XXXXXX-XXXXXX-XXXXXX GITHUB_REPO=owner/repo \
#     bash infra/gcp/setup.sh
#
# Secrets (AI keys) are read from the local .env and sent straight to Secret Manager; they are
# never printed. Needs: gcloud (logged in), openssl.
set -euo pipefail

: "${PROJECT_ID:?set PROJECT_ID}"
: "${BILLING_ACCOUNT:?set BILLING_ACCOUNT}"
REGION="${REGION:-europe-west4}"
GITHUB_REPO="${GITHUB_REPO:-}"
BUDGET_EUR="${BUDGET_EUR:-150}"
ENV_FILE="${ENV_FILE:-.env}"

DB_INSTANCE=ellie-db
REDIS_INSTANCE=ellie-redis
REPO=ellie
BUCKET="${PROJECT_ID}-media"
# Usage logs of the media bucket (signed-URL downloads per user = egress, cloud-usage module).
LOG_BUCKET="${PROJECT_ID}-media-logs"
RUNTIME_SA="ellie-runtime@${PROJECT_ID}.iam.gserviceaccount.com"
WEB_SA="ellie-web@${PROJECT_ID}.iam.gserviceaccount.com"
DEPLOYER_SA="ellie-deployer@${PROJECT_ID}.iam.gserviceaccount.com"

step() { printf '\n== %s\n' "$*"; }
exists() { "$@" >/dev/null 2>&1; }
env_value() { grep -E "^$1=" "$ENV_FILE" | head -1 | cut -d= -f2- | tr -d '\r'; }

step "Project ${PROJECT_ID}"
exists gcloud projects describe "$PROJECT_ID" || gcloud projects create "$PROJECT_ID" --name="Ellie Production"
gcloud billing projects link "$PROJECT_ID" --billing-account="$BILLING_ACCOUNT" >/dev/null
gcloud config set project "$PROJECT_ID" >/dev/null
PROJECT_NUMBER=$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')

step "APIs"
gcloud services enable run.googleapis.com sqladmin.googleapis.com redis.googleapis.com \
  artifactregistry.googleapis.com secretmanager.googleapis.com iam.googleapis.com \
  iamcredentials.googleapis.com sts.googleapis.com compute.googleapis.com storage.googleapis.com \
  cloudresourcemanager.googleapis.com billingbudgets.googleapis.com logging.googleapis.com \n  bigquery.googleapis.com

step "Network: default VPC with Private Google Access (Cloud Run reaches Redis and the internal API)"
exists gcloud compute networks describe default || gcloud compute networks create default --subnet-mode=auto
gcloud compute networks subnets update default --region="$REGION" --enable-private-ip-google-access >/dev/null

step "Artifact Registry"
exists gcloud artifacts repositories describe "$REPO" --location="$REGION" ||
  gcloud artifacts repositories create "$REPO" --location="$REGION" --repository-format=docker --description="Ellie images"

step "Cloud SQL (Postgres 17, smallest tier, daily backups)"
if ! exists gcloud sql instances describe "$DB_INSTANCE"; then
  gcloud sql instances create "$DB_INSTANCE" --database-version=POSTGRES_17 --edition=ENTERPRISE \
    --tier=db-f1-micro --region="$REGION" --storage-size=10 --storage-auto-increase \
    --backup-start-time=02:00 --availability-type=zonal
fi
exists gcloud sql databases describe ellie --instance="$DB_INSTANCE" || gcloud sql databases create ellie --instance="$DB_INSTANCE"
if ! exists gcloud secrets describe DATABASE_URL; then
  DB_PASSWORD=$(openssl rand -hex 24)
  exists gcloud sql users describe ellie --instance="$DB_INSTANCE" &&
    gcloud sql users set-password ellie --instance="$DB_INSTANCE" --password="$DB_PASSWORD" ||
    gcloud sql users create ellie --instance="$DB_INSTANCE" --password="$DB_PASSWORD"
  CONNECTION=$(gcloud sql instances describe "$DB_INSTANCE" --format='value(connectionName)')
  printf 'postgresql://ellie:%s@localhost/ellie?host=/cloudsql/%s' "$DB_PASSWORD" "$CONNECTION" |
    gcloud secrets create DATABASE_URL --data-file=- --replication-policy=automatic
fi

step "Memorystore Redis (1 GB, basic)"
exists gcloud redis instances describe "$REDIS_INSTANCE" --region="$REGION" ||
  gcloud redis instances create "$REDIS_INSTANCE" --size=1 --region="$REGION" --tier=basic \
    --redis-version=redis_7_2 --network=default

step "Storage bucket ${BUCKET} (lifecycle: abandoned uploads and zip exports after 1 day)"
exists gcloud storage buckets describe "gs://${BUCKET}" ||
  gcloud storage buckets create "gs://${BUCKET}" --location="$REGION" --uniform-bucket-level-access --public-access-prevention
cat >/tmp/ellie-lifecycle.json <<'JSON'
{ "rule": [
  { "action": { "type": "Delete" }, "condition": { "age": 1, "matchesPrefix": ["uploads/"] } },
  { "action": { "type": "Delete" }, "condition": { "age": 1, "matchesSuffix": [".zip"] } }
] }
JSON
gcloud storage buckets update "gs://${BUCKET}" --lifecycle-file=/tmp/ellie-lifecycle.json >/dev/null
# Browsers upload product photos straight to the bucket with signed URLs (PUT) and read media (GET).
APP_URL="${APP_URL:-https://ellie-web-${PROJECT_NUMBER}.${REGION}.run.app}"
cat >/tmp/ellie-cors.json <<JSON
[ { "origin": ["${APP_URL}"], "method": ["PUT", "GET"], "responseHeader": ["Content-Type"], "maxAgeSeconds": 3600 } ]
JSON
gcloud storage buckets update "gs://${BUCKET}" --cors-file=/tmp/ellie-cors.json >/dev/null

step "Usage logs of ${BUCKET} into ${LOG_BUCKET} (egress per user; deleted after 14 days)"
exists gcloud storage buckets describe "gs://${LOG_BUCKET}" ||
  gcloud storage buckets create "gs://${LOG_BUCKET}" --location="$REGION" --uniform-bucket-level-access --public-access-prevention
cat >/tmp/ellie-log-lifecycle.json <<'JSON'
{ "rule": [ { "action": { "type": "Delete" }, "condition": { "age": 14 } } ] }
JSON
gcloud storage buckets update "gs://${LOG_BUCKET}" --lifecycle-file=/tmp/ellie-log-lifecycle.json >/dev/null
# Google's log writer delivers the hourly usage logs into the log bucket.
gcloud storage buckets add-iam-policy-binding "gs://${LOG_BUCKET}" --member="group:cloud-storage-analytics@google.com" --role=roles/storage.objectCreator >/dev/null
gcloud storage buckets update "gs://${BUCKET}" --log-bucket="gs://${LOG_BUCKET}" --log-object-prefix="${BUCKET}" >/dev/null

step "Service accounts"
for sa in ellie-runtime:"Ellie API, worker and release job" ellie-web:"Ellie web" ellie-deployer:"Ellie deploys (GitHub Actions)"; do
  name=${sa%%:*}
  exists gcloud iam service-accounts describe "${name}@${PROJECT_ID}.iam.gserviceaccount.com" ||
    gcloud iam service-accounts create "$name" --display-name="${sa#*:}"
done
for role in roles/cloudsql.client roles/secretmanager.secretAccessor roles/logging.logWriter; do
  gcloud projects add-iam-policy-binding "$PROJECT_ID" --member="serviceAccount:${RUNTIME_SA}" --role="$role" --condition=None >/dev/null
done
gcloud storage buckets add-iam-policy-binding "gs://${BUCKET}" --member="serviceAccount:${RUNTIME_SA}" --role=roles/storage.objectAdmin >/dev/null
gcloud storage buckets add-iam-policy-binding "gs://${LOG_BUCKET}" --member="serviceAccount:${RUNTIME_SA}" --role=roles/storage.objectViewer >/dev/null
# Cloud Billing export (docs/DEPLOY.md → "Cloud Billing export"): the dataset the console exports
# into, readable by the worker (platform-fee suggestion, bill check). The export itself is turned on
# in the console; it can't be scripted.
exists bq --project_id="$PROJECT_ID" show --dataset "${PROJECT_ID}:billing_export" ||
  bq --project_id="$PROJECT_ID" mk --dataset --location=EU "${PROJECT_ID}:billing_export" >/dev/null
# Project level (the project holds no other BigQuery data); read-only.
for role in roles/bigquery.jobUser roles/bigquery.dataViewer; do
  gcloud projects add-iam-policy-binding "$PROJECT_ID" --member="serviceAccount:${RUNTIME_SA}" --role="$role" --condition=None >/dev/null
done
# V4 signed URLs without a key file: the runtime account signs blobs as itself.
gcloud iam service-accounts add-iam-policy-binding "$RUNTIME_SA" --member="serviceAccount:${RUNTIME_SA}" --role=roles/iam.serviceAccountTokenCreator >/dev/null
# Deploys also read the database/Redis/project details and attach services to the VPC.
# secretmanager.viewer: deploy.sh checks which optional secrets exist (Stripe, TikTok Shop) — metadata only, never values.
for role in roles/run.admin roles/artifactregistry.writer roles/cloudsql.viewer roles/redis.viewer roles/browser roles/compute.networkUser roles/secretmanager.viewer; do
  gcloud projects add-iam-policy-binding "$PROJECT_ID" --member="serviceAccount:${DEPLOYER_SA}" --role="$role" --condition=None >/dev/null
done
for sa in "$RUNTIME_SA" "$WEB_SA"; do
  gcloud iam service-accounts add-iam-policy-binding "$sa" --member="serviceAccount:${DEPLOYER_SA}" --role=roles/iam.serviceAccountUser >/dev/null
done

step "Secrets"
put_secret() { # name value-from-stdin; only created once (rotate with: gcloud secrets versions add)
  exists gcloud secrets describe "$1" || gcloud secrets create "$1" --data-file=- --replication-policy=automatic
}
openssl rand -base64 48 | tr -d '\n' | put_secret AUTH_SECRET
for name in OPENAI_API_KEY; do
  value=$(env_value "$name")
  if [ -n "$value" ]; then printf '%s' "$value" | put_secret "$name"; else echo "  $name not in $ENV_FILE: skipped"; fi
done

if [ -n "$GITHUB_REPO" ]; then
  step "Keyless deploys from GitHub (Workload Identity Federation) for ${GITHUB_REPO}"
  exists gcloud iam workload-identity-pools describe github --location=global ||
    gcloud iam workload-identity-pools create github --location=global --display-name="GitHub Actions"
  exists gcloud iam workload-identity-pools providers describe github --location=global --workload-identity-pool=github ||
    gcloud iam workload-identity-pools providers create-oidc github --location=global --workload-identity-pool=github \
      --issuer-uri="https://token.actions.githubusercontent.com" \
      --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref" \
      --attribute-condition="assertion.repository == '${GITHUB_REPO}' && assertion.ref == 'refs/heads/main'"
  gcloud iam service-accounts add-iam-policy-binding "$DEPLOYER_SA" --role=roles/iam.workloadIdentityUser \
    --member="principalSet://iam.googleapis.com/projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/github/attribute.repository/${GITHUB_REPO}" >/dev/null
fi

step "Budget alert at €${BUDGET_EUR}/month"
if ! gcloud billing budgets list --billing-account="$BILLING_ACCOUNT" --format='value(displayName)' 2>/dev/null | grep -qx "Ellie production"; then
  gcloud billing budgets create --billing-account="$BILLING_ACCOUNT" --display-name="Ellie production" \
    --budget-amount="${BUDGET_EUR}EUR" --filter-projects="projects/${PROJECT_ID}" \
    --threshold-rule=percent=0.5 --threshold-rule=percent=0.9 --threshold-rule=percent=1.0
fi

REDIS_HOST=$(gcloud redis instances describe "$REDIS_INSTANCE" --region="$REGION" --format='value(host)')
step "Done"
cat <<OUT
PROJECT_ID=${PROJECT_ID}
PROJECT_NUMBER=${PROJECT_NUMBER}
REGION=${REGION}
REDIS_URL=redis://${REDIS_HOST}:6379
GCS_BUCKET=${BUCKET}
GCS_USAGE_LOG_BUCKET=${LOG_BUCKET}
CLOUD_SQL=$(gcloud sql instances describe "$DB_INSTANCE" --format='value(connectionName)')
API_URL=https://ellie-api-${PROJECT_NUMBER}.${REGION}.run.app
APP_URL=https://ellie-web-${PROJECT_NUMBER}.${REGION}.run.app
WIF_PROVIDER=projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/github/providers/github
DEPLOYER_SA=${DEPLOYER_SA}
OUT
