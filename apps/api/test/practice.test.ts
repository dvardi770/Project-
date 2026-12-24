import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadRingEngine, measureRing, practiceRings, RING_METALS, SAMPLE_PRICES } from '../scripts/practice-rings';
import { practiceDiamonds, siteHosts } from '../scripts/practice-store';
import { GRAMS_PER_OUNCE } from '../src/services/manufacturing';
import { findManifest, loadRemoteManifest } from '../src/services/renders';

describe('practice store', () => {
  it('has a spread of sample diamonds priced like wholesale', () => {
    const stones = practiceDiamonds();
    expect(stones).toHaveLength(57);
    expect(new Set(stones.map((s) => s.sourceStockId)).size).toBe(57);
    // Up to large stones, as the ring builder takes up to 20 ct.
    expect(Math.max(...stones.map((s) => Number(s.carat)))).toBeGreaterThan(10);
    expect(stones.every((s) => String(s.sourceStockId).startsWith('practice-') && String(s.certificateNumber).startsWith('PRACTICE-'))).toBe(true);
    expect(new Set(stones.map((s) => s.shape)).size).toBeGreaterThanOrEqual(8);
    expect(stones.some((s) => s.origin === 'LAB_GROWN') && stones.some((s) => s.origin === 'NATURAL')).toBe(true);
    for (const s of stones) {
      const carat = Number(s.carat), perCarat = Number(s.wholesalePrice) / carat;
      // Natural: about $1,500–40,000 a carat; lab-grown far less.
      if (s.origin === 'NATURAL') expect(perCarat, String(s.sourceStockId)).toBeGreaterThan(1500);
      else expect(perCarat, String(s.sourceStockId)).toBeLessThan(4000);
      expect(perCarat).toBeLessThan(40000);
    }
  });

  it('works from the site and its www twin', () => {
    expect(siteHosts('my-shop.com')).toEqual({ url: 'https://my-shop.com', hosts: ['my-shop.com', 'www.my-shop.com'] });
    expect(siteHosts('https://www.my-shop.com/ring-builder/')).toEqual({ url: 'https://www.my-shop.com', hosts: ['www.my-shop.com', 'my-shop.com'] });
  });
});

describe('practice rings', () => {
  it('puts every head of the 3D engine on every band, the featured rings first', async () => {
    const engine = await loadRingEngine();
    const rings = practiceRings(engine);
    expect(rings).toHaveLength(Object.keys(engine.HEADS).length * Object.keys(engine.SHANKS).length);
    expect(rings).toHaveLength(273);
    expect(new Set(rings.map((r) => r.sku)).size).toBe(273);
    expect(new Set(rings.map((r) => r.name)).size).toBe(273);
    expect(rings.slice(0, 8).map((r) => r.name)).toEqual(expect.arrayContaining(['Classic Solitaire', 'Round Halo', 'Three Stone', 'Vintage Milgrain']));
    const ring = (head: string, shank: string) => rings.find((r) => r.design.head === head && r.design.shank === shank)!;
    expect(ring('halo', 'twist')).toMatchObject({
      sku: 'PRACTICE-HALO-TWIST',
      name: 'Halo · Twist',
      style: 'HALO',
      description: 'A ring of small diamonds tight round the centre stone, on two strands twisted together.',
    });
    expect(ring('four-prong', 'classic').sku).toBe('PRACTICE-CLASSIC-SOLITAIRE');
    expect([ring('four-prong', 'channel'), ring('claw-prong', 'cathedral-pave'), ring('tulip', 'pave'), ring('compass', 'classic'), ring('secret-bezel', 'pave')].map((r) => r.style))
      .toEqual(['CHANNEL', 'CATHEDRAL', 'PAVE', 'SOLITAIRE', 'BEZEL']);
    expect(practiceRings(engine, true)).toHaveLength(8);
  });

  it('weighs a ring once and prices it in every metal, two-tone included', async () => {
    const engine = await loadRingEngine();
    const rings = practiceRings(engine);
    const heads = new Map();
    const ring = (head: string, shank: string) => measureRing(engine, rings.find((r) => r.design.head === head && r.design.shank === shank)!, heads);

    const halo = ring('halo', 'channel');
    expect(halo.sideStones).toMatchObject([
      { position: 'halo', shape: 'ROUND', quantity: 16 },
      { position: 'band', shape: 'PRINCESS', quantity: 18, sizeMm: '1.45' },
    ]);
    expect(halo.variants.map((v) => [v.metal, v.headMetal])).toEqual(RING_METALS);
    const one = (metal: string, headMetal: string | null = null) => halo.variants.find((v) => v.metal === metal && v.headMetal === headMetal)!;
    expect(+one('PLATINUM_950').metalWeightGrams).toBeGreaterThan(+one('WHITE_GOLD_14K').metalWeightGrams * 1.5);
    expect(+one('YELLOW_GOLD_14K', 'PLATINUM_950').metalWeightGrams).toBeGreaterThan(+one('YELLOW_GOLD_14K').metalWeightGrams);
    // The making price: the gold at the sample price, plus 30%, plus the accent diamonds; rounded up to $5.
    const accents = halo.sideStones.reduce((n, s) => n + Number(s.totalCarat), 0);
    const white = one('WHITE_GOLD_14K');
    const expected = +white.metalWeightGrams * 0.585 * (SAMPLE_PRICES.GOLD / GRAMS_PER_OUNCE) * 1.3 + accents * SAMPLE_PRICES.accentUsdPerCarat;
    expect(Number(white.castingCost)).toBeGreaterThanOrEqual(expected - 0.5);
    expect(Number(white.castingCost)).toBeLessThan(expected + 5.5);
    for (const v of halo.variants) expect(Number(v.castingCost) % 5).toBe(0);

    expect(ring('three-stone', 'classic').sideStones).toEqual([{ position: 'sides', shape: 'ROUND', quantity: 2, totalCarat: '0.390', sizeMm: '3.70' }]);
    expect(ring('four-prong', 'classic').sideStones).toEqual([]);
  });
});

describe('render manifests from where the renders are published', () => {
  let base = '', hits = 0;
  const server = createServer((req, res) => {
    hits++;
    if (req.url === '/renders/catalog/media/manifest.json') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ metals: {}, colours: {}, combos: [{ id: 'round-halo', variants: {} }] }));
    } else res.writeHead(404).end();
  });
  beforeAll(async () => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/renders`;
  });
  afterAll(() => server.close());

  it('reads the manifest over the network when there is no copy on disk, and keeps it', async () => {
    const m = await findManifest({ rendersPublicUrl: base }, 'catalog');
    expect(m?.combos[0]?.id).toBe('round-halo');
    const before = hits;
    await loadRemoteManifest(base, 'catalog');
    expect(hits).toBe(before);
  });

  it('gives null for a collection that is not there (and does not ask again at once)', async () => {
    expect(await loadRemoteManifest(base, 'missing')).toBeNull();
    const before = hits;
    expect(await loadRemoteManifest(base, 'missing')).toBeNull();
    expect(hits).toBe(before);
  });
});
