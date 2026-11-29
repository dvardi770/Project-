/**
 * The design library: reading CAD files (ring, band or neither), spotting the same design twice,
 * storage, and the upload checks against a real Postgres (skipped without TEST_DATABASE_URL).
 * The .3dm files are made with rhino3dm (cad-fixtures.ts), so no real designs are needed.
 */
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient, type Tenant } from '@jewelry/db';
import { classify, readCad, readStl, sameDesign, type CadFacts } from '../src/lib/cad';
import { unzip, ZipError } from '../src/lib/zip';
import { diskStorage, s3Storage, signS3, storageKey, type CadStorage } from '../src/lib/cad-storage';
import { band, box, disc, eternity, file3dm, loadRhino, ring, stl, stlText, stone, tilted, torus, zipOf } from './cad-fixtures';
import { addDesign, addFiles, cleanFolder, designName, knownFiles, librarySummary, listDesigns, removeDesign, settleKind } from '../src/lib/designs';

beforeAll(loadRhino);

describe('reading CAD files', () => {
  it('tells a ring (centre stone) from a band', async () => {
    const a = await readCad(ring());
    expect(a.kind).toBe('RING');
    expect(a.reason).toBe('a 6.5 mm centre stone');
    expect(a.facts.stones).toBe(1);
    expect(a.facts.open).toBe(true);

    const b = await readCad(band());
    expect(b.kind).toBe('BAND');
    expect(b.reason).toBe('plain metal, no stones');
    expect(b.facts.sizeMm).toEqual([2, 21, 21]);
    // A torus: 2π²Rt² ≈ 187.5 mm³ (a little less, made of flat faces).
    expect(b.facts.metalVolumeMm3).toBeGreaterThan(175);
    expect(b.facts.metalVolumeMm3).toBeLessThan(188);

    const e = await readCad(eternity());
    expect(e.kind).toBe('BAND');
    expect(e.facts.stones).toBe(20);
  });

  it('leaves out what is not a ring: no finger hole, or the wrong size', async () => {
    const pendant = await readCad(file3dm([disc(10, 2)]));
    expect(pendant.kind).toBe('OTHER');
    expect(pendant.reason).toBe('there is no finger hole in the middle');
    const bangle = await readCad(file3dm([torus(32, 2)]));
    expect(bangle.kind).toBe('OTHER');
    expect(bangle.reason).toMatch(/not the size of a ring/);
    await expect(readCad(new TextEncoder().encode('not a rhino file'))).rejects.toThrow();
  });

  it('a setting saved without its centre stone is a ring', async () => {
    const setting = await readCad(file3dm([torus(9.5, 1), stone(5, 0, 0, 12)]));
    expect(setting.kind).toBe('RING');
    expect(setting.reason).toMatch(/^a head 3\.5 mm above the band, without its centre stone$/);
  });

  it('finds the metal when the designer left it off the Metal layers', async () => {
    // A Gem layer exists, so the file is in MatrixGold style, but the band sits on "Default".
    const b = await readCad(file3dm([torus(9.5, 1)], [], '', 'Default'));
    expect(b.kind).toBe('BAND');
    expect(b.facts.sizeMm).toEqual([2, 21, 21]);
  });

  it('three-stone rings count as rings', () => {
    const facts: CadFacts = {
      sizeMm: [8.6, 23.6, 27.9], metalPieces: 8, metalVolumeMm3: 1824, metalAreaMm2: 1085, stones: 3, stoneSizesMm: [9.1, 6.5, 6.5], open: true, units: 'Millimeters',
    };
    expect(classify(facts).kind).toBe('RING');
  });

  it('knows the same design when it was saved again, and a different size or stone when not', async () => {
    const first = await readCad(ring(6.5, 'first save'));
    const resaved = await readCad(ring(6.5, 'saved again'));
    expect(sameDesign(first.facts, resaved.facts)).toBe(true);
    expect(sameDesign(first.facts, (await readCad(ring(7.5))).facts)).toBe(false);
    expect(sameDesign(first.facts, (await readCad(file3dm([torus(10, 1), torus(2.2, 0.5)], [stone(6.5, 0, 0, 13)]))).facts)).toBe(false);
  });
});

describe('reading STL files', () => {
  const plain = [torus(9.5, 1)];
  const setting = [torus(9.5, 1), stone(5, 0, 0, 12)];

  it('tells a ring from a band by its head, since STL has no stones', () => {
    const b = readStl(stl(plain));
    expect(b).toMatchObject({ kind: 'BAND', reason: 'no head above the band (an STL file has no stones to go by)' });
    expect(b.facts).toMatchObject({ format: 'stl', sizeMm: [2, 21, 21], stones: 0, open: true, units: 'Millimeters' });
    expect(readStl(stl(setting))).toMatchObject({ kind: 'RING', reason: 'a head 3.5 mm above the band' });
    expect(readStl(stl([disc(10, 2)]))).toMatchObject({ kind: 'OTHER', reason: 'there is no finger hole in the middle' });
  });

  it('reads text STL, and STL saved in inches', () => {
    expect(readStl(stlText(plain)).facts.sizeMm).toEqual([2, 21, 21]);
    const inches = readStl(stl(plain, 1 / 25.4));
    expect(inches.kind).toBe('BAND');
    expect(inches.facts.units).toBe('Inches');
    expect(inches.facts.sizeMm).toEqual([2, 21, 21]);
    expect(() => readStl(new TextEncoder().encode('hello'))).toThrow('not an STL file');
  });

  it('matches an STL to the .3dm it was exported from, by size and metal', async () => {
    const rhino = await readCad(file3dm(plain));
    expect(sameDesign(rhino.facts, readStl(stl(plain)).facts)).toBe(true);
    expect(sameDesign(readStl(stl(plain)).facts, readStl(stl(plain)).facts)).toBe(true);
    expect(sameDesign(rhino.facts, readStl(stl([torus(9.5, 1.2)])).facts)).toBe(false);
  });
});

describe('files saved turned, and signets', () => {
  const setting = [torus(9.5, 1), stone(5, 0, 0, 12)];

  it('reads a tilted STL as it reads the upright .3dm, and matches the two', async () => {
    const upright = await readCad(file3dm(setting));
    const turned = readStl(stl(tilted(setting, 0.6)));
    expect(turned.kind).toBe('RING');
    expect(turned.facts.sizeMm.map((v) => Math.round(v))).toEqual(upright.facts.sizeMm.map((v) => Math.round(v)));
    expect(turned.facts.open).toBe(true);
    expect(sameDesign(upright.facts, turned.facts)).toBe(true);
    // The same ring a size larger is another design.
    expect(sameDesign(upright.facts, readStl(stl(tilted([torus(9.9, 1), stone(5, 0, 0, 12.4)], 0.6))).facts)).toBe(false);
  });

  it('takes a ring whose top is much wider than its back for a signet', async () => {
    // A plain band with a flat face on top, 10 mm along the finger: no stone, no tall head.
    const signet = await readCad(file3dm([torus(9.5, 1), box(0, 0, 10.4, 8, 10, 1.2)]));
    expect(signet.kind).toBe('RING');
    expect(signet.reason).toMatch(/^its top is \d+\.\d× wider than its back/);
    expect((await readCad(file3dm([torus(9.5, 1)]))).facts.widthRatio).toBeLessThan(1.3);
  });
});

describe('.zip archives', () => {
  const a = new TextEncoder().encode('first file');
  const b = new Uint8Array(5000).fill(7);

  it('unpacks stored and deflated files, leaving out folders, macOS extras and other files', () => {
    for (const deflate of [false, true]) {
      const zip = zipOf([
        { path: 'Rings/a.3dm', bytes: a },
        { path: 'Rings/b.STL', bytes: b },
        { path: '__MACOSX/Rings/._a.3dm', bytes: a },
        { path: 'notes.txt', bytes: a },
      ], deflate);
      const { entries, skipped } = unzip(zip, (p) => /\.(3dm|stl)$/i.test(p));
      expect(entries.map((e) => e.path)).toEqual(['Rings/a.3dm', 'Rings/b.STL']);
      expect([...entries[1]!.bytes]).toEqual([...b]);
      expect(skipped).toBe(2);
    }
  });

  it('refuses damaged archives', () => {
    const zip = zipOf([{ path: 'a.3dm', bytes: a }], false);
    zip[30 + 5] = zip[30 + 5]! ^ 0xff; // flip a byte of the file (after the 30-byte header and the name a.3dm)
    expect(() => unzip(zip, () => true)).toThrow(ZipError);
    expect(() => unzip(new Uint8Array(100), () => true)).toThrow('damaged or incomplete');
  });
});

describe('names and folders', () => {
  it('cleans what the browser sends', () => {
    expect(designName('Oval 2ct.3DM')).toBe('Oval 2ct');
    expect(designName('Rings\\Halo\\Pear.3dm')).toBe('Pear');
    expect(cleanFolder('/Rings//Halo/')).toBe('Rings/Halo');
    expect(cleanFolder('../../etc')).toBe('etc');
    expect(cleanFolder('')).toBeNull();
  });
});

describe('CAD storage', () => {
  it('signs bucket requests as AWS documents them', () => {
    // "Example: GET Object" in Amazon S3's Signature Version 4 documentation.
    const h = signS3(
      { region: 'us-east-1', accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY' },
      'GET',
      new URL('https://examplebucket.s3.amazonaws.com/test.txt'),
      new Date('2013-05-24T00:00:00Z'),
      { range: 'bytes=0-9' },
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    expect(h.authorization).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
    );
  });

  it('puts, gets and removes files in a bucket', async () => {
    const calls: { method: string; url: string; auth: string }[] = [];
    const kept = new Map<string, Uint8Array>();
    const storage = s3Storage({
      endpoint: 'https://acct.r2.example.com/',
      bucket: 'designs',
      region: 'auto',
      accessKeyId: 'id',
      secretAccessKey: 'secret',
      fetch: (async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        calls.push({ method: init?.method ?? 'GET', url, auth: (init?.headers as Record<string, string>).authorization ?? '' });
        if (init?.method === 'PUT') kept.set(url, new Uint8Array(init.body as Uint8Array));
        if (init?.method === 'GET') return kept.has(url) ? new Response(kept.get(url) as BodyInit) : new Response('', { status: 404 });
        return new Response(init?.method === 'DELETE' ? null : '', { status: init?.method === 'DELETE' ? 204 : 200 });
      }) as typeof fetch,
    });
    const key = storageKey('11111111-1111-4111-8111-111111111111', 'a'.repeat(64));
    await storage.put(key, new Uint8Array([1, 2, 3]));
    expect([...(await storage.get(key))]).toEqual([1, 2, 3]);
    await storage.remove(key);
    expect(calls.map((c) => c.method)).toEqual(['PUT', 'GET', 'DELETE']);
    expect(calls[0]!.url).toBe(`https://acct.r2.example.com/designs/${key}`);
    expect(calls[0]!.auth).toMatch(/^AWS4-HMAC-SHA256 Credential=id\/\d{8}\/auto\/s3\/aws4_request/);
    await expect(storage.put('../escape.3dm', new Uint8Array())).rejects.toThrow('Bad storage key');
  });
});

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('design library', () => {
  let db: PrismaClient;
  let tenant: Tenant;
  let other: Tenant;
  let dir: string;
  let storage: CadStorage;

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
    await db.$executeRawUnsafe('TRUNCATE "tenants" RESTART IDENTITY CASCADE');
    tenant = await db.tenant.create({ data: { name: 'Designs Co', slug: 'designs-co', platformType: 'CUSTOM' } });
    other = await db.tenant.create({ data: { name: 'Other Co', slug: 'other-co', platformType: 'CUSTOM' } });
  });
  beforeEach(async () => {
    await db.cadFile.deleteMany();
    dir = await mkdtemp(join(tmpdir(), 'cad-'));
    storage = diskStorage(dir);
  });
  afterAll(async () => {
    await db?.$disconnect();
  });

  const stored = async () => (await readdir(join(dir, 'cad', tenant.id)).catch(() => [])).length;

  it('keeps a design’s STL with its .3dm, whichever comes first, and unpacks .zip archives', async () => {
    const deps = { db, storage };
    const plain = [torus(9.5, 1)];
    // An archive with a band's .3dm, its STL, and a note.
    const zip = zipOf([
      { path: 'Wedding/Plain band.3dm', bytes: file3dm(plain) },
      { path: 'Wedding/Plain band.stl', bytes: stl(plain) },
      { path: 'Wedding/readme.txt', bytes: new TextEncoder().encode('hello') },
    ]);
    const added = await addFiles(deps, tenant.id, { bytes: zip, fileName: 'Bands 2024.zip', folder: 'Bands', chosenKind: 'BAND' });
    expect(added.ignored).toBe(1);
    expect(added.results.map((r) => [r.name, r.format, r.status])).toEqual([
      ['Plain band', 'RHINO', 'READY'],
      ['Plain band', 'STL', 'OTHER_FORMAT'],
    ]);
    expect(added.results[1]!.duplicateOf).toBe('Plain band');
    const kept = await db.cadFile.findFirstOrThrow({ where: { id: added.results[1]!.id } });
    expect(kept).toMatchObject({ folder: 'Bands/Bands 2024/Wedding', storageKey: storageKey(tenant.id, kept.sha256, 'STL') });
    // The same STL saved again (other bytes, same shape) is a duplicate of the kept STL.
    const again = await addDesign(deps, tenant.id, { bytes: stl(plain, 1.0000001), fileName: 'Plain band v2.stl', chosenKind: 'BAND' });
    expect(again).toMatchObject({ status: 'DUPLICATE', duplicateOf: 'Plain band' });

    // An STL first, then its .3dm: the .3dm becomes the main file and the STL moves under it.
    const settingShapes = [torus(9.5, 1), stone(5, 0, 0, 12)];
    const firstStl = await addDesign(deps, tenant.id, { bytes: stl(settingShapes), fileName: 'Bezel.stl', chosenKind: 'RING' });
    expect(firstStl).toMatchObject({ status: 'READY', kind: 'RING', format: 'STL' });
    const rhino = await addDesign(deps, tenant.id, { bytes: file3dm(settingShapes), fileName: 'Bezel.3dm', chosenKind: 'RING' });
    expect(rhino).toMatchObject({ status: 'READY', format: 'RHINO', joined: 'Bezel' });
    expect(await db.cadFile.findUniqueOrThrow({ where: { id: firstStl.id } })).toMatchObject({ status: 'OTHER_FORMAT', duplicateOfId: rhino.id });

    const rings = await listDesigns(db, tenant.id, 'rings');
    expect(rings.map((r) => [r.name, r.format, r.duplicates.map((d) => d.format)])).toEqual([['Bezel', 'RHINO', ['STL']]]);
    expect(await librarySummary(db, tenant.id)).toMatchObject({ rings: 1, bands: 1, otherFormats: 2, skipped: 1 });

    // Removing a design removes its other formats too.
    expect(await removeDesign(deps, tenant.id, rhino.id)).toBe(true);
    expect(await db.cadFile.count({ where: { id: { in: [rhino.id, firstStl.id] } } })).toBe(0);

    // A damaged archive adds nothing and says why.
    expect(await addFiles(deps, tenant.id, { bytes: new Uint8Array(64), fileName: 'broken.zip' })).toMatchObject({ results: [], error: expect.stringMatching(/damaged/) });
  });

  it('keeps one of two copies of a design uploaded at the same moment', async () => {
    const deps = { db, storage };
    const results = await Promise.all(
      ['A', 'B', 'C', 'D'].map((n) => addDesign(deps, tenant.id, { bytes: ring(7, `copy ${n}`), fileName: `Copy ${n}.3dm`, chosenKind: 'RING' })),
    );
    expect(results.map((r) => r.status).sort()).toEqual(['DUPLICATE', 'DUPLICATE', 'DUPLICATE', 'READY']);
    // The same bytes at the same moment: one row.
    const same = ring(7.5);
    const twice = await Promise.all([1, 2].map(() => addDesign(deps, tenant.id, { bytes: same, fileName: 'Twice.3dm' })));
    expect(twice.filter((r) => r.alreadyHad)).toHaveLength(1);
    expect(twice[0]!.id).toBe(twice[1]!.id);
  });

  it('keeps new rings and bands, skips the same file, copies of a design, and what is not a ring', async () => {
    const deps = { db, storage };
    const add = (bytes: Uint8Array, fileName: string, folder: string | null = 'Rings', chosenKind: 'RING' | 'BAND' | null = null) =>
      addDesign(deps, tenant.id, { bytes, fileName, folder, chosenKind });

    const solitaire = ring(6.5, 'v1');
    const a = await add(solitaire, 'Solitaire.3dm', 'Rings/Solitaires', 'RING');
    expect(a).toMatchObject({ name: 'Solitaire', status: 'READY', kind: 'RING' });

    // The same bytes under another name: nothing new.
    const again = await add(solitaire, 'Solitaire copy.3dm', 'Shortcuts/Rings', 'RING');
    expect(again).toMatchObject({ id: a.id, alreadyHad: true, name: 'Solitaire' });

    // Re-saved (different bytes, same design): recorded as a duplicate, not kept.
    const resaved = await add(ring(6.5, 'v2'), 'Solitaire final.3dm', 'Old', 'RING');
    expect(resaved).toMatchObject({ status: 'DUPLICATE', duplicateOf: 'Solitaire' });

    // A bigger centre stone is another design.
    expect(await add(ring(8), 'Solitaire 2ct.3dm', 'Rings', 'RING')).toMatchObject({ status: 'READY' });
    expect(await add(band(), 'Plain band.3dm', 'Bands', 'BAND')).toMatchObject({ status: 'READY', kind: 'BAND' });
    // Uploaded as a band but it has a centre stone: kept, marked for a look.
    const unsure = await add(ring(5.5), 'Mystery.3dm', 'Bands', 'BAND');
    expect(unsure).toMatchObject({ status: 'CHECK_KIND', kind: 'RING' });
    expect(await add(file3dm([disc(10, 2)]), 'Pendant.3dm', 'Rings', 'RING')).toMatchObject({ status: 'NOT_A_RING' });
    expect(await add(new TextEncoder().encode('junk'), 'Broken.3dm')).toMatchObject({ status: 'UNREADABLE' });

    // Kept files only: the duplicate, the pendant and the broken file are not stored.
    expect(await stored()).toBe(4);
    expect([...(await storage.get(storageKey(tenant.id, (await db.cadFile.findUniqueOrThrow({ where: { id: a.id } })).sha256)))]).toEqual([...solitaire]);

    expect(await librarySummary(db, tenant.id)).toMatchObject({ rings: 2, bands: 1, check: 1, skipped: 3 });
    expect((await listDesigns(db, tenant.id, 'skipped')).map((f) => f.name).sort()).toEqual(['Broken', 'Pendant', 'Solitaire final']);

    // The page asks before sending: known files come back with what became of them.
    const { createHash } = await import('node:crypto');
    const hash = createHash('sha256').update(solitaire).digest('hex');
    const known = await knownFiles(db, tenant.id, [hash, 'f'.repeat(64), 'not-a-hash']);
    expect(Object.keys(known)).toEqual([hash]);
    // Another store's library is its own.
    expect(await knownFiles(db, other.id, [hash])).toEqual({});
    expect(await addDesign(deps, other.id, { bytes: solitaire, fileName: 'Solitaire.3dm' })).toMatchObject({ status: 'READY' });

    // Settle the unsure one, then remove a file: it leaves storage too.
    expect(await settleKind(db, other.id, unsure.id, 'RING')).toBe(false);
    expect(await settleKind(db, tenant.id, unsure.id, 'RING')).toBe(true);
    expect(await librarySummary(db, tenant.id)).toMatchObject({ rings: 3, check: 0 });
    expect(await removeDesign(deps, other.id, a.id)).toBe(false);
    expect(await removeDesign(deps, tenant.id, a.id)).toBe(true);
    expect(await stored()).toBe(3);
    // The duplicate now points at nothing, and the same design can be added again.
    expect((await listDesigns(db, tenant.id, 'skipped')).find((f) => f.name === 'Solitaire final')?.duplicateOf).toBeNull();
    await rm(dir, { recursive: true, force: true });
  });
});
