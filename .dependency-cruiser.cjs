/**
 * Architecture rules — enforced in CI (`pnpm boundaries`).
 * Goal: changing one module (e.g. avatars) can never silently break another.
 *
 * Module layout: modules/<name>/{contracts,domain,api,server,ui,prisma,tests}
 */
/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'module-boundary',
      comment:
        'A module may only use another module through its contracts/ (Zod schemas, DTOs, events).',
      severity: 'error',
      // Tests may use another module's server-side seed data/fixtures; production code may not.
      from: { path: '^modules/([^/]+)/', pathNot: '^modules/[^/]+/tests/' },
      to: { path: '^modules/([^/]+)/', pathNot: ['^modules/$1/', '^modules/[^/]+/contracts/'] },
    },
    {
      name: 'domain-is-framework-free',
      comment: 'domain/ holds pure business rules: no Nest, Prisma, React, Next, BullMQ or SDKs.',
      severity: 'error',
      from: { path: '^modules/[^/]+/domain/' },
      to: {
        path: [
          'node_modules/(@nestjs|@prisma|react|react-dom|next|bullmq|openai|@google|stripe)/',
          '^packages/(db|nest-kit|queue|storage|ai-providers)/',
          '^modules/[^/]+/(api|server|ui)/',
        ],
      },
    },
    {
      name: 'contracts-are-leaf',
      comment: 'contracts/ is shared with the browser: only zod and @ellie/core types allowed.',
      severity: 'error',
      from: { path: '^modules/[^/]+/contracts/' },
      to: { path: '^(modules/[^/]+/(domain|api|server|ui)/|packages/(?!core/))' },
    },
    {
      name: 'contracts-only-zod',
      comment: 'The only third-party dependency allowed in contracts/ is zod.',
      severity: 'error',
      from: { path: '^modules/[^/]+/contracts/' },
      to: { dependencyTypes: ['npm', 'npm-dev', 'npm-optional', 'npm-peer', 'npm-no-pkg', 'npm-unknown', 'core'], pathNot: '/zod/' },
    },
    {
      name: 'ui-not-server',
      comment: 'ui/ runs in the browser: never import api/, server/, domain/ or server-only packages.',
      severity: 'error',
      from: { path: '^modules/[^/]+/ui/' },
      to: {
        path: [
          '^modules/[^/]+/(api|server|domain)/',
          '^packages/(db|nest-kit|queue|storage|ai-providers|observability|config)/',
        ],
      },
    },
    {
      name: 'packages-do-not-know-modules',
      comment: 'Shared packages are generic infrastructure and must not depend on feature modules.',
      severity: 'error',
      from: { path: '^packages/' },
      to: { path: '^modules/' },
    },
    {
      name: 'web-shell-uses-ui-only',
      severity: 'error',
      from: { path: '^apps/web/' },
      to: { path: '^modules/[^/]+/(api|server|domain)/' },
    },
    {
      name: 'api-shell-uses-api-only',
      severity: 'error',
      from: { path: '^apps/api/' },
      to: { path: '^modules/[^/]+/(ui|server)/' },
    },
    {
      name: 'worker-shell-uses-server-only',
      severity: 'error',
      from: { path: '^apps/worker/' },
      to: { path: '^modules/[^/]+/(ui|api)/' },
    },
    {
      name: 'extension-uses-contracts-only',
      comment:
        'The Chrome extension runs in the browser and talks to the API over HTTP: only the zod-free contracts/extension.ts files (small bundles).',
      severity: 'error',
      from: { path: '^apps/extension/' },
      to: { path: ['^modules/[^/]+/(api|server|domain|ui)/', '^modules/[^/]+/contracts/(?!extension\\.ts$)', '^packages/(?!core/)'] },
    },
    {
      name: 'no-circular',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '(\\.next|dist|generated|coverage)/' },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.base.json' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      mainFields: ['main', 'types'],
    },
  },
};
