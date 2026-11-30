import { describe, expect, it } from 'vitest';
import { InMemoryStorage, storageKey } from './index';

describe('storageKey', () => {
  it('joins segments without duplicate slashes', () => {
    expect(storageKey('/users/', 'u1', '', 'media/x.png')).toBe('users/u1/media/x.png');
  });
});

describe('InMemoryStorage', () => {
  it('stores, reads, overwrites and deletes', async () => {
    const storage = new InMemoryStorage();
    await storage.putObject('a', Buffer.from('1'), { contentType: 'text/plain' });
    await storage.putObject('a', Buffer.from('2'), { contentType: 'text/plain' });
    expect((await storage.getObject('a')).toString()).toBe('2');
    expect(storage.objects.size).toBe(1);
    await storage.deleteObject('a');
    expect(await storage.exists('a')).toBe(false);
    await expect(storage.getObject('a')).rejects.toThrow(/not found/);
  });
});
