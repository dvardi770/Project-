/**
 * Where design files are kept (the dashboard's design library, the worker that prepares them for the
 * shop's 3D, and the API that serves that 3D). CAD files are large (often several MB each,
 * thousands of them), so they never go in the database:
 *
 * - CAD_STORAGE=disk (the default): a folder, CAD_LIBRARY_DIR (default ./data/cad). Needs a disk
 *   that survives restarts, which Render's free plan does not have.
 * - CAD_STORAGE=s3: any S3-compatible bucket (Cloudflare R2, Backblaze B2, Amazon S3, …):
 *   CAD_S3_ENDPOINT (e.g. https://<account>.r2.cloudflarestorage.com), CAD_S3_BUCKET,
 *   CAD_S3_REGION (default "auto"), CAD_S3_ACCESS_KEY_ID, CAD_S3_SECRET_ACCESS_KEY.
 *   The bucket must be private: the files are the store's designs.
 *
 * Requests to the bucket are signed here (AWS Signature Version 4) rather than with an SDK.
 */
import { createHash, createHmac } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

export interface CadStorage {
  put(key: string, bytes: Uint8Array): Promise<void>;
  get(key: string): Promise<Uint8Array>;
  remove(key: string): Promise<void>;
}

/** The key a store's file is kept under: one per store and content. */
export const storageKey = (tenantId: string, sha256: string, format: 'RHINO' | 'STL' = 'RHINO') =>
  `cad/${tenantId}/${sha256}.${format === 'STL' ? 'stl' : '3dm'}`;

/** The files the 3D engine draws a ring from (apps/ring-lab's converter output). */
export const RING_FILES = ['rings.json', 'rings.b64.txt'] as const;
/** The files the eternity builder makes a band from (one stone's section of an eternity band). */
export const ETERNITY_FILES = ['eternity.json', 'eternity.b64.txt'] as const;
export const CONVERTED_FILES = [...RING_FILES, ...ETERNITY_FILES] as const;
export type ConvertedFile = (typeof CONVERTED_FILES)[number];
/** Where a design's converted file is kept, beside the design itself. */
export const convertedKey = (tenantId: string, sha256: string, file: ConvertedFile) => `cad/${tenantId}/${sha256}.${file}`;

function checkKey(key: string): string {
  if (!/^cad\/[0-9a-f-]{36}\/[0-9a-f]{64}\.(3dm|stl|rings\.json|rings\.b64\.txt|eternity\.json|eternity\.b64\.txt)$/.test(key)) throw new Error('Bad storage key');
  return key;
}

export function diskStorage(dir: string): CadStorage {
  const root = resolve(dir);
  const path = (key: string) => join(root, checkKey(key));
  return {
    async put(key, bytes) {
      await mkdir(dirname(path(key)), { recursive: true });
      await writeFile(path(key), bytes);
    },
    async get(key) {
      return new Uint8Array(await readFile(path(key)));
    },
    async remove(key) {
      await rm(path(key), { force: true });
    },
  };
}

export interface S3Options {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  fetch?: typeof fetch;
  now?: () => Date;
}

const sha256hex = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
const hmac = (key: string | Buffer, data: string) => createHmac('sha256', key).update(data).digest();

/**
 * Signature Version 4 headers for one request (path-style URL). The body is sent unsigned unless
 * `payloadHash` is given; `extra` headers are signed too.
 */
export function signS3(
  o: Pick<S3Options, 'region' | 'accessKeyId' | 'secretAccessKey'>,
  method: string,
  url: URL,
  now: Date,
  extra: Record<string, string> = {},
  payloadHash = 'UNSIGNED-PAYLOAD',
): Record<string, string> {
  const amzDate = now.toISOString().replace(/[-:]|\.\d{3}/g, '');
  const day = amzDate.slice(0, 8);
  const headers: Record<string, string> = {
    host: url.host,
    ...Object.fromEntries(Object.entries(extra).map(([k, v]) => [k.toLowerCase(), v.trim()])),
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  const names = Object.keys(headers).sort();
  const canonical = [
    method,
    url.pathname,
    url.searchParams.toString(),
    names.map((n) => `${n}:${headers[n]}\n`).join(''),
    names.join(';'),
    payloadHash,
  ].join('\n');
  const scope = `${day}/${o.region}/s3/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256hex(canonical)].join('\n');
  const key = hmac(hmac(hmac(hmac(`AWS4${o.secretAccessKey}`, day), o.region), 's3'), 'aws4_request');
  const signature = createHmac('sha256', key).update(toSign).digest('hex');
  const { host: _host, ...sent } = headers;
  return {
    ...sent,
    authorization: `AWS4-HMAC-SHA256 Credential=${o.accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`,
  };
}

export function s3Storage(o: S3Options): CadStorage {
  const http = o.fetch ?? fetch;
  const now = o.now ?? (() => new Date());
  const base = o.endpoint.replace(/\/+$/, '');
  const url = (key: string) => new URL(`${base}/${encodeURIComponent(o.bucket)}/${checkKey(key)}`);
  async function send(method: string, key: string, body?: Uint8Array): Promise<Response> {
    const u = url(key);
    const res = await http(u, { method, headers: signS3(o, method, u, now()), body: body ? new Uint8Array(body) : undefined });
    if (!res.ok && !(method === 'DELETE' && res.status === 404)) {
      throw new Error(`CAD storage ${method} failed with ${res.status}`);
    }
    return res;
  }
  return {
    async put(key, bytes) {
      await send('PUT', key, bytes);
    },
    async get(key) {
      return new Uint8Array(await (await send('GET', key)).arrayBuffer());
    },
    async remove(key) {
      await send('DELETE', key);
    },
  };
}

/** The storage this dashboard is configured with. */
export function cadStorage(env: NodeJS.ProcessEnv = process.env): CadStorage {
  const kind = env.CAD_STORAGE || 'disk';
  if (kind === 'disk') return diskStorage(env.CAD_LIBRARY_DIR || './data/cad');
  if (kind !== 's3') throw new Error('CAD_STORAGE must be disk or s3');
  const need = (name: string) => {
    const v = env[name];
    if (!v) throw new Error(`${name} is not set`);
    return v;
  };
  return s3Storage({
    endpoint: need('CAD_S3_ENDPOINT'),
    bucket: need('CAD_S3_BUCKET'),
    region: env.CAD_S3_REGION || 'auto',
    accessKeyId: need('CAD_S3_ACCESS_KEY_ID'),
    secretAccessKey: need('CAD_S3_SECRET_ACCESS_KEY'),
  });
}

const warned = new Set<string>();

/**
 * The storage the API and the worker use, or null when there is none: CAD_STORAGE unset, or its settings
 * not filled in yet (a new server, before its bucket exists). A server never stops for want of the design
 * library: the reason goes to `warn` once, and library rings wait for their 3D until it is set up.
 */
export function cadStorageIfSet(
  env: NodeJS.ProcessEnv = process.env,
  warn: (message: string) => void = console.warn,
): CadStorage | null {
  if (!env.CAD_STORAGE) return null;
  try {
    return cadStorage(env);
  } catch (err) {
    const message = `[cad-storage] design files are switched off until their storage is set up: ${(err as Error).message}`;
    if (!warned.has(message)) {
      warned.add(message);
      warn(message);
    }
    return null;
  }
}
