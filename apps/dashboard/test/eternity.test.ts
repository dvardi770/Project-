/**
 * From the design library to the eternity builder: which library files can be a style (and why not,
 * in plain words), and adding, renaming, taking out and putting back styles against a real Postgres
 * (skipped without TEST_DATABASE_URL). The worker's eternity-styles job makes them ready; here that
 * is done by hand.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Prisma, PrismaClient, type CadFile, type Tenant } from '@jewelry/db';
import { convertEternity } from '../../ring-lab/src/eternityCore.mjs';
import { eternityBand, loadRhino as loadRingLabRhino } from '../../ring-lab/test/eternity-fixture.mjs';
import { readCad, readStl } from '../src/lib/cad';
import { convertedKey, diskStorage } from '../src/lib/cad-storage';
import { removeDesign, sha256 } from '../src/lib/designs';
import { eternityFit, EternityError, eternityStates, filesOnOrder, renameEternityStyle, stopUsingForEternity, useForEternity } from '../src/lib/eternity';
import { makerSheet, makerStl } from '../src/lib/maker';
import { band, eternity, file3dm, loadRhino, ring, stl, stone, torus } from './cad-fixtures';

beforeAll(async () => {
  await loadRhino();
  await loadRingLabRhino();
});

type Row = Pick<CadFile, 'kind' | 'status' | 'format' | 'storageKey' | 'facts'>;
async function row(bytes: Uint8Array, format: 'RHINO' | 'STL' = 'RHINO'): Promise<Row> {
  const r = format === 'STL' ? readStl(bytes) : await readCad(bytes);
  return { kind: r.kind, status: 'READY', format, storageKey: 'cad/x/y.3dm', facts: r.facts as unknown as Prisma.JsonValue };
}

/** A band with `n` small stones round it. */
const stonesRound = (n: number) =>
  file3dm([torus(9.5, 1)], Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    return stone(2.2, 10.4 * Math.cos(a), 0, 10.4 * Math.sin(a));
  }));

describe('which library files can be an eternity style', () => {
  it('takes a band with stones all the way round, from its .3dm', async () => {
    expect(eternityFit(await row(eternity()))).toEqual({ ok: true });
  });

  it('says why the others cannot', async () => {
    expect(eternityFit(await row(ring(6.5)))).toEqual({ ok: false, reason: 'it is not a band' });
    expect(eternityFit(await row(band()))).toEqual({ ok: false, reason: 'it has no stones' });
    expect(eternityFit(await row(stonesRound(4)))).toEqual({ ok: false, reason: 'only 4 stones; an eternity band has them all the way round' });
    expect(eternityFit(await row(stl([torus(9.5, 1)]), 'STL'))).toMatchObject({ ok: false, reason: /an STL file does not say which parts are stones/ });
    expect(eternityFit({ ...(await row(eternity())), status: 'CHECK_KIND' })).toEqual({ ok: false, reason: 'it is not ready in the library' });
    expect(eternityFit({ ...(await row(eternity())), storageKey: null })).toEqual({ ok: false, reason: 'the file itself was not kept' });
  });
});

describe('the maker pack for the engine’s own eternity styles', () => {
  it('makes the band as cast, with no file and no database', async () => {
    const heart = { style: 'three-prong-heart', shape: 'heart', stoneSize: 6, metal: 'yellow', karat: '18k', size: 54 };
    const sheet = await makerSheet('eternity', heart);
    expect(sheet.title).toBe('Three-prong heart eternity band');
    expect(sheet.grams).toBeGreaterThan(1);
    const rows = sheet.sections.flatMap((s) => s.rows);
    expect(rows).toContainEqual(['Setting', 'Three-prong heart']);
    expect(rows).toContainEqual(['Prongs', 'Cast at full length; the setter cuts and rounds them over the stones']);
    const stl = await makerStl('eternity', heart, 'metal', 'JB-ET-2');
    const triangles = new DataView(stl.buffer, stl.byteOffset).getUint32(80, true);
    expect(triangles).toBeGreaterThan(1000);
    expect(stl.length).toBe(84 + triangles * 50);

    // The classic style's prongs are made finished: nothing for the setter to cut.
    const classic = await makerSheet('eternity', { style: 'classic-two-prong', shape: 'round', stoneSize: 3.9, size: 54 });
    expect(classic.sections.flatMap((s) => s.rows).find((r) => r[0] === 'Prongs')).toBeUndefined();
    expect(classic.grams).toBeGreaterThan(1);
  }, 60_000);
});

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('eternity builder styles from the library', () => {
  let db: PrismaClient;
  let tenant: Tenant;

  const libraryFile = async (name: string, bytes: Uint8Array) => {
    const r = await readCad(bytes);
    return db.cadFile.create({
      data: {
        tenantId: tenant.id, name, folder: 'Bands', kind: r.kind, kindReason: r.reason, status: 'READY', format: 'RHINO',
        sha256: sha256(bytes), sizeBytes: bytes.length, storageKey: `cad/${tenant.id}/${sha256(bytes)}.3dm`,
        facts: r.facts as unknown as Prisma.InputJsonValue,
      },
    });
  };

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
    await db.$executeRawUnsafe('TRUNCATE "tenants" RESTART IDENTITY CASCADE');
    tenant = await db.tenant.create({ data: { name: 'Eternity Co', slug: 'eternity-co', platformType: 'CUSTOM' } });
  });
  beforeEach(async () => {
    await db.eternityStyle.deleteMany();
    await db.cadFile.deleteMany();
  });
  afterAll(async () => {
    await db?.$disconnect();
  });

  it('adds a style, waits for the worker, and takes it out and back', async () => {
    const round = await libraryFile('3.9MM RD ETERNITY BAND 3DM', eternity());
    const cushion = await libraryFile('CUSHION ETERNITY BAND REV', stonesRound(18));
    expect((await eternityStates(db, tenant.id, [round.id])).get(round.id)).toBeUndefined();

    // Named as the shop names rings; each new style goes after the others.
    expect(await useForEternity(db, tenant.id, round.id)).toBe('3.9mm Rd Eternity Band');
    expect(await useForEternity(db, tenant.id, cushion.id)).toBe('Cushion Eternity Band');
    const styles = await db.eternityStyle.findMany({ orderBy: { position: 'asc' } });
    expect(styles.map((s) => [s.name, s.position, s.isActive, s.readyAt])).toEqual([
      ['3.9mm Rd Eternity Band', 0, true, null],
      ['Cushion Eternity Band', 1, true, null],
    ]);
    const id = styles[0]!.id;
    expect((await eternityStates(db, tenant.id, [round.id])).get(round.id)).toEqual({ state: 'preparing', id, name: '3.9mm Rd Eternity Band' });

    // The worker made it ready.
    await db.eternityStyle.update({ where: { id }, data: { readyAt: new Date(), shape: 'round' } });
    expect((await eternityStates(db, tenant.id, [round.id])).get(round.id)).toMatchObject({ state: 'ready' });

    expect(await renameEternityStyle(db, tenant.id, id, '  Classic   two-prong ')).toBe(true);
    expect(await renameEternityStyle(db, tenant.id, id, '   ')).toBe(false);
    expect((await eternityStates(db, tenant.id, [round.id])).get(round.id)).toMatchObject({ name: 'Classic two-prong' });

    // Taken out it stays (orders may point at it); using it again switches it back on, as it was.
    expect(await stopUsingForEternity(db, tenant.id, id)).toBe(true);
    expect((await eternityStates(db, tenant.id, [round.id])).get(round.id)).toMatchObject({ state: 'off' });
    expect(await useForEternity(db, tenant.id, round.id)).toBe('Classic two-prong');
    expect((await eternityStates(db, tenant.id, [round.id])).get(round.id)).toMatchObject({ state: 'ready' });
    expect(await db.eternityStyle.count({ where: { cadId: round.id } })).toBe(1);

    // Another store's styles are out of reach.
    const other = await db.tenant.create({ data: { name: 'Other', slug: 'other-eternity', platformType: 'CUSTOM' } });
    expect(await stopUsingForEternity(db, other.id, id)).toBe(false);
    expect(await renameEternityStyle(db, other.id, id, 'Mine')).toBe(false);
    await expect(useForEternity(db, other.id, round.id)).rejects.toThrow('That file is no longer in the library.');
    expect((await eternityStates(db, other.id, [round.id])).size).toBe(0);
  });

  it('shows why a file could not be used, and tries it again on request', async () => {
    const f = await libraryFile('FLAT BAND', stonesRound(12));
    await useForEternity(db, tenant.id, f.id);
    const s = await db.eternityStyle.findFirstOrThrow({ where: { cadId: f.id } });
    await db.eternityStyle.update({ where: { id: s.id }, data: { error: 'Not an eternity band the builder can use: the stones have no crown or no pavilion' } });
    expect((await eternityStates(db, tenant.id, [f.id])).get(f.id)).toEqual({
      state: 'failed', id: s.id, name: 'Flat Band', error: 'Not an eternity band the builder can use: the stones have no crown or no pavilion',
    });
    await useForEternity(db, tenant.id, f.id);
    expect(await db.eternityStyle.findUniqueOrThrow({ where: { id: s.id } })).toMatchObject({ error: null, readyAt: null, isActive: true });
  });

  it('refuses files that cannot be a style, in plain words', async () => {
    const plain = await libraryFile('PLAIN BAND', band());
    const err = await useForEternity(db, tenant.id, plain.id).catch((e) => e);
    expect(err).toBeInstanceOf(EternityError);
    expect(err.message).toBe('PLAIN BAND cannot be an eternity style: it has no stones.');
    expect(await db.eternityStyle.count()).toBe(0);
  });

  it('makes the Workshop’s maker pack from the style, as cast, and keeps the file while bands are on order', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'eternity-maker-'));
    try {
      const storage = diskStorage(dir);
      // The worker's work: the band converted into the style's files.
      const bytes = eternityBand();
      const converted = await convertEternity(bytes, { label: 'Two-prong' });
      const f = await libraryFile('TWO PRONG ETERNITY', bytes);
      await storage.put(f.storageKey!, bytes);
      await storage.put(convertedKey(tenant.id, f.sha256, 'eternity.json'), new TextEncoder().encode(JSON.stringify(converted.json)));
      await storage.put(convertedKey(tenant.id, f.sha256, 'eternity.b64.txt'), new TextEncoder().encode(converted.b64));
      await useForEternity(db, tenant.id, f.id);
      const style = await db.eternityStyle.update({ where: { tenantId_cadId: { tenantId: tenant.id, cadId: f.id } }, data: { readyAt: new Date(), shape: 'round', name: 'Classic two-prong' } });

      const design = { style: style.id, shape: 'oval', stoneSize: 3.5, orientation: 'east-west', metal: 'white', karat: '14k', size: 54 };
      const deps = { db, storage };
      const sheet = await makerSheet('eternity', design, deps);
      expect(sheet.grams).toBeGreaterThan(1);
      const rows = sheet.sections.flatMap((s) => s.rows);
      expect(rows).toContainEqual(['Prongs', 'Cast at full length; the setter cuts and rounds them over the stones']);
      const stl = await makerStl('eternity', design, 'metal', 'JB-ET-1', deps);
      const triangles = new DataView(stl.buffer, stl.byteOffset).getUint32(80, true);
      expect(triangles).toBeGreaterThan(1000);
      expect(stl.length).toBe(84 + triangles * 50);

      // Ordered: the band stays in the library, even when its style is taken out of the builder.
      const vendor = await db.castingVendor.upsert({ where: { name: 'Platform Foundry' }, update: {}, create: { name: 'Platform Foundry' } });
      await db.castingOrder.create({
        data: {
          tenantId: tenant.id, jobBagNumber: 'JB-ET-1', externalOrderId: 'ET-1', vendorId: vendor.id, status: 'IN_PRODUCTION', currentStage: 'CAD_PREP',
          ringSize: '54', castingCost: '0', stoneCost: '0', retailTotal: '2500', centerStoneSnapshot: { inventory: 'DESIGN' }, customDesign: { kind: 'eternity', design, title: 'Eternity band' },
        },
      });
      expect(await filesOnOrder(db, tenant.id, [f.id])).toEqual(new Set([f.id]));
      await stopUsingForEternity(db, tenant.id, style.id);
      expect(await removeDesign(deps, tenant.id, f.id)).toBe(false);
      expect(await db.cadFile.count({ where: { id: f.id } })).toBe(1);
      expect((await makerSheet('eternity', design, deps)).grams).toBeCloseTo(sheet.grams, 6);

      // A band nobody ordered can go, its style with it.
      const plain = await libraryFile('SPARE ETERNITY', stonesRound(12));
      await useForEternity(db, tenant.id, plain.id);
      expect(await filesOnOrder(db, tenant.id, [plain.id])).toEqual(new Set());
      expect(await removeDesign(deps, tenant.id, plain.id)).toBe(true);
      expect(await db.eternityStyle.count({ where: { cadId: plain.id } })).toBe(0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
