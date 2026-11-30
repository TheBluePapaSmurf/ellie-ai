import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from './generated/prisma/client';

export { Prisma, PrismaClient };
export type DbClient = PrismaClient;
/** Client handed to code running inside `db.$transaction(async (tx) => …)`. */
export type TxClient = Prisma.TransactionClient;

export interface CreatePrismaClientOptions {
  /** Max pooled connections per process. Keep small on Cloud Run (many instances × pool). */
  poolSize?: number;
  logQueries?: boolean;
}

export function createPrismaClient(
  connectionString: string,
  { poolSize = 10, logQueries = false }: CreatePrismaClientOptions = {},
): PrismaClient {
  const adapter = new PrismaPg({ connectionString, max: poolSize });
  return new PrismaClient({ adapter, log: logQueries ? ['query', 'warn', 'error'] : ['warn', 'error'] });
}
