# Feature modules

Each folder is one module: a business capability with **all** of its layers. Modules are logical
boundaries inside a modular monolith, not microservices.

```
modules/<name>/
├─ package.json   name: @ellie/mod-<name>, exports ./contracts ./ui ./api ./server
├─ contracts/     Zod schemas, DTO types, events — the ONLY public surface for other modules + frontend
├─ domain/        entities, business rules, ports (interfaces); framework-free
├─ api/           NestJS module: controller → service → repository   (loaded by apps/api)
├─ server/        queue jobs + infra adapters (Prisma repos, SDKs)     (loaded by apps/worker)
├─ ui/            React components, hooks, pages                       (rendered by apps/web)
├─ prisma/        <name>.prisma — the tables this module owns
└─ tests/
```

Rules (checked in CI by `pnpm boundaries`, see `.dependency-cruiser.cjs`):

- Another module is used **only** through its `contracts/`.
- `domain/` imports no framework, ORM or SDK.
- `contracts/` depends on `zod` and `@ellie/core` only (it ships to the browser).
- `ui/` never imports `api/`, `server/`, `domain/` or server-only packages.
- `packages/*` never depend on modules.
- No circular dependencies.

Planned modules: auth, dashboard, products, templates, prompt-engine, prompt-library, models,
generation, avatars, media, editor, billing, credits, admin.
