/**
 * Eternity builder styles (EternityStyle): a store's eternity band files from its design library,
 * converted once by the worker (eternity.json and eternity.b64.txt in CAD storage, beside the
 * file). The builder page lists a store's styles and draws each from its files; the server loads
 * the same files to price a band (services/customDesign), so the price is the one the shopper saw.
 *
 * A style's files are one stone's section of the band, which is what any 3D view hands the browser
 * anyway. The CAD file, its id and the store's library are never served.
 */
import type { PrismaClient } from '@jewelry/db';
import { convertedKey, type CadStorage } from '@jewelry/shared/cad-storage';

/** GET {ETERNITY_PATH}/:styleId/:version/:file serves a style's files (routes/eternity.ts). */
export const ETERNITY_PATH = '/builder/eternity';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface EternityStyleEntry {
  id: string;
  name: string;
  /** The stone shape it was designed with (the builder's icon for it). */
  shape: string | null;
  /** The folder of its files; the version in it changes whenever they are made again. */
  url: string;
}

/** The styles a store's eternity builder offers: switched on and ready, in the store's order. */
export async function eternityStyleList(db: PrismaClient, tenantId: string): Promise<{ styles: EternityStyleEntry[] }> {
  const rows = await db.eternityStyle.findMany({
    where: { tenantId, isActive: true, readyAt: { not: null } },
    select: { id: true, name: true, shape: true, readyAt: true },
    orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
  });
  return { styles: rows.map((s) => ({ id: s.id, name: s.name, shape: s.shape, url: `${ETERNITY_PATH}/${s.id}/${s.readyAt!.getTime()}/` })) };
}

export interface EternityStyleFiles {
  id: string;
  name: string;
  version: number;
  /** eternity.json's content. */
  data: unknown;
  /** eternity.b64.txt decoded: the meshes. */
  bytes: Uint8Array;
}

/**
 * Loads a store's style (switched on and ready) from CAD storage; null when it is not that store's,
 * is switched off, is not ready or its files are missing. Recently used styles are kept in memory.
 */
export function eternityStyleLoader(db: PrismaClient, storage: CadStorage | null | undefined) {
  const kept = new Map<string, EternityStyleFiles>();
  return async (tenantId: string, styleId: string): Promise<EternityStyleFiles | null> => {
    if (!storage || !UUID.test(styleId)) return null;
    const s = await db.eternityStyle.findFirst({
      where: { id: styleId, tenantId, isActive: true, readyAt: { not: null } },
      select: { id: true, name: true, readyAt: true, cad: { select: { sha256: true } } },
    });
    if (!s) return null;
    const version = s.readyAt!.getTime();
    const key = `${s.id}:${version}`;
    const hit = kept.get(key);
    if (hit) return { ...hit, name: s.name };
    let json: Uint8Array, b64: Uint8Array;
    try {
      [json, b64] = await Promise.all([
        storage.get(convertedKey(tenantId, s.cad.sha256, 'eternity.json')),
        storage.get(convertedKey(tenantId, s.cad.sha256, 'eternity.b64.txt')),
      ]);
    } catch {
      return null;
    }
    const files: EternityStyleFiles = {
      id: s.id,
      name: s.name,
      version,
      data: JSON.parse(new TextDecoder().decode(json)),
      bytes: new Uint8Array(Buffer.from(new TextDecoder().decode(b64).trim(), 'base64')),
    };
    if (kept.size >= 50) kept.delete(kept.keys().next().value!);
    kept.set(key, files);
    return files;
  };
}
export type EternityStyleLoader = ReturnType<typeof eternityStyleLoader>;
