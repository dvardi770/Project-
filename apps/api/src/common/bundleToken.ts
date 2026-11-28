import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * What the server priced. The storefront carries this token through the cart;
 * the order webhook verifies it, so a shopper cannot change the price or swap
 * components client-side.
 */
export interface BundleClaims {
  v: 1;
  bundleId: string;
  tenantId: string;
  settingVariantId: string;
  stoneSource: 'FEED' | 'MERCHANT';
  stoneId: string;
  /** Markup rule that priced the stone, if any. */
  stoneRuleId: string | null;
  ringSize: string;
  engraving: string | null;
  settingPrice: string;
  stonePrice: string;
  total: string;
  currency: string;
  /** Unix seconds. */
  expiresAt: number;
}

const sign = (payload: string, secret: string) =>
  createHmac('sha256', secret).update(payload).digest('base64url');

export function signBundleToken(claims: BundleClaims, secret: string): string {
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${payload}.${sign(payload, secret)}`;
}

/**
 * Returns the claims, or null if the token is malformed, forged or expired. `allowExpired`
 * accepts an expired token that this server signed: for re-quoting what it describes (the
 * site's cart re-prices everything at checkout), never for honouring its price.
 */
export function verifyBundleToken(token: string, secret: string, now = Date.now(), { allowExpired = false } = {}): BundleClaims | null {
  const [payload, signature, ...rest] = token.split('.');
  if (!payload || !signature || rest.length) return null;
  const expected = Buffer.from(sign(payload, secret));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString()) as BundleClaims;
    if (claims.v !== 1 || (!allowExpired && claims.expiresAt * 1000 <= now)) return null;
    return claims;
  } catch {
    return null;
  }
}
