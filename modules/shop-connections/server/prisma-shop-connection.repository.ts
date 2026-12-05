import type { DbClient } from '@ellie/db';
import type { ShopProvider } from '../contracts';
import type { ShopConnectionRecord, ShopConnectionRepository } from '../domain/ports';

export class PrismaShopConnectionRepository implements ShopConnectionRepository {
  constructor(private readonly db: DbClient) {}

  async find(userId: string, provider: ShopProvider): Promise<ShopConnectionRecord | null> {
    const row = await this.db.shopConnection.findUnique({ where: { userId_provider: { userId, provider } } });
    return row ? { ...row, provider: row.provider as ShopProvider } : null;
  }

  async upsert(record: Omit<ShopConnectionRecord, 'createdAt'>): Promise<ShopConnectionRecord> {
    const { id, userId, provider, ...fields } = record;
    const row = await this.db.shopConnection.upsert({
      where: { userId_provider: { userId, provider } },
      create: { id, userId, provider, ...fields },
      update: fields,
    });
    return { ...row, provider: row.provider as ShopProvider };
  }

  async updateTokens(
    id: string,
    tokens: Pick<ShopConnectionRecord, 'accessTokenEnc' | 'accessTokenExpiresAt' | 'refreshTokenEnc' | 'refreshTokenExpiresAt'>,
  ): Promise<void> {
    await this.db.shopConnection.update({ where: { id }, data: tokens });
  }

  async delete(userId: string, provider: ShopProvider): Promise<boolean> {
    const result = await this.db.shopConnection.deleteMany({ where: { userId, provider } });
    return result.count > 0;
  }
}
