/**
 * The maker pack for a piece the platform's foundry makes: the engine's exact model as STL files
 * (the metal, and the stones in their seats) and a sheet of every measurement, so the model maker
 * makes the piece that was priced. Rebuilt on the server from the order's design with the 3D
 * builders' own engine (apps/ring-lab/configurator/engine, plain JavaScript).
 *
 * Only the Workshop (the platform owner) sees these: stores never get the files of the designs.
 */
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { prisma, type MetalType, type PrismaClient } from '@jewelry/db';
import { cadStorage, convertedKey, type CadStorage } from './cad-storage';

/* eslint-disable @typescript-eslint/no-explicit-any -- the engine is untyped JavaScript */
interface Engine {
  ring: { buildRing(o: Record<string, unknown>): any; DEFAULT_RING: Record<string, unknown> };
  band: { buildBand(o: Record<string, unknown>): any };
  eternity: { buildEternity(o: Record<string, unknown>): any };
  /** Eternity bands in the engine's own styles (loaded only for those). */
  eternityStyles?: { isBuiltInEternity(id: string): boolean; buildBuiltInEternity(id: string, o: Record<string, unknown>): any };
  /** Eternity bands from a store's own style (loaded only for those). */
  cadEternity?: { eternityStyle(data: unknown, bytes: Uint8Array): Promise<any>; buildCadEternity(style: any, o: Record<string, unknown>): any };
  maker: {
    makerSheet(kind: MakerKind, built: any): Sheet;
    binaryStl(geometries: any[], name?: string): Uint8Array;
    metalGeometries(built: any): any[];
    stoneGeometry(built: any): any;
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export type MakerKind = 'ring' | 'band' | 'eternity';
export interface Sheet {
  title: string;
  sections: { title: string; rows: [string, string][] }[];
}
export type MakerFile = 'metal' | 'stones';

/** The builders' folder: BUILDER_DIR, else apps/ring-lab/configurator beside this app. */
export function builderDir(): string {
  if (process.env.BUILDER_DIR) return process.env.BUILDER_DIR;
  for (const dir of [resolve(process.cwd(), '../ring-lab/configurator'), resolve(process.cwd(), 'apps/ring-lab/configurator')]) {
    if (existsSync(join(dir, 'engine', 'maker.mjs'))) return dir;
  }
  throw new Error('The 3D builders were not found: set BUILDER_DIR to apps/ring-lab/configurator');
}

let engine: Promise<Engine> | null = null;
function loadEngine(): Promise<Engine> {
  if (!engine) {
    const dir = builderDir();
    // Loaded at run time from the builders' own files, never bundled.
    const mod = (file: string) => import(/* webpackIgnore: true */ /* turbopackIgnore: true */ pathToFileURL(join(dir, 'engine', file)).href);
    engine = Promise.all([mod('ring.mjs'), mod('band.mjs'), mod('eternity.mjs'), mod('maker.mjs')]).then(
      ([ring, band, eternity, maker]) => ({ ring, band, eternity, maker }) as Engine,
    );
    engine.catch(() => (engine = null));
  }
  return engine;
}

/** How the engine draws each stocked metal. */
const ENGINE_METAL: Partial<Record<MetalType, { metal: string; karat: string }>> = {
  WHITE_GOLD_14K: { metal: 'white', karat: '14k' },
  YELLOW_GOLD_14K: { metal: 'yellow', karat: '14k' },
  ROSE_GOLD_14K: { metal: 'rose', karat: '14k' },
  WHITE_GOLD_18K: { metal: 'white', karat: '18k' },
  YELLOW_GOLD_18K: { metal: 'yellow', karat: '18k' },
  ROSE_GOLD_18K: { metal: 'rose', karat: '18k' },
  PLATINUM_950: { metal: 'platinum', karat: 'pt' },
};

/** What an order is made from, as far as the maker pack is concerned. */
export interface OrderDesign {
  customDesign: unknown;
  ringSize: { toString(): string } | number;
  centerStoneSnapshot: unknown;
  metal: MetalType | null;
  /** A two-tone ring's head metal (`metal` is then the band's). */
  headMetal?: MetalType | null;
  /** The catalogue setting's design ({ head, shank, … } for an engine design, { cad } for a library ring). */
  settingDesign: unknown;
}

/** The engine design behind an order, or null (a library CAD ring, or a setting made by hand). */
export function engineDesign(order: OrderDesign): { kind: MakerKind; design: Record<string, unknown> } | null {
  const custom = order.customDesign as { kind?: string; design?: Record<string, unknown> } | null;
  if (custom && typeof custom === 'object' && custom.design && typeof custom.design === 'object') {
    const kind = custom.kind === 'band' ? 'band' : custom.kind === 'eternity' ? 'eternity' : custom.kind === 'ring' ? 'ring' : null;
    return kind ? { kind, design: custom.design } : null;
  }
  // A catalogue setting drawn from an engine design: with the order's stone, metal and size,
  // as the making price was worked out (apps/api/src/services/manufacturing.ts).
  const design = order.settingDesign as Record<string, unknown> | null;
  if (!design || typeof design !== 'object' || 'cad' in design) return null;
  const metal = order.metal ? ENGINE_METAL[order.metal] : undefined;
  const head = order.headMetal ? ENGINE_METAL[order.headMetal] : metal;
  if (!metal || !head) return null;
  const stone = order.centerStoneSnapshot as { shape?: unknown; carat?: unknown } | null;
  const shape = typeof stone?.shape === 'string' ? stone.shape.toLowerCase() : undefined;
  const carat = Number(stone?.carat);
  const size = Number(order.ringSize.toString());
  return {
    kind: 'ring',
    design: {
      ...design,
      ...(shape ? { shape } : {}),
      ...(carat > 0 ? { carat } : {}),
      ...(size > 0 ? { size } : {}),
      headMetal: head.metal,
      shankMetal: metal.metal,
      // One karat for the ring: the gold's (a platinum part ignores it).
      karat: metal.karat === 'pt' ? (head.karat === 'pt' ? 'pt' : head.karat) : metal.karat,
    },
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Where eternity styles are read from: by default the dashboard's database and CAD storage. */
export interface MakerDeps {
  db: PrismaClient;
  storage: CadStorage;
}

/**
 * An eternity band from a store's style (an order from the eternity builder): built from the
 * style's files in CAD storage, as cast, with the setter's posts at full length.
 */
async function buildFromStyle(e: Engine, styleId: string, design: Record<string, unknown>, deps?: MakerDeps) {
  const style = await (deps?.db ?? prisma).eternityStyle.findUnique({ where: { id: styleId }, select: { name: true, tenantId: true, cad: { select: { sha256: true } } } });
  if (!style) throw new Error('Its eternity style was removed from the design library, so its model cannot be made again.');
  const storage = deps?.storage ?? cadStorage();
  const [json, b64] = await Promise.all([
    storage.get(convertedKey(style.tenantId, style.cad.sha256, 'eternity.json')),
    storage.get(convertedKey(style.tenantId, style.cad.sha256, 'eternity.b64.txt')),
  ]);
  e.cadEternity ??= await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ pathToFileURL(join(builderDir(), 'engine', 'cadEternity.mjs')).href);
  const loaded = await e.cadEternity!.eternityStyle(
    JSON.parse(new TextDecoder().decode(json)),
    new Uint8Array(Buffer.from(new TextDecoder().decode(b64).trim(), 'base64')),
  );
  const built = e.cadEternity!.buildCadEternity(loaded, { ...design, finished: false });
  built.specs.styleLabel = style.name;
  return built;
}

async function build(kind: MakerKind, design: Record<string, unknown>, deps?: MakerDeps) {
  const e = await loadEngine();
  if (kind === 'band') return { e, built: e.band.buildBand(design) };
  if (kind === 'eternity' && typeof design.style === 'string' && UUID.test(design.style)) return { e, built: await buildFromStyle(e, design.style, design, deps) };
  if (kind === 'eternity' && typeof design.style === 'string') {
    // One of the engine's own styles (the eternity builder's first ones), as cast.
    e.eternityStyles ??= await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ pathToFileURL(join(builderDir(), 'engine', 'eternityStyles.mjs')).href);
    if (e.eternityStyles!.isBuiltInEternity(design.style)) return { e, built: e.eternityStyles!.buildBuiltInEternity(design.style, { ...design, finished: false }) };
  }
  if (kind === 'eternity') return { e, built: e.eternity.buildEternity(design) };
  return { e, built: e.ring.buildRing({ ...e.ring.DEFAULT_RING, ...design }) };
}

/** The measurement sheet and the model's grams for an engine design. */
export async function makerSheet(kind: MakerKind, design: Record<string, unknown>, deps?: MakerDeps): Promise<Sheet & { grams: number }> {
  const { e, built } = await build(kind, design, deps);
  const grams = Number(kind === 'ring' ? built.specs.metal.grams : built.specs.grams);
  return { ...e.maker.makerSheet(kind, built), grams };
}

/** One of the model's files as binary STL: the metal, or the stones in their seats. */
export async function makerStl(kind: MakerKind, design: Record<string, unknown>, file: MakerFile, name: string, deps?: MakerDeps): Promise<Uint8Array> {
  const { e, built } = await build(kind, design, deps);
  const geometries = file === 'metal' ? e.maker.metalGeometries(built) : [e.maker.stoneGeometry(built)];
  return e.maker.binaryStl(geometries, `${name} ${file}`);
}
