import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import type { StateSigner, TokenCipher } from '../domain/ports';

/** Separate keys per purpose, derived from AUTH_SECRET (rotating it means sellers connect again). */
function deriveKey(secret: string, purpose: string): Buffer {
  return Buffer.from(hkdfSync('sha256', secret, 'ellie-shop-connections', purpose, 32));
}

/** AES-256-GCM: "v1.<iv>.<tag>.<ciphertext>" (base64url). */
export class AesTokenCipher implements TokenCipher {
  private readonly key: Buffer;

  constructor(secret: string) {
    this.key = deriveKey(secret, 'token-encryption');
  }

  encrypt(plain: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return ['v1', iv, cipher.getAuthTag(), data].map((p) => (typeof p === 'string' ? p : p.toString('base64url'))).join('.');
  }

  decrypt(sealed: string): string {
    const [version, iv, tag, data] = sealed.split('.');
    if (version !== 'v1' || !iv || !tag || !data) throw new Error('Unknown token format');
    const decipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8');
  }
}

const STATE_TTL_MS = 15 * 60 * 1000;

/** HMAC-signed OAuth state: "<payload>.<signature>", valid for 15 minutes. */
export class HmacStateSigner implements StateSigner {
  private readonly key: Buffer;

  constructor(
    secret: string,
    private readonly now: () => number = Date.now,
  ) {
    this.key = deriveKey(secret, 'oauth-state');
  }

  sign(payload: { userId: string; returnTo: string }): string {
    const body = Buffer.from(
      JSON.stringify({ u: payload.userId, r: payload.returnTo, e: this.now() + STATE_TTL_MS, n: randomBytes(8).toString('hex') }),
    ).toString('base64url');
    return `${body}.${this.mac(body)}`;
  }

  verify(state: string): { userId: string; returnTo: string } | null {
    const [body, mac] = state.split('.');
    if (!body || !mac) return null;
    const expected = Buffer.from(this.mac(body));
    const given = Buffer.from(mac);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
    try {
      const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as { u?: unknown; r?: unknown; e?: unknown };
      if (typeof parsed.u !== 'string' || typeof parsed.r !== 'string' || typeof parsed.e !== 'number' || parsed.e < this.now()) return null;
      return { userId: parsed.u, returnTo: parsed.r };
    } catch {
      return null;
    }
  }

  private mac(body: string): string {
    return createHmac('sha256', this.key).update(body).digest('base64url');
  }
}
