import path from 'node:path';
import { config } from 'dotenv';
import { defineConfig } from 'prisma/config';

// Prisma CLI runs from packages/db; the single source of env is the repo-root .env.
config({ path: path.resolve(process.cwd(), '../../.env'), quiet: true });

export default defineConfig({
  // Folder schema: base.prisma + infrastructure.prisma here, plus module schemas copied into
  // prisma/schema/modules by scripts/sync-module-schemas.mjs.
  schema: 'prisma/schema',
  migrations: { path: 'prisma/migrations' },
  datasource: {
    // Fallback only lets `prisma generate` run without a .env (e.g. in CI); migrations need a real URL.
    url: process.env.DATABASE_URL ?? 'postgresql://ellie:ellie@localhost:5432/ellie',
  },
});
