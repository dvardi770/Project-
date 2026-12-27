/**
 * From the design library to the shop: the suggestion worked out from each file (name, style,
 * diamond, metal weight), which files can go in the ring builder, and adding, listing and taking
 * rings out against a real Postgres (skipped without TEST_DATABASE_URL).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Prisma, PrismaClient, type CadFile, type Tenant } from '@jewelry/db';
import { readCad, readStl } from '../src/lib/cad';
import { sha256 } from '../src/lib/designs';
import { addToShop, removeFromShop, ShopError, shopFit, shopName, shopStates, suggestedForShop, variantsFor } from '../src/lib/shop';
import { band, file3dm, loadRhino, ring, stl, stone, torus } from './cad-fixtures';

beforeAll(loadRhino);

type Row = Pick<CadFile, 'name' | 'folder' | 'kind' | 'status' | 'format' | 'facts'>;
async function row(name: string, bytes: Uint8Array, folder: string | null = 'Rings', format: 'RHINO' | 'STL' = 'RHINO'): Promise<Row> {
  const r = format === 'STL' ? readStl(bytes) : await readCad(bytes);
  return { name, folder, kind: r.kind, status: 'READY', format, facts: r.facts as unknown as Prisma.JsonValue };
}

describe('shop names', () => {
  it('tidies what designers put in file names', () => {
    expect(shopName('OVAL HALO RING 3DM FINALIZE')).toBe('Oval Halo Ring');
    expect(shopName('RING 5 (REV) 3DM')).toBe('Ring 5');
    expect(shopName('Revised Pear RIng size 6.5')).toBe('Pear RIng');
    expect(shopName('SOLITARE RING (2.44CT) 3DM')).toBe('Solitare Ring (2.44ct)');
    expect(shopName('Princess Diamond Ring&Band')).toBe('Princess Diamond Ring&Band');
    expect(shopName('Solitaire 6.5 mm (copy)')).toBe('Solitaire 6.5 mm');
    expect(shopName('Halo [final copy] ring')).toBe('Halo ring');
  });
});

describe('what a library file goes in the shop as', () => {
  it('suggests a ring with a centre stone: style, shape, carats and metal weight', async () => {
    const fit = shopFit(await row('OVAL HALO RING 3DM', ring(6.5), 'Rings/Halo'));
    expect(fit.ok).toBe(true);
    if (!fit.ok) return;
    const s = fit.suggestion;
    expect(s).toMatchObject({ name: 'Oval Halo Ring', style: 'HALO', shape: 'OVAL', caratFromName: false, oneOff: null });
    // A 6.5 × 6.5 mm oval seat: 0.0037 × 6.5³ ≈ 1.02 ct, ±20%.
    expect([s.caratMin, s.caratMax]).toEqual([0.8, 1.2]);
    // 14K white gold is 12.9 g/cm³: grams follow the metal volume.
    expect(s.grams.WHITE_GOLD_14K).toBeGreaterThan(0);
    expect(s.grams.PLATINUM_950 / s.grams.WHITE_GOLD_14K).toBeCloseTo(20.1 / 12.9, 2);
  });

  it('takes the carat weight from the name when it says one, and the style from the stones', async () => {
    const fit = shopFit(await row('ROUND RING 1.5CT', ring(6.5), 'Rings'));
    expect(fit.ok && fit.suggestion).toMatchObject({ shape: 'ROUND', style: 'SOLITAIRE', caratFromName: true, caratMin: 1.25, caratMax: 1.7 });
  });

  it('does not tick likely one-offs', async () => {
    const named = shopFit(await row('SHAY NAME RING 3DM', ring(6.5)));
    expect(named.ok && named.suggestion.oneOff).toBe('“NAME” in its name');
    const big = shopFit(await row('GIANT RING', file3dm([torus(9.5, 1), torus(2.2, 0.5)], [stone(16, 0, 0, 13)])));
    expect(big.ok && big.suggestion.oneOff).toMatch(/ct centre stone \(a gemstone ring\?\)/);
  });

  it('keeps out what has no diamond to choose, with the reason', async () => {
    expect(shopFit(await row('PLAIN BAND', band(), 'Bands'))).toEqual({ ok: false, reason: 'a band: the shop has no page for ready-made bands yet' });
    expect(shopFit(await row('Ring', stl([torus(9.5, 1), stone(5, 0, 0, 12)]), 'Rings', 'STL'))).toMatchObject({ ok: false, reason: /an STL has no seat/ });
    expect(shopFit(await row('Setting', file3dm([torus(9.5, 1), stone(5, 0, 0, 12)])))).toMatchObject({ ok: false, reason: /no seat for a centre diamond/ });
    const loose = await row('Loose', file3dm([torus(9.5, 1), torus(2.2, 0.5)], [stone(6.5, 0, 0, 13)], '', 'Default'));
    expect(shopFit(loose)).toMatchObject({ ok: false, reason: /Metal layers/ });
    expect(shopFit({ ...(await row('Unsure', ring(6.5))), status: 'CHECK_KIND' })).toMatchObject({ ok: false, reason: /Need a look/ });
  });

  it('prices each metal from its weight and the day’s price', async () => {
    const fit = shopFit(await row('RING', ring(6.5)));
    if (!fit.ok) throw new Error('expected a fit');
    const variants = variantsFor(fit.suggestion, { GOLD: 2400 }, { markupPercent: 30, accentUsdPerCarat: null });
    expect(variants.map((v) => v.metal)).toEqual(['WHITE_GOLD_14K', 'YELLOW_GOLD_14K', 'ROSE_GOLD_14K', 'WHITE_GOLD_18K', 'YELLOW_GOLD_18K', 'ROSE_GOLD_18K']);
    const w = variants[0]!;
    // grams × 58.5% × $2400 / 31.1035 g × 1.3
    expect(w.cost).toBeCloseTo(w.grams * 0.585 * (2400 / 31.1034768) * 1.3, 1);
  });
});

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('adding library rings to the shop', () => {
  let db: PrismaClient;
  let tenant: Tenant;
  const pricing = { markupPercent: 30, accentUsdPerCarat: null };

  const libraryFile = async (name: string, bytes: Uint8Array, folder = 'Rings') => {
    const r = await readCad(bytes);
    return db.cadFile.create({
      data: {
        tenantId: tenant.id, name, folder, kind: r.kind, kindReason: r.reason, status: 'READY', format: 'RHINO',
        sha256: sha256(bytes), sizeBytes: bytes.length, storageKey: `cad/${tenant.id}/${sha256(bytes)}.3dm`,
        facts: r.facts as unknown as Prisma.InputJsonValue,
      },
    });
  };

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
    await db.$executeRawUnsafe('TRUNCATE "tenants", "virtual_settings", "metal_prices" RESTART IDENTITY CASCADE');
    tenant = await db.tenant.create({ data: { name: 'Library Co', slug: 'library-co', platformType: 'CUSTOM' } });
  });
  beforeEach(async () => {
    await db.virtualSetting.deleteMany();
    await db.cadFile.deleteMany();
    await db.metalPrice.deleteMany();
  });
  afterAll(async () => {
    await db?.$disconnect();
  });

  it('needs a recent gold price', async () => {
    const f = await libraryFile('Oval Ring', ring(6.5));
    await expect(addToShop(db, tenant.id, [f.id], pricing)).rejects.toBeInstanceOf(ShopError);
  });

  it('adds the suggested rings, waits for their 3D, and takes them out and back', async () => {
    await db.metalPrice.createMany({ data: [{ metal: 'GOLD', usdPerOunce: 2400, source: 'test' }, { metal: 'PLATINUM', usdPerOunce: 950, source: 'test' }] });
    const oval = await libraryFile('OVAL HALO RING 3DM', ring(6.5), 'Rings/Halo');
    const named = await libraryFile('SHAY NAME RING', ring(7));
    const plain = await libraryFile('PLAIN BAND', band(), 'Bands');

    // "Add all suggested": the one-off and the band are left out.
    expect(await suggestedForShop(db, tenant.id)).toEqual([oval.id]);
    const added = await addToShop(db, tenant.id, [oval.id, named.id, plain.id], pricing);
    expect(added.added).toEqual(['Oval Halo Ring', 'Shay Name Ring']);
    expect(added.skipped).toEqual([{ name: 'PLAIN BAND', reason: 'a band: the shop has no page for ready-made bands yet' }]);

    const setting = await db.virtualSetting.findFirstOrThrow({ where: { cadId: oval.id }, include: { variants: true } });
    expect(setting).toMatchObject({ tenantId: tenant.id, name: 'Oval Halo Ring', style: 'HALO', compatibleShapes: ['OVAL'], isActive: true, design: { cad: { version: null } } });
    expect(setting.sku).toMatch(/^M-OVAL-HALO-RING-[0-9A-F]{6}$/);
    expect(setting.variants).toHaveLength(7);
    expect(setting.variants.every((v) => v.castingCost.toNumber() > 0 && v.metalWeightGrams!.toNumber() > 0)).toBe(true);

    expect((await shopStates(db, tenant.id, [oval.id, plain.id])).get(oval.id)).toEqual({ state: 'preparing' });
    await db.virtualSetting.update({ where: { id: setting.id }, data: { design: { cad: { version: 1 } } } });
    expect((await shopStates(db, tenant.id, [oval.id])).get(oval.id)).toEqual({ state: 'listed' });
    expect(await addToShop(db, tenant.id, [oval.id], pricing)).toMatchObject({ added: [], alreadyListed: 1 });

    expect(await removeFromShop(db, tenant.id, [oval.id])).toBe(1);
    expect((await shopStates(db, tenant.id, [oval.id])).get(oval.id)).toEqual({ state: 'removed' });
    // Taken out rings are not suggested again, but can be put back as they were.
    expect(await suggestedForShop(db, tenant.id)).toEqual([]);
    expect(await addToShop(db, tenant.id, [oval.id], pricing)).toMatchObject({ added: ['OVAL HALO RING 3DM'] });
    expect(await db.virtualSetting.count({ where: { cadId: oval.id } })).toBe(1);
    expect((await shopStates(db, tenant.id, [oval.id])).get(oval.id)).toEqual({ state: 'listed' });

    // Another store's rings are out of reach.
    const other = await db.tenant.create({ data: { name: 'Other', slug: 'other-lib', platformType: 'CUSTOM' } });
    expect(await removeFromShop(db, other.id, [oval.id])).toBe(0);
    expect(await addToShop(db, other.id, [plain.id], pricing)).toMatchObject({ added: [], skipped: [] });
  });
});
