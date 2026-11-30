import { describe, expect, it } from 'vitest';
import { EnvValidationError, aiEnv, baseEnv, databaseEnv, loadEnv } from './env';

describe('loadEnv', () => {
  const schema = baseEnv.extend(databaseEnv.shape).extend(aiEnv.shape);

  it('applies defaults and coerces booleans', () => {
    const env = loadEnv(schema, { DATABASE_URL: 'postgres://x', AI_FAKE_PROVIDERS: 'true' });
    expect(env.NODE_ENV).toBe('development');
    expect(env.AI_FAKE_PROVIDERS).toBe(true);
  });

  it('fails fast with a readable message', () => {
    expect(() => loadEnv(schema, {})).toThrow(EnvValidationError);
    expect(() => loadEnv(schema, {})).toThrow(/DATABASE_URL/);
  });
});
