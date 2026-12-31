import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { hashApiKey, newApiKey } from './apiKey';

describe('store keys', () => {
  it('makes live keys of each kind, kept only as a hash', () => {
    const secret = newApiKey('SECRET');
    const website = newApiKey('PUBLISHABLE');
    expect(secret.key).toMatch(/^sk_live_[A-Za-z0-9_-]{32}$/);
    expect(website.key).toMatch(/^pk_live_[A-Za-z0-9_-]{32}$/);
    expect(secret.prefix).toBe(secret.key.slice(0, 12));
    expect(secret.keyHash).toBe(createHash('sha256').update(secret.key).digest('hex'));
    expect(hashApiKey(website.key)).toBe(website.keyHash);
    expect(newApiKey('SECRET').key).not.toBe(secret.key);
  });
});
