/**
 * A store's API keys. A key is shown once, when it is made; only its hash is stored, so a lost key is
 * replaced, not recovered. Secret keys (sk_…) sign a store in to its dashboard and serve
 * server-to-server calls; publishable keys (pk_…) sit in the store's web pages and only work from its
 * registered web addresses.
 */
import { createHash, randomBytes } from 'node:crypto';

export type ApiKeyKind = 'SECRET' | 'PUBLISHABLE';

export const hashApiKey = (key: string): string => createHash('sha256').update(key).digest('hex');

/** A new live key: the key itself (to show once), its prefix (to recognise it by) and its hash (to store). */
export function newApiKey(kind: ApiKeyKind): { key: string; prefix: string; keyHash: string } {
  const key = `${kind === 'SECRET' ? 'sk' : 'pk'}_live_${randomBytes(24).toString('base64url')}`;
  return { key, prefix: key.slice(0, 12), keyHash: hashApiKey(key) };
}
