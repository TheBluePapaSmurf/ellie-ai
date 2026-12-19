# Ellie.ai — production runbook

Production runs on Google Cloud project **`ellie-app-production`** (region `europe-west4`, Netherlands).

| Piece | Where |
|---|---|
| Web (public) | Cloud Run `ellie-web` — https://ellie-web-770190828883.europe-west4.run.app |
| API (internal only, reached through the web app) | Cloud Run `ellie-api` |
| Worker (always 1 instance) | Cloud Run `ellie-worker` |
| Migrations + seed per release | Cloud Run job `ellie-release` |
| Database | Cloud SQL Postgres 17 `ellie-db` (daily backups 02:00) |
| Redis | Memorystore `ellie-redis` (1 GB, private IP) |
| Files | bucket `ellie-app-production-media` (uploads/ and .zip removed after 1 day) |
| Images | Artifact Registry `europe-west4-docker.pkg.dev/ellie-app-production/ellie` |
| Secrets | Secret Manager: DATABASE_URL, AUTH_SECRET, OPENAI_API_KEY (+ STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET once payments go live; + TIKTOK_SHOP_APP_KEY, TIKTOK_SHOP_APP_SECRET, TIKTOK_SHOP_SERVICE_ID once the TikTok Shop connection goes live) |
| Budget alert | €150/month (50%, 90%, 100%) |

## Deploying

- **Normal:** push to `main` on GitHub. The *Deploy* workflow runs the full CI, then `infra/gcp/deploy.sh`
  (build → release job → API → worker → web). Keyless auth via Workload Identity Federation.
- **Manual (from a machine with gcloud + Docker):**
  `PROJECT_ID=ellie-app-production bash infra/gcp/deploy.sh`

GitHub repository variables used by the workflow: `GCP_PROJECT_ID`, `GCP_REGION`, `GCP_WIF_PROVIDER`,
`GCP_DEPLOYER_SA`, `ADMIN_EMAILS`, `OPENAI_PROJECT_ID`.

## Admins

Register on the live site first, then add the e-mail address to the `ADMIN_EMAILS` variable and deploy
(or run the release job). The release job promotes listed, registered users to admin.

## Rolling back

Cloud Run keeps every revision. Route traffic back to the previous one:

```
gcloud run services update-traffic ellie-web --to-revisions=PREVIOUS_REVISION=100 --region=europe-west4
```

(same for `ellie-api` / `ellie-worker`). Migrations are forward-only: never deploy a migration that breaks
the previous release.

## Logs and health

- Logs: Cloud Console → Logging, or `gcloud run services logs read ellie-api --region=europe-west4`.
- Health: `/health/live`, `/health/ready` on API and worker (internal).

## Your real accounts locally (`pnpm accounts:pull`)

Sign in to the LOCAL test environment with your production email and password. The script copies
only the accounts you name: the user (name, role) and its email/password login (the scrypt hash).
No sessions, products, templates or other data. Production is opened read-only (Postgres refuses
every write) and the script refuses to write to anything but a database on this computer.

1. Once: install the Google Cloud CLI and the Cloud SQL Auth Proxy, then
   `gcloud auth login` and `gcloud auth application-default login` with an account that has the
   **Cloud SQL Client** role in `ellie-app-production`.
2. Start the proxy (leave it running): `cloud-sql-proxy ellie-app-production:europe-west4:ellie-db --port 5433`
3. Set in `.env` (the password is in Secret Manager → `DATABASE_URL`):
   `SOURCE_DATABASE_URL=postgresql://ellie:<password>@127.0.0.1:5433/ellie`
4. `pnpm accounts:pull --email=you@example.com,other@example.com`

Running it again refreshes the accounts (name, role, password as in production). An email that is
already used locally by ANOTHER account is refused; `--replace` removes that local account and its
local data first. `pnpm db:seed` never removes copied accounts; only a new Docker volume does.
Stop the proxy and remove `SOURCE_DATABASE_URL` from `.env` when you are done.

## Rotating a secret

`printf '%s' "NEW_VALUE" | gcloud secrets versions add OPENAI_API_KEY --data-file=-` and redeploy
(services read `:latest` at start).

## Infrastructure changes

`infra/gcp/setup.sh` is idempotent: edit it and run it again with the same variables
(`PROJECT_ID`, `BILLING_ACCOUNT`, `GITHUB_REPO`).

## Cloud usage per user (storage, downloads, compute time)
- `infra/gcp/setup.sh` creates `<project>-media-logs` and turns on usage logging of the media bucket into it (prefix = the media bucket's name, logs deleted after 14 days; Google's `cloud-storage-analytics@google.com` group may create objects there, the runtime account may read them). `deploy.sh` passes `GCS_USAGE_LOG_BUCKET`.
- The worker's hourly `cloud-usage` maintenance job reads them (signed-URL downloads per user), counts storage per user every 6 hours and moves API/worker compute time from Redis into `cloud_usage_days`. Admin → Cloud usage shows it.
- Existing environment: run `setup.sh` once more (idempotent) before deploying this. Logs start from that moment; earlier downloads aren't known.

## Cloud Billing export (platform-fee suggestion, bill check)
The worker reads the real Google Cloud bill from the Billing export in BigQuery (hourly job, each month at most once a day; this month, plus last month during the first 5 days). Without it Admin → Plans shows no platform-fee suggestion, only a note. Turning it on (once; it can't be scripted):
1. Run `infra/gcp/setup.sh` (idempotent): it enables the BigQuery API, creates the dataset `billing_export` (EU) and lets the runtime account read it (`bigquery.dataViewer` + `bigquery.jobUser` on the project, which holds no other BigQuery data).
2. Console → **Billing** → pick the billing account of `ellie-app-production` → **Billing export** → **BigQuery export** → **Standard usage cost** → **Edit settings**: project `ellie-app-production`, dataset `billing_export` → **Save**. (You need Billing Account Administrator or Costs Manager on the billing account.)
3. BigQuery creates `gcp_billing_export_v1_<BILLING_ACCOUNT_ID with _ instead of ->` within a few hours; data starts from that day (Google may backfill the current and previous month). Check: `bq ls ellie-app-production:billing_export`.
4. GitHub → Settings → Variables → `GCP_BILLING_EXPORT_TABLE` = `ellie-app-production.billing_export.gcp_billing_export_v1_…`, then deploy. (`deploy.sh` passes it to API and worker.)
- Cloud Run services carry the label `ellie-service` (api | worker | web, set by `deploy.sh`) so the bill can tell them apart; costs from before the first deploy with labels count as "other".
- Groups: database (Cloud SQL), redis (Memorystore), api, worker, web, storage, network, other. FIXED = database, redis, worker, web, network, other; the platform-fee suggestion = last month's fixed costs − the worker time already charged per use (worker job time × unit prices), ÷ users with any API or worker time that month.
- Admin → Cloud usage → Monthly check compares the bill per service with our calculated costs (usage at the current unit prices): storage (incl. downloads) and API more than 20% apart in a settled month (≥ 5 days after it ended) = adjust the unit prices in Admin → Plans. Nothing is corrected automatically.

## Payments (Stripe)

Billing stays off (plans visible, checkout/portal answer 503) until both Stripe secrets exist. To go live:

1. **Stripe account ready for live mode**: business details, bank account, and VAT handling
   (Settings → Tax) decided. New accounts have Stripe Managed Payments on (Stripe is merchant of record,
   VAT added on top of plan prices); `billing-sync` gives every plan product tax code `txcd_10103001`
   (SaaS, business use), which Managed Payments and Stripe Tax require. The Customer Portal needs no dashboard setup: the release job creates and
   maintains Ellie's own portal configuration (metadata `app=ellie`).
2. **Webhook endpoint** (Developers → Webhooks → Add endpoint, in LIVE mode):
   - URL: `${APP_URL}/api/billing/webhooks/stripe` (through the public web app; the API itself is internal).
   - Events: `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`,
     `customer.subscription.deleted`, `invoice.paid`.
     Exactly these: `invoice.paid` is what grants credits at every monthly renewal (look-alikes such as
     `invoice_payment.paid` don't). The first period's credits are granted on return from Checkout
     (`POST /api/billing/checkout/confirm`) and by `checkout.session.completed`, whichever comes first.
   - API version: any; the gateway re-reads subscriptions and invoices through the SDK.
   - Copy its signing secret (`whsec_…`).
3. **Secrets**, entered by you in a terminal, never in `.env`, a file or chat. Use a restricted live key
   (`rk_live_…`) with **Write** on Customers, Checkout Sessions, Customer portal, Products and Prices, and
   **Read** on Subscriptions and Invoices (webhooks re-read them). Local development always uses `sk_test_…`.
   ```
   printf '%s' "rk_live_…" | gcloud secrets create STRIPE_SECRET_KEY --data-file=- --replication-policy=automatic --project=ellie-app-production
   printf '%s' "whsec_…"   | gcloud secrets create STRIPE_WEBHOOK_SECRET --data-file=- --replication-policy=automatic --project=ellie-app-production
   ```
4. **Deploy.** `deploy.sh` mounts both secrets on API, worker and release job once they exist; the release
   job then runs `billing-sync` (monthly price per enabled plan + Customer Portal configuration; idempotent,
   every release). Test-mode and live-mode prices are separate: every environment syncs its own.
5. **Check**: Dashboard → Webhooks shows 200 responses; buy the cheapest plan with a real card, check the
   credits on /account, open "Manage subscription", then cancel and refund in the dashboard.

Plan changes in the portal: upgrades start a new period at once (unused time credited, the new plan's
credits granted, old subscription credits expire); downgrades take effect at the next renewal. Cancelling
keeps the plan until the end of the paid period. A price change in /admin creates a new Stripe price and
updates the portal (existing subscribers stay on their old price).

Rotating a Stripe key or webhook secret: `gcloud secrets versions add …` and redeploy.

### Custom plans (pay-as-you-go usage invoices)

Custom-plan users (assigned in /admin → Users) are invoiced by the **worker** (BullMQ scheduler `usage-invoice`,
every 6 h) at the start of each month for the previous UTC month. It needs:

- The same `STRIPE_SECRET_KEY` on the worker (mounted by `deploy.sh`). A restricted key also needs **Write** on
  Invoices and Invoice Items. Without a key nothing is invoiced; usage keeps waiting.
- `invoice.paid` in the webhook's events (already in the list above): it marks a usage invoice paid.
- Optional, non-secret env vars:
  - `USD_EUR_RATE` (API and worker, default `0.9`): provider prices are in USD, usage is priced in EUR.
  - `STRIPE_USAGE_TAX_RATE_ID` (`txr_…`, worker): the VAT rate added to usage invoices. Usage prices are excl. VAT.
  Set them with `gcloud run services update <service> --update-env-vars=…`.
- Customers with a saved card or SEPA mandate are charged automatically; others get the invoice by email (14 days).
  Amounts under €0.50 carry over to the next month.

## TikTok Shop

"Connect TikTok Shop" (a seller links their own shop, so a product link fills in the exact standard price
and all photos) stays hidden in production until all three secrets exist. Locally, without keys, a demo
shop answers instead. To go live:

1. **Partner Center** (partner.tiktokshop.com) account as *App developer*, with a business e-mail address
   that was never linked to a shop. Create a custom app for the EU/NL market.
2. **App settings**: scopes `seller.product.basic` and `seller.authorization.info`; redirect URL
   `${APP_URL}/api/shop-connections/tiktok-shop/callback` (through the public web app). Note the
   **service id**, **app key** and **app secret**.
3. **Test with a development shop** (your own NL seller account) BEFORE going live: connect it, paste a
   share link of one of its products and check that the product is found (the share link's product id
   must equal the API's `product_id`), the price is the regular price and all photos arrive. The places to
   verify are marked VERIFY in `modules/shop-connections/server/tiktok-shop-gateway.ts`.
4. **Secrets**, entered by you in a terminal, never in `.env`, a file or chat:
   ```
   printf '%s' "…" | gcloud secrets create TIKTOK_SHOP_APP_KEY --data-file=- --replication-policy=automatic --project=ellie-app-production
   printf '%s' "…" | gcloud secrets create TIKTOK_SHOP_APP_SECRET --data-file=- --replication-policy=automatic --project=ellie-app-production
   printf '%s' "…" | gcloud secrets create TIKTOK_SHOP_SERVICE_ID --data-file=- --replication-policy=automatic --project=ellie-app-production
   ```
5. **Deploy.** `deploy.sh` mounts them on API, worker and release job once all three exist.

Seller tokens are stored encrypted with a key derived from `AUTH_SECRET`: rotating `AUTH_SECRET` means
every seller connects again.

## Browser extension (TikTok Studio scheduler: Chrome + Firefox)

Chrome: nothing to configure. The server image builds `apps/extension` for both browsers
(Dockerfile); the API zips `apps/extension/dist/<browser>/template` with this environment's `APP_URL`
filled in the first time someone downloads it (`/extension`, picks the browser it's opened in),
stores it under `extension/…zip` (content-hashed) and hands out a 10-minute signed link. A new extension version = bump `apps/extension/package.json` `version` and deploy;
installed copies are updated by loading the new zip (Chrome can't auto-update extensions outside the Web
Store). Revoke a lost browser's access under **Admin → Extension → Connected browsers**.

### Firefox extension (signing)

Firefox only installs add-ons that Mozilla signed. Without a signed file Firefox users get the plain
zip, which Firefox loads only temporarily (about:debugging, gone when Firefox closes): fine for testing.
To give an environment a real Firefox install, once per extension version:

1. Once: an addons.mozilla.org developer account for Ellie → Tools → **Manage API Keys**; put the JWT
   issuer and secret in `.env` as `AMO_JWT_ISSUER` / `AMO_JWT_SECRET`.
2. `pnpm extension:build`, then `pnpm extension:sign-firefox --app-url=<the environment's APP_URL>`.
   Mozilla signs it as an UNLISTED add-on (not in the public add-on store; automatic review, a few
   minutes). Each signing needs a new `version` in `apps/extension/package.json`.
3. Commit `apps/extension/signed/firefox/ellie-extension-<version>-<host>.xpi` and deploy. The API then
   serves that file as is to Firefox users of that environment (they click Download → Add).

Firefox has no `chrome.debugger`, so the extension opens TikTok Studio in a window of its own there;
the user keeps it visible (Firefox pauses a minimised window). An installed signed copy doesn't update
itself either: users download the new version.

## Not yet set up

- Own domain (Cloud Run domain mapping or a load balancer; update `APP_URL` + bucket CORS, and the
  Stripe webhook URL).
- Stripe live mode (see "Payments (Stripe)") — the billing page says "not set up" until then.
- E-mail sending (password reset).
- TikTok Shop connection (see "TikTok Shop") — hidden until the Partner Center secrets exist.
