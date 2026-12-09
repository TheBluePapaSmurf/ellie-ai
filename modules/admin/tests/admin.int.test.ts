/**
 * Integration tests (PostgreSQL, `pnpm test:int`) for the admin write paths that live in their
 * owner modules: model registry edits and preset versioning.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ValidationError, newId } from '@ellie/core';
import { createPrismaClient, type DbClient } from '@ellie/db';
import { ModelAdmin, ModelRegistry, loadSeedModels } from '@ellie/mod-models/server';
import { PrismaPresetAdmin, PromptLibrary } from '@ellie/mod-prompt-library/server';

const RUN = Boolean(process.env.RUN_DB_TESTS && process.env.DATABASE_URL);

describe.runIf(RUN)('admin edits (PostgreSQL)', () => {
  let db: DbClient;
  const modelKey = `test-model-${newId().slice(0, 8)}`;
  const presetKey = `test-preset-${newId().slice(0, 8)}`;
  const negativeKey = `test-negative-${newId().slice(0, 8)}`;

  beforeAll(async () => {
    db = createPrismaClient(process.env.DATABASE_URL!, { poolSize: 2 });
    const seed = loadSeedModels()[0]!;
    await db.aiModel.create({ data: { ...seed, id: newId(), key: modelKey, params: seed.params as object } });
    await db.promptPreset.createMany({
      data: [
        { id: newId(), category: 'styles', key: presetKey, version: 1, label: 'Test', promptFragment: 'original text', tags: [] },
        { id: newId(), category: 'negative-prompts', key: negativeKey, version: 1, label: 'Neg', promptFragment: '', negativeFragment: 'blurry', tags: [] },
      ],
    });
  });

  afterAll(async () => {
    await db.aiModel.deleteMany({ where: { key: modelKey } });
    await db.promptPreset.deleteMany({ where: { key: { in: [presetKey, negativeKey] } } });
    await db.$disconnect();
  });

  describe('model registry', () => {
    it('saves a valid change, stores the cost in params and notifies other instances', async () => {
      const registry = new ModelRegistry(db);
      const onChanged = vi.fn(async () => {});
      const admin = new ModelAdmin(db, registry, onChanged);
      await registry.get(modelKey); // warm the cache: the update must invalidate it

      const costs = { direct: { textInput: 5, imageInput: 8, audioInput: 0, output: 30 }, batch: null, typical: { inputTokens: 1_100, outputTokens: 250 } };
      const updated = await admin.update(modelKey, { displayName: 'Renamed', costs, enabled: false });
      expect(updated).toMatchObject({ displayName: 'Renamed', costs, enabled: false });
      expect((await registry.get(modelKey)).displayName).toBe('Renamed');
      expect((await registry.list()).some((m) => m.key === modelKey)).toBe(false);
      expect(onChanged).toHaveBeenCalledOnce();

      const cleared = await admin.update(modelKey, { costs: null });
      expect(cleared.costs).toBeNull();
    });

    it('rejects duplicate quality keys without saving', async () => {
      const registry = new ModelRegistry(db);
      const admin = new ModelAdmin(db, registry, async () => {});
      const before = (await db.aiModel.findUniqueOrThrow({ where: { key: modelKey } })).qualityOptions;
      const [first] = (await registry.get(modelKey)).qualityOptions;
      await expect(admin.update(modelKey, { qualityOptions: [first!, first!] })).rejects.toBeInstanceOf(ValidationError);
      // Unchanged (the seed model may itself have two options, so compare instead of counting).
      expect((await db.aiModel.findUniqueOrThrow({ where: { key: modelKey } })).qualityOptions).toEqual(before);
    });
  });

  describe('prompt library', () => {
    it('saves every edit as a new version and serves it right away', async () => {
      const library = new PromptLibrary(db);
      const onChanged = vi.fn(async () => {});
      const admin = new PrismaPresetAdmin(db, library, onChanged);
      await library.all(); // warm the cache

      const saved = await admin.saveVersion('styles', presetKey, { label: 'Test', promptFragment: 'new text', enabled: true });
      expect(saved).toMatchObject({ version: 2, versions: 2, promptFragment: 'new text' });
      expect((await library.all()).find((p) => p.key === presetKey)?.promptFragment).toBe('new text');
      expect(await db.promptPreset.count({ where: { key: presetKey } })).toBe(2);
      expect(onChanged).toHaveBeenCalledOnce();
    });

    it('turns a preset off when its newest version is disabled (no fallback to an older one)', async () => {
      const library = new PromptLibrary(db);
      const admin = new PrismaPresetAdmin(db, library, async () => {});
      await admin.saveVersion('styles', presetKey, { label: 'Test', promptFragment: 'new text', enabled: false });
      expect((await library.all()).some((p) => p.key === presetKey)).toBe(false);
      expect((await admin.list()).find((p) => p.key === presetKey)).toMatchObject({ enabled: false, version: 3 });
    });

    it('requires negative text for negative prompts', async () => {
      const admin = new PrismaPresetAdmin(db, new PromptLibrary(db), async () => {});
      await expect(admin.saveVersion('negative-prompts', negativeKey, { label: 'Neg', promptFragment: '', negativeFragment: ' ', enabled: true })).rejects.toBeInstanceOf(
        ValidationError,
      );
    });
  });
});
