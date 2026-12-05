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
| Secrets | Secret Manager: DATABASE_URL, AUTH_SECRET, OPENAI_API_KEY, GOOGLE_AI_API_KEY (+ STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET once payments go live) |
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

## Rotating a secret

`printf '%s' "NEW_VALUE" | gcloud secrets versions add OPENAI_API_KEY --data-file=-` and redeploy
(services read `:latest` at start).

## Infrastructure changes

`infra/gcp/setup.sh` is idempotent: edit it and run it again with the same variables
(`PROJECT_ID`, `BILLING_ACCOUNT`, `GITHUB_REPO`).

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

## Not yet set up

- Own domain (Cloud Run domain mapping or a load balancer; update `APP_URL` + bucket CORS, and the
  Stripe webhook URL).
- Stripe live mode (see "Payments (Stripe)") — the billing page says "not set up" until then.
- E-mail sending (password reset).
