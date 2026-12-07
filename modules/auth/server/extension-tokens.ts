import { createHash, randomBytes } from 'node:crypto';
import { newId } from '@ellie/core';
import type { DbClient } from '@ellie/db';
import type { AccessTokenResolver, RequestUser } from '@ellie/nest-kit';
import { EXTENSION_TOKEN_PREFIX, type CreatedExtensionTokenDto, type ExtensionTokenDto } from '../contracts';
import { normalizeRole } from '../domain/roles';

/** lastUsedAt is written at most this often per token (no write on every poll). */
const TOUCH_EVERY_MS = 60 * 60 * 1000;

export function hashExtensionToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * Personal access tokens for the Chrome extension: created by a signed-in user, stored as a
 * SHA-256 hash only, revocable. The guard accepts them only on @ExtensionAccess() routes.
 */
export class ExtensionTokens implements AccessTokenResolver {
  constructor(private readonly db: DbClient) {}

  async create(userId: string, name: string): Promise<CreatedExtensionTokenDto> {
    const token = `${EXTENSION_TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`;
    const row = await this.db.extensionToken.create({
      data: { id: newId(), userId, name, tokenHash: hashExtensionToken(token) },
      select: { id: true, name: true, createdAt: true, lastUsedAt: true },
    });
    return { ...toDto(row), token };
  }

  async list(userId: string): Promise<ExtensionTokenDto[]> {
    const rows = await this.db.extensionToken.findMany({
      where: { userId, revokedAt: null },
      orderBy: { createdAt: 'desc' },
      select: { id: true, name: true, createdAt: true, lastUsedAt: true },
    });
    return rows.map(toDto);
  }

  async revoke(userId: string, id: string): Promise<void> {
    await this.db.extensionToken.updateMany({ where: { id, userId, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  async resolve(token: string): Promise<RequestUser | null> {
    if (!token.startsWith(EXTENSION_TOKEN_PREFIX)) return null;
    const row = await this.db.extensionToken.findUnique({
      where: { tokenHash: hashExtensionToken(token) },
      select: { id: true, revokedAt: true, lastUsedAt: true, user: { select: { id: true, email: true, name: true, role: true } } },
    });
    if (!row || row.revokedAt) return null;
    const now = Date.now();
    if (!row.lastUsedAt || now - row.lastUsedAt.getTime() > TOUCH_EVERY_MS) {
      await this.db.extensionToken.update({ where: { id: row.id }, data: { lastUsedAt: new Date(now) } });
    }
    return { id: row.user.id, email: row.user.email, name: row.user.name, role: normalizeRole(row.user.role) };
  }
}

function toDto(row: { id: string; name: string; createdAt: Date; lastUsedAt: Date | null }): ExtensionTokenDto {
  return { id: row.id, name: row.name, createdAt: row.createdAt.toISOString(), lastUsedAt: row.lastUsedAt?.toISOString() ?? null };
}
