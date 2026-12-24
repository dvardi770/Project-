import { describe, expect, it, vi } from 'vitest';
import {
  NivodaClient,
  assertPlausiblePrices,
  ingestNivoda,
  normalizeNivodaItem,
  splitBand,
  usableProgress,
  NIVODA_RESUME_MAX_AGE_MS,
  type NivodaItem,
  type NivodaProgressStore,
  type NivodaSyncProgress,
} from './nivodaIngestor';

function item(n: number, overrides: Partial<NivodaItem> = {}): NivodaItem {
  return {
    id: `offer-${n}`,
    price: 525200,
    discount: -32.5,
    diamond: {
      id: `stone-${n}`,
      video: 'http://v360.example.com/view/1',
      image: ' https://cdn.example.com/1.jpg ',
      availability: 'AVAILABLE',
      certificate: {
        lab: 'GIA',
        shape: 'ROUND',
        certNumber: 'GIA-2141438167',
        carats: 1.01,
        color: 'G',
        clarity: 'VS1',
        cut: 'EX',
        polish: 'EX',
        symmetry: 'VG',
        floInt: 'NON',
        length: 6.45,
        width: 6.48,
        depth: 3.99,
        depthPercentage: 61.8,
        table: 57,
      },
    },
    ...overrides,
  };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const authOk = () => json({ data: { authenticate: { username_and_password: { token: 'tok-1' } } } });
// Queries run inside `as(token: $token)`, so their answers come under `as` (Nivoda's guide, §4.2).
const page = (items: NivodaItem[], total: number) =>
  json({ data: { as: { diamonds_by_query: { total_count: total, items } } } });
const sent = (call: unknown[]) => JSON.parse((call[1] as RequestInit).body as string) as { query: string; variables?: { token?: string } };

function fakeDb() {
  const upsert = vi.fn((args: unknown) => args);
  const updateMany = vi.fn().mockResolvedValue({ count: 3 });
  const $transaction = vi.fn(async (ops: unknown[]) => ops);
  const findMany = vi.fn().mockResolvedValue([]);
  return { db: { diamondCache: { upsert, updateMany, findMany }, $transaction } as never, upsert, updateMany };
}

const quiet = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const base = { username: 'u"ser', password: 'p\\w', sleep: async () => {}, logger: quiet };

describe('normalizeNivodaItem', () => {
  it('maps certificate, media and price (cents → dollars)', () => {
    const d = normalizeNivodaItem(item(1), 'NATURAL');
    expect(d).toMatchObject({
      source: 'NIVODA',
      sourceStockId: 'stone-1',
      origin: 'NATURAL',
      lab: 'GIA',
      certificateNumber: '2141438167',
      shape: 'ROUND',
      color: 'G',
      clarity: 'VS1',
      cut: 'EXCELLENT',
      symmetry: 'VERY_GOOD',
      fluorescence: 'NONE',
      videoUrl: 'https://v360.example.com/view/1',
      imageUrl: 'https://cdn.example.com/1.jpg',
      availability: 'AVAILABLE',
    });
    expect(d.wholesalePrice.toFixed(2)).toBe('5252.00');
    expect(d.pricePerCarat.toFixed(2)).toBe('5200.00');
    expect(d.rapDiscountPct?.toString()).toBe('-32.5');
  });

  it('honours priceUnit and rejects unusable items', () => {
    expect(normalizeNivodaItem(item(1, { price: 5252 }), 'LAB_GROWN', 'dollars').wholesalePrice.toFixed(2)).toBe('5252.00');
    expect(() => normalizeNivodaItem(item(1, { price: null }), 'NATURAL')).toThrow(/price/);
    expect(() => normalizeNivodaItem({ id: 'x', price: 1, diamond: { id: 's' } }, 'NATURAL')).toThrow(/certificate/);
  });
});

describe('NivodaClient', () => {
  it('authenticates once, escapes credentials and paginates by offset', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(authOk())
      .mockResolvedValueOnce(page([item(1), item(2)], 3))
      .mockResolvedValueOnce(page([item(3)], 3));
    const client = new NivodaClient({ ...base, pageSize: 2, fetch: fetchMock });

    const pages = [];
    for await (const p of client.paginate({ origin: 'LAB_GROWN' })) pages.push(p);

    expect(pages.map((p) => p.items.length)).toEqual([2, 1]);
    const queries = fetchMock.mock.calls.map((c) => sent(c).query);
    expect(queries[0]).toContain('username: "u\\"ser"');
    expect(queries[0]).toContain('password: "p\\\\w"');
    expect(fetchMock.mock.calls[0]![1].headers.authorization).toBeUndefined();
    expect(sent(fetchMock.mock.calls[0]!).variables).toBeUndefined();
    // The token goes to as(token: $token) as a variable, as Nivoda's guide shows, and as a Bearer header.
    expect(queries[1]).toMatch(/^query \(\$token: String!\) \{\s+as\(token: \$token\) \{\s+diamonds_by_query\(/);
    expect(sent(fetchMock.mock.calls[1]!).variables).toEqual({ token: 'tok-1' });
    expect(fetchMock.mock.calls[1]![1].headers.authorization).toBe('Bearer tok-1');
    expect(queries[1]).not.toContain('tok-1');
    // Only stones for sale now, within the builder's range.
    for (const filter of [
      'labgrown: true',
      'sizes: { from: 0.3, to: 20 }',
      'availability: AVAILABLE',
      'hide_memo: true',
      'color: [D, E, F, G, H, I, J]',
      'clarity: [FL, IF, VVS1, VVS2, VS1, VS2, SI1, SI2]',
      'certificate_lab: [GIA, IGI]',
      'has_image: true',
    ]) {
      expect(queries[1]).toContain(filter);
    }
    expect(queries[1]).toMatch(/offset: 0,\s+limit: 2/);
    expect(queries[2]).toMatch(/offset: 2,/);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('re-authenticates once when the token is rejected', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(authOk())
      .mockResolvedValueOnce(json({ errors: [{ message: 'Token expired' }] }))
      .mockResolvedValueOnce(authOk())
      .mockResolvedValueOnce(page([item(1)], 1));
    const client = new NivodaClient({ ...base, fetch: fetchMock });
    const result = await client.fetchPage({ origin: 'NATURAL' }, 0);
    expect(result.items).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('retries 429/5xx and network errors, then gives up', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({}, 503))
      .mockRejectedValueOnce(new Error('socket hang up'))
      .mockResolvedValueOnce(authOk());
    const client = new NivodaClient({ ...base, fetch: fetchMock });
    await expect(client.authenticate()).resolves.toBe('tok-1');

    const down = vi.fn().mockImplementation(async () => json({}, 429));
    const failing = new NivodaClient({ ...base, maxRetries: 2, fetch: down });
    await expect(failing.authenticate()).rejects.toThrow(/HTTP 429/);
    expect(down).toHaveBeenCalledTimes(3);
  });

  it('holds a stone by its current offer id, not its diamond id, and reports a refusal', async () => {
    const id = '32cd4f24-4b24-4c13-9f5e-8d561aed3978';
    const offer = '5c215e94-e1ad-474d-a6da-8fe047214c7c';
    const found = (availability: string) =>
      json({ data: { as: { get_diamond_by_id: { id: offer, diamond: { availability } } } } });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(authOk())
      .mockResolvedValueOnce(found('AVAILABLE'))
      .mockResolvedValueOnce(json({ data: { as: { create_hold: { id: 'hold-1', denied: false, until: '2026-11-20T10:00:00Z' } } } }))
      .mockResolvedValueOnce(found('AVAILABLE'))
      .mockResolvedValueOnce(json({ data: { as: { create_hold: { id: 'hold-2', denied: true, until: null } } } }))
      // sold, or gone from Nivoda: declined without asking for a hold
      .mockResolvedValueOnce(found('ON_HOLD'))
      .mockResolvedValueOnce(json({ data: { as: { get_diamond_by_id: null } } }));
    const client = new NivodaClient({ ...base, fetch: fetchMock });
    expect(await client.createHold(id)).toEqual({ id: 'hold-1', denied: false, until: '2026-11-20T10:00:00Z' });
    const lookup = sent(fetchMock.mock.calls[1]!);
    expect(lookup.query).toContain(`get_diamond_by_id(diamond_id: "${id}") { id diamond { availability } }`);
    expect(lookup.variables).toEqual({ token: 'tok-1' });
    const hold = sent(fetchMock.mock.calls[2]!);
    expect(hold.query).toMatch(/^mutation \(\$token: String!\) \{\s+as\(token: \$token\) \{/);
    expect(hold.query).toContain(`create_hold(ProductId: "${offer}", ProductType: Diamond)`);
    expect(hold.variables).toEqual({ token: 'tok-1' });
    expect(await client.createHold(id)).toMatchObject({ denied: true });
    expect(await client.createHold(id)).toEqual({ id: null, denied: true, until: null });
    expect(await client.createHold(id)).toEqual({ id: null, denied: true, until: null });
    expect(fetchMock).toHaveBeenCalledTimes(7);
    await expect(client.createHold('x" ) { id } evil')).rejects.toThrow(/not a Nivoda diamond id/);
  });

  it('leaves at least 30 seconds between requests, across every client', async () => {
    // Waits are measured from wherever earlier tests left the shared clock, so only their steps are compared.
    const waits: number[] = [];
    const sleep = async (ms: number) => {
      waits.push(ms);
    };
    const reply = () => vi.fn().mockImplementation(async () => authOk());
    const a = new NivodaClient({ ...base, sleep, fetch: reply() });
    const b = new NivodaClient({ ...base, sleep, fetch: reply() });
    await a.authenticate();
    await b.authenticate();
    await a.authenticate();
    expect(waits).toHaveLength(3);
    expect(waits[1]! - waits[0]!).toBeGreaterThan(29_000);
    expect(waits[1]! - waits[0]!).toBeLessThanOrEqual(30_000);
    expect(waits[2]! - waits[1]!).toBeGreaterThan(29_000);

    const free = vi.fn();
    const quick = new NivodaClient({ ...base, requestGapMs: 0, sleep: free, fetch: reply() });
    await quick.authenticate();
    await quick.authenticate();
    expect(free).not.toHaveBeenCalled();
    expect(() => new NivodaClient({ ...base, range: { labs: ['GIA] evil'] } })).toThrow(/not a Nivoda filter value/);
  });

  it('does not retry GraphQL errors', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => json({ errors: [{ message: 'Invalid credentials' }] }));
    const client = new NivodaClient({ ...base, fetch: fetchMock });
    await expect(client.authenticate()).rejects.toThrow(/Invalid credentials/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('ingestNivoda', () => {
  it('upserts both origins, counts rejects and flags unseen stones', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(authOk())
      .mockResolvedValueOnce(page([item(1), item(2, { price: null })], 2)) // natural
      .mockResolvedValueOnce(page([item(3, { price: 60000 })], 1)); // lab-grown
    const { db, upsert, updateMany } = fakeDb();

    const result = await ingestNivoda(db, { ...base, fetch: fetchMock });

    expect(result).toMatchObject({ fetched: 3, upserted: 2, rejected: 1, markedUnavailable: 3 });
    expect(upsert).toHaveBeenCalledTimes(2);
    const first = upsert.mock.calls[0]?.[0] as { where: unknown; create: { origin: string; syncRunId: string } };
    expect(first.where).toEqual({ source_sourceStockId: { source: 'NIVODA', sourceStockId: 'stone-1' } });
    expect(first.create.syncRunId).toBe(result.syncRunId);
    expect((upsert.mock.calls[1]?.[0] as typeof first).create.origin).toBe('LAB_GROWN');
    expect(updateMany).toHaveBeenCalledOnce();
  });

  it('refuses to save anything when prices are a hundred times off for the configured unit', async () => {
    // the account actually returns dollars, but the default (cents) is configured
    // (the first page holds the cheapest stones: here a $350 one)
    const inDollars = vi.fn().mockResolvedValueOnce(authOk()).mockResolvedValueOnce(page([item(1, { price: 350 })], 1));
    const a = fakeDb();
    await expect(ingestNivoda(a.db, { ...base, fetch: inDollars })).rejects.toThrow(
      /do not look like cents[\s\S]*NIVODA_PRICE_UNIT[\s\S]*"dollars"/,
    );
    expect(a.upsert).not.toHaveBeenCalled();
    expect(a.updateMany).not.toHaveBeenCalled();

    // the opposite mistake
    const inCents = vi.fn().mockResolvedValueOnce(authOk()).mockResolvedValueOnce(page([item(1)], 1));
    const b = fakeDb();
    await expect(ingestNivoda(b.db, { ...base, priceUnit: 'dollars', fetch: inCents })).rejects.toThrow(
      /do not look like dollars/,
    );
    expect(b.upsert).not.toHaveBeenCalled();
  });

  it('splits a carat range that holds more than one search returns', async () => {
    expect(splitBand({ from: 0.3, to: 5 })).toEqual([{ from: 0.3, to: 2.649 }, { from: 2.65, to: 5 }]);
    expect(splitBand({ from: 1, to: 1.02 })).toEqual([{ from: 1, to: 1.009 }, { from: 1.01, to: 1.02 }]);
    expect(splitBand({ from: 1, to: 1.01 })).toBeNull();

    const bands: string[] = [];
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const { query } = JSON.parse(String(init?.body)) as { query: string };
      if (query.includes('authenticate')) return authOk();
      const sizes = query.match(/sizes: \{ from: ([\d.]+), to: ([\d.]+) \}/)!;
      const offset = Number(query.match(/offset: (\d+)/)![1]);
      bands.push(`${sizes[1]}-${sizes[2]}@${offset}`);
      // The whole range holds 60,000 stones; each half fits in one search.
      if (sizes[1] === '0.3' && sizes[2] === '5') return page([item(1), item(2)], 60_000);
      if (sizes[1] === '0.3') return page(offset < 4 ? [item(10 + offset), item(11 + offset)] : [item(14)], 5);
      return page([item(20)], 1);
    });
    const { db, upsert, updateMany } = fakeDb();
    const result = await ingestNivoda(db, { ...base, origins: ['NATURAL'], pageSize: 2, range: { carats: { from: 0.3, to: 5 } }, fetch: fetchMock });
    expect(bands).toEqual(['0.3-5@0', '0.3-2.649@0', '0.3-2.649@2', '0.3-2.649@4', '2.65-5@0']);
    expect(result).toMatchObject({ fetched: 6, upserted: 6 });
    expect(upsert).toHaveBeenCalledTimes(6);
    expect(updateMany).not.toHaveBeenCalled(); // one origin only: not a full run
    expect(quiet.info).toHaveBeenCalledWith(expect.stringMatching(/natural 0\.3-5 ct: 60000 stones.*splitting/));
    expect(quiet.info).toHaveBeenCalledWith(expect.stringMatching(/natural 0\.3-2\.649 ct: 5 stones, 3 requests, about 2 min/));
  });

  it('keeps reading while pages come back full, when the total is only one page', async () => {
    // Nivoda's test server answered a total of exactly one page (50) for every search.
    const asked: string[] = [];
    const reply = (countReply: () => Response) =>
      vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
        const { query } = JSON.parse(String(init?.body)) as { query: string };
        if (query.includes('authenticate')) return authOk();
        if (query.includes('diamonds_by_query_count')) {
          asked.push('count');
          expect(query).toContain('diamonds_by_query_count(query: { labgrown: false, sizes: { from: 0.3, to: 20 }');
          return countReply();
        }
        const offset = Number(query.match(/offset: (\d+)/)![1]);
        asked.push(`@${offset}`);
        // 5 stones in pages of 2, each page claiming a total of 2
        return page(offset < 4 ? [item(offset + 1), item(offset + 2)] : [item(5)], 2);
      });

    const counted = fakeDb();
    const a = await ingestNivoda(counted.db, {
      ...base,
      origins: ['NATURAL'],
      pageSize: 2,
      fetch: reply(() => json({ data: { as: { diamonds_by_query_count: 5 } } })),
    });
    expect(asked).toEqual(['@0', 'count', '@2', '@4']);
    expect(a.fetched).toBe(5);
    expect(quiet.info).toHaveBeenCalledWith(expect.stringMatching(/natural 0\.3-20 ct: 5 stones, 3 requests/));

    // The count is not answered: the pages alone decide.
    asked.length = 0;
    const uncounted = fakeDb();
    const b = await ingestNivoda(uncounted.db, {
      ...base,
      origins: ['NATURAL'],
      pageSize: 2,
      fetch: reply(() => json({ errors: [{ message: 'Cannot query field "diamonds_by_query_count"' }] })),
    });
    expect(asked).toEqual(['@0', 'count', '@2', '@4']);
    expect(b.fetched).toBe(5);
    expect(quiet.warn).toHaveBeenCalledWith(expect.stringMatching(/could not count the stones/));

    // A real total of exactly one page costs one more request, which comes back empty.
    const exact = vi
      .fn()
      .mockResolvedValueOnce(authOk())
      .mockResolvedValueOnce(page([item(1), item(2)], 2))
      .mockResolvedValueOnce(page([], 2));
    const client = new NivodaClient({ ...base, pageSize: 2, fetch: exact });
    const pages = [];
    for await (const p of client.paginate({ origin: 'NATURAL' })) pages.push(p);
    expect(pages).toHaveLength(1);
    expect(exact).toHaveBeenCalledTimes(3);
  });

  it('judges plausibility per origin, on the median', () => {
    const at = (price: number) => normalizeNivodaItem(item(1, { price }), 'NATURAL'); // 1.01 ct
    expect(() => assertPlausiblePrices([at(30000), at(45000), at(9000000)], 'NATURAL', 'cents')).not.toThrow(); // one outlier
    expect(() => assertPlausiblePrices([at(8000), at(12000)], 'LAB_GROWN', 'cents')).not.toThrow(); // about $80 to $120 per carat
    expect(() => assertPlausiblePrices([at(300), at(450)], 'NATURAL', 'cents')).toThrow(); // a few dollars per carat
    expect(() => assertPlausiblePrices([at(800000)], 'LAB_GROWN', 'cents')).toThrow(); // $8,000 per carat for the cheapest lab stone
    expect(() => assertPlausiblePrices([], 'NATURAL', 'cents')).not.toThrow();
  });

  it('never flags stones after a failed or partial run', async () => {
    const failing = vi
      .fn()
      .mockResolvedValueOnce(authOk())
      .mockResolvedValueOnce(page([item(1)], 2))
      .mockImplementation(async () => json({ errors: [{ message: 'Internal error' }] }));
    const a = fakeDb();
    await expect(ingestNivoda(a.db, { ...base, pageSize: 1, fetch: failing })).rejects.toThrow(/Internal error/);
    expect(a.updateMany).not.toHaveBeenCalled();

    const partial = vi.fn().mockResolvedValueOnce(authOk()).mockResolvedValueOnce(page([item(1)], 1));
    const b = fakeDb();
    const result = await ingestNivoda(b.db, { ...base, origins: ['NATURAL'], fetch: partial });
    expect(result.markedUnavailable).toBe(0);
    expect(b.updateMany).not.toHaveBeenCalled();
  });
  it('notes how far a run got, and carries on a run cut short from there', async () => {
    let saved: NivodaSyncProgress | null = null;
    const saves: (NivodaSyncProgress | null)[] = [];
    const progress: NivodaProgressStore = {
      load: async () => saved,
      save: async (p) => {
        saved = p && (JSON.parse(JSON.stringify(p)) as NivodaSyncProgress);
        saves.push(saved);
      },
    };
    const asked: string[] = [];
    // Three natural stones and two lab-grown, a page each; the first run fails on the third page.
    const answer = (failAt?: number) =>
      vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
        const { query } = JSON.parse(String(init?.body)) as { query: string };
        if (query.includes('authenticate')) return authOk();
        const lab = query.includes('labgrown: true');
        const offset = Number(query.match(/offset: (\d+)/)![1]);
        asked.push(`${lab ? 'lab' : 'natural'}@${offset}`);
        if (lab) return page(offset < 2 ? [item(9 + offset, { price: 60000 })] : [], 2);
        if (offset === failAt) return json({ errors: [{ message: 'Internal error' }] });
        return page([item(offset + 1)], 3);
      });

    const first = fakeDb();
    await expect(ingestNivoda(first.db, { ...base, pageSize: 1, progress, fetch: answer(2) })).rejects.toThrow(/Internal error/);
    expect(asked).toEqual(['natural@0', 'natural@1', 'natural@2']);
    expect(saved).toMatchObject({ origin: 'NATURAL', bands: [{ from: 0.3, to: 20 }], offset: 2, fetched: 2, upserted: 2 });
    expect(first.updateMany).not.toHaveBeenCalled();
    const cutShort = saved!;

    // The next run carries on at the third natural stone, under the same run.
    asked.length = 0;
    const second = fakeDb();
    const result = await ingestNivoda(second.db, { ...base, pageSize: 1, progress, fetch: answer() });
    expect(asked).toEqual(['natural@2', 'lab@0', 'lab@1']);
    expect(result).toMatchObject({ syncRunId: cutShort.syncRunId, fetched: 5, upserted: 5 });
    expect(result.startedAt.toISOString()).toBe(cutShort.startedAt);
    expect((second.upsert.mock.calls[0]?.[0] as { create: { syncRunId: string } }).create.syncRunId).toBe(cutShort.syncRunId);
    // A whole run: what it never saw since the first part started is withdrawn.
    expect(second.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ lastSyncedAt: { lt: new Date(cutShort.startedAt) } }) }));
    expect(quiet.info).toHaveBeenCalledWith(expect.stringMatching(/carrying on the run started .* \(2 fetched so far\): natural 0\.3-20 ct from stone 2/));
    // Finished: nothing left to carry on.
    expect(saved).toBeNull();
    expect(saves.at(-2)).toMatchObject({ origin: 'LAB_GROWN', bands: [], offset: 0 });

    // A store that cannot be read starts a new run from the beginning.
    asked.length = 0;
    const unreadable: NivodaProgressStore = { load: async () => Promise.reject(new Error('database asleep')), save: async () => {} };
    await ingestNivoda(fakeDb().db, { ...base, pageSize: 1, progress: unreadable, fetch: answer() });
    expect(asked[0]).toBe('natural@0');
    expect(quiet.warn).toHaveBeenCalledWith(expect.stringMatching(/could not read how far the last run got/));
  });

  it('carries on only a sound run over the same stones, started less than a week ago', () => {
    const now = Date.parse('2026-12-24T12:00:00Z');
    const good: NivodaSyncProgress = {
      run: 'R', syncRunId: '0b9a1c4e-9a8f-4d2b-8c51-3f1e2d4c5b6a', startedAt: '2026-12-22T12:00:00.000Z',
      origin: 'LAB_GROWN', bands: [{ from: 0.3, to: 10.149 }, { from: 10.15, to: 20 }], offset: 150, fetched: 5000, upserted: 4990, rejected: 10, truncated: false,
    };
    const origins = ['NATURAL', 'LAB_GROWN'] as const;
    expect(usableProgress(good, 'R', origins, now)).toEqual(good);
    expect(usableProgress(good, 'other filters', origins, now)).toBeNull();
    expect(usableProgress(good, 'R', ['NATURAL'], now)).toBeNull();
    expect(usableProgress({ ...good, startedAt: new Date(now - NIVODA_RESUME_MAX_AGE_MS).toISOString() }, 'R', origins, now)).toBeNull();
    expect(usableProgress({ ...good, startedAt: '2026-12-25T00:00:00Z' }, 'R', origins, now)).toBeNull();
    expect(usableProgress({ ...good, bands: [{ from: 'x', to: 2 }] }, 'R', origins, now)).toBeNull();
    expect(usableProgress({ ...good, offset: -1 }, 'R', origins, now)).toBeNull();
    expect(usableProgress({ ...good, syncRunId: 'not-a-uuid' }, 'R', origins, now)).toBeNull();
    expect(usableProgress(null, 'R', origins, now)).toBeNull();
    expect(usableProgress('text', 'R', origins, now)).toBeNull();
  });
});
