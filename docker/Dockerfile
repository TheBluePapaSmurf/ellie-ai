# syntax=docker/dockerfile:1.7
# Ellie.ai production images. One build stage, two runtime images:
#   --target server : API, worker and the release (migrate + seed) job — TypeScript run via @swc-node
#   --target web    : Next.js standalone server
# Build from the repo root:  docker build -f docker/Dockerfile --target server .

FROM node:24-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true NEXT_TELEMETRY_DISABLED=1
RUN corepack enable && apt-get update && apt-get install -y --no-install-recommends ca-certificates openssl && rm -rf /var/lib/apt/lists/*
WORKDIR /app

# ---- dependencies + sources (shared) ----
FROM base AS build
COPY . .
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm install --frozen-lockfile
# The extension (Chrome + Firefox) is packed per environment by the API (/extension); signed Firefox add-ons come from apps/extension/signed.
RUN pnpm db:generate && pnpm extension:build && sed -i "s/\r$//" docker/start.sh

# ---- web: Next.js standalone ----
FROM build AS web-build
# The /api rewrite target is fixed at build time (Next writes it into the routes manifest).
ARG API_URL
ENV API_URL=${API_URL} NODE_ENV=production
RUN test -n "$API_URL" || (echo "API_URL build arg is required" && exit 1)
RUN pnpm --filter @ellie/web build

FROM node:24-bookworm-slim AS web
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=8080 HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=web-build /app/apps/web/.next/standalone ./
COPY --from=web-build /app/apps/web/.next/static ./apps/web/.next/static
USER node
EXPOSE 8080
CMD ["node", "apps/web/server.js"]

# ---- server: API / worker / release job ----
FROM base AS server
ENV NODE_ENV=production SWC_NODE_PROJECT=/app/tsconfig.runtime.json PORT=8080
# Colour emoji for server-rendered text (editor overlays, code-drawn chat screens via @napi-rs/canvas).
RUN apt-get update && apt-get install -y --no-install-recommends fontconfig fonts-noto-color-emoji && rm -rf /var/lib/apt/lists/*
COPY --from=build /app /app
USER node
EXPOSE 8080
# ROLE selects the process: api (default), worker or release (migrations + seed).
ENV ROLE=api
CMD ["sh", "/app/docker/start.sh"]
