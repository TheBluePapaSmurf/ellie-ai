// Runs the PostgreSQL integration tests against a SEPARATE database, so a running dev worker
// (which relays the dev database's outbox) can never pick up and race test data.
//   TEST_DATABASE_URL (default: the local docker Postgres, database "ellie_test")
import { execSync } from 'node:child_process';

const url = process.env.TEST_DATABASE_URL ?? 'postgresql://ellie:ellie@localhost:5432/ellie_test';
const env = { ...process.env, DATABASE_URL: url, RUN_DB_TESTS: '1' };
const run = (command) => execSync(command, { stdio: 'inherit', env });

// migrate deploy creates the database when it doesn't exist and applies all migrations.
run('pnpm --filter @ellie/db migrate:deploy');
run(`node node_modules/vitest/vitest.mjs run --no-file-parallelism int.test ${process.argv.slice(2).join(' ')}`);
