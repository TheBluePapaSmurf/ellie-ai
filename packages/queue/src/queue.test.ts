import { describe, expect, it, vi } from 'vitest';
import { GracefulShutdown } from './graceful-shutdown';
import { redisConnection } from './connection';

describe('redisConnection', () => {
  it('parses credentials, db and tls', () => {
    expect(redisConnection('rediss://user:p%40ss@cache:6380/2')).toMatchObject({
      host: 'cache',
      port: 6380,
      username: 'user',
      password: 'p@ss',
      db: 2,
      tls: {},
      maxRetriesPerRequest: null,
    });
    expect(redisConnection('redis://localhost')).toMatchObject({ port: 6379, db: undefined });
  });
});

describe('GracefulShutdown', () => {
  const logger = { info: vi.fn(), error: vi.fn() };

  it('closes resources in reverse order, once', async () => {
    const order: string[] = [];
    const shutdown = new GracefulShutdown(logger)
      .register('db', async () => order.push('db'))
      .register('worker', async () => order.push('worker'));
    expect(await shutdown.shutdown('test')).toBe(0);
    expect(await shutdown.shutdown('again')).toBe(0);
    expect(order).toEqual(['worker', 'db']);
  });

  it('reports failure but still closes the rest', async () => {
    const closed: string[] = [];
    const shutdown = new GracefulShutdown(logger)
      .register('db', async () => closed.push('db'))
      .register('broken', async () => {
        throw new Error('nope');
      });
    expect(await shutdown.shutdown('test')).toBe(1);
    expect(closed).toEqual(['db']);
  });
});
