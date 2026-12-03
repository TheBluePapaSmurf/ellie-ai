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
| Secrets | Secret Manager: DATABASE_URL, AUTH_SECRET, OPENAI_API_KEY, GOOGLE_AI_API_KEY |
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

## Not yet set up

- Own domain (Cloud Run domain mapping or a load balancer; update `APP_URL` + bucket CORS).
- Stripe live keys (`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` secrets) — the billing page says "not set up" until then.
- E-mail sending (password reset).
