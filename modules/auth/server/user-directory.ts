import { clampPageSize, decodeCursor, toCursorPage } from '@ellie/core';
import type { DbClient } from '@ellie/db';
import { normalizeRole } from '../domain/roles';
import type { DirectoryUserDto, UserDirectory } from '../contracts';

/** Users for the admin center: newest first, keyset pagination, optional email/name search. */
export class PrismaUserDirectory implements UserDirectory {
  constructor(private readonly db: DbClient) {}

  async search(query: { text?: string; cursor?: string; limit?: number }): Promise<{ items: DirectoryUserDto[]; nextCursor: string | null }> {
    const limit = clampPageSize(query.limit);
    const after = decodeCursor(query.cursor);
    const text = query.text?.trim();
    const rows = await this.db.user.findMany({
      where: {
        AND: [
          text ? { OR: [{ email: { contains: text, mode: 'insensitive' } }, { name: { contains: text, mode: 'insensitive' } }] } : {},
          after
            ? { OR: [{ createdAt: { lt: new Date(after.createdAt) } }, { createdAt: new Date(after.createdAt), id: { lt: after.id } }] }
            : {},
        ],
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      select: { id: true, name: true, email: true, role: true, createdAt: true },
    });
    const page = toCursorPage(rows, limit);
    return {
      items: page.items.map((u) => ({ id: u.id, name: u.name, email: u.email, role: normalizeRole(u.role), createdAt: u.createdAt.toISOString() })),
      nextCursor: page.nextCursor,
    };
  }

  async find(userId: string): Promise<DirectoryUserDto | null> {
    const u = await this.db.user.findUnique({ where: { id: userId }, select: { id: true, name: true, email: true, role: true, createdAt: true } });
    return u ? { id: u.id, name: u.name, email: u.email, role: normalizeRole(u.role), createdAt: u.createdAt.toISOString() } : null;
  }
}
