import { describe, expect, it } from 'vitest';
import { cadStorageIfSet } from './cadStorage';

describe('cadStorageIfSet', () => {
  it('has no storage when CAD_STORAGE is unset', () => {
    expect(cadStorageIfSet({}, () => expect.fail('nothing to warn about'))).toBeNull();
  });

  it('runs without storage, warning once, while the bucket settings are still empty', () => {
    const warnings: string[] = [];
    const env = { CAD_STORAGE: 's3', CAD_S3_BUCKET: '' };
    expect(cadStorageIfSet(env, (m) => warnings.push(m))).toBeNull();
    expect(cadStorageIfSet(env, (m) => warnings.push(m))).toBeNull();
    expect(warnings).toEqual(['[cad-storage] design files are switched off until their storage is set up: CAD_S3_ENDPOINT is not set']);
  });

  it('opens the bucket once its settings are filled in', () => {
    const storage = cadStorageIfSet({
      CAD_STORAGE: 's3',
      CAD_S3_ENDPOINT: 'https://account.r2.cloudflarestorage.com',
      CAD_S3_BUCKET: 'designs',
      CAD_S3_ACCESS_KEY_ID: 'id',
      CAD_S3_SECRET_ACCESS_KEY: 'secret',
    });
    expect(storage).not.toBeNull();
  });
});
