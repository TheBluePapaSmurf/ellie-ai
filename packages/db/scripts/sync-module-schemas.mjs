// Copies every modules/<module>/prisma/*.prisma into packages/db/prisma/schema/modules/ so Prisma's
// folder schema sees them. Modules stay the owners of their tables; this folder is generated.
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../..');
const modulesDir = path.join(repoRoot, 'modules');
const target = path.resolve(here, '../prisma/schema/modules');

rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });

let copied = 0;
if (existsSync(modulesDir)) {
  for (const moduleName of readdirSync(modulesDir)) {
    const prismaDir = path.join(modulesDir, moduleName, 'prisma');
    if (!existsSync(prismaDir)) continue;
    for (const file of readdirSync(prismaDir).filter((f) => f.endsWith('.prisma'))) {
      copyFileSync(path.join(prismaDir, file), path.join(target, `${moduleName}__${file}`));
      copied++;
    }
  }
}
console.log(`[db] synced ${copied} module schema file(s)`);
