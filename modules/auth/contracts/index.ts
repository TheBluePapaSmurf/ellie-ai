import { z } from 'zod';

/** Public contract of the auth module: shared by the browser (forms) and the API. */

export const UserRole = z.enum(['user', 'admin']);
export type UserRole = z.infer<typeof UserRole>;

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

const email = z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address'));
const password = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Use at least ${PASSWORD_MIN_LENGTH} characters`)
  .max(PASSWORD_MAX_LENGTH, `Use at most ${PASSWORD_MAX_LENGTH} characters`);

export const SignUpInput = z.object({
  name: z.string().trim().min(1, 'Enter your name').max(100),
  email,
  password,
});
export type SignUpInput = z.infer<typeof SignUpInput>;

export const SignInInput = z.object({
  email,
  password: z.string().min(1, 'Enter your password'),
});
export type SignInInput = z.infer<typeof SignInInput>;

/** The authenticated user as exposed to other modules and the frontend. */
export const SessionUser = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  image: z.string().nullable(),
  role: UserRole,
});
export type SessionUser = z.infer<typeof SessionUser>;

/** Base path where the auth HTTP handler is mounted (same origin via the web proxy). */
export const AUTH_BASE_PATH = '/api/auth';

/** Read port for the admin overview. */
export interface UserStats {
  counts(since: Date): Promise<{ total: number; new: number }>;
}

export const USER_STATS = Symbol('USER_STATS');

/** A registered user as listed in the admin center. */
export interface DirectoryUserDto {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  createdAt: string;
}

/** Read port for the admin users list (search by email or name, newest first, cursor pages). */
export interface UserDirectory {
  search(query: { text?: string; cursor?: string; limit?: number }): Promise<{ items: DirectoryUserDto[]; nextCursor: string | null }>;
  find(userId: string): Promise<DirectoryUserDto | null>;
  /** Several users in one query (unknown ids are left out). */
  findMany(userIds: readonly string[]): Promise<DirectoryUserDto[]>;
}

export const USER_DIRECTORY = Symbol('USER_DIRECTORY');

// ---- Chrome extension access tokens ----

/** Every extension token starts with this, so it is recognisable in logs and leak scanners. */
export const EXTENSION_TOKEN_PREFIX = 'ellie_ext_';
export const EXTENSION_TOKENS_API = '/api/extension/tokens';

/**
 * Who may use the Chrome extension (download, connect, connected browsers). Declared here so the
 * auth module can guard its token routes; the daily module implements it (admins and custom-plan
 * customers, the same rule as Daily Drops).
 */
export interface ExtensionAccessPolicy {
  allows(user: { id: string; role: UserRole }): Promise<boolean>;
}

export const EXTENSION_ACCESS_POLICY = Symbol('EXTENSION_ACCESS_POLICY');

export const CreateExtensionTokenInput = z.object({
  /** Shown in the list ("Chrome on laptop"); the extension sends its own description. */
  name: z.string().trim().min(1).max(80).default('Chrome extension'),
});
export type CreateExtensionTokenInput = z.infer<typeof CreateExtensionTokenInput>;

export interface ExtensionTokenDto {
  id: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
}

/** The token itself is returned exactly once, at creation. */
export interface CreatedExtensionTokenDto extends ExtensionTokenDto {
  token: string;
}
