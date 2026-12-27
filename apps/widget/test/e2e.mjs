/**
 * Browser test for <jewelry-configurator>. Loads the built bundle into a host
 * page whose CSS is deliberately hostile, mocks the storefront API, and walks
 * the wizard through all three cart hand-offs.
 *
 *   pnpm --filter @jewelry/widget test:e2e          (builds first)
 *   SCREENSHOTS=/some/dir node test/e2e.mjs          (also writes screenshots)
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = dirname(fileURLToPath(import.meta.url));
const bundle = readFileSync(join(here, '../dist/jewelry-configurator.js'));
// A classic script is decoded with the host page's encoding, so the bundle must be ASCII.
assert.equal(bundle.findIndex((byte) => byte > 127), -1, 'bundle contains non-ASCII bytes');
const API = 'https://api.ringbuilder.test';
const shots = process.env.SCREENSHOTS;

// ── Fixtures ──
const svg = (label, bg) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect width="200" height="200" fill="${bg}"/><circle cx="100" cy="110" r="52" fill="none" stroke="#b9b2a3" stroke-width="9"/><path d="M82 58l18-18 18 18-18 20z" fill="#fff" stroke="#999"/><text x="100" y="190" font-size="12" text-anchor="middle" fill="#777">${label}</text></svg>`)}`;
const img = (name) => `https://cdn.ringbuilder.test/${name}.svg`;
const usd = (amount) => ({ amount: amount.toFixed(2), currency: 'USD' });
const variant = (id, metal, price) => ({ id, metal, metalWeightGrams: 3.2, video360Url: null, imageUrls: [img(`${id}`)], price: usd(price) });
const SETTINGS = [
  { id: 'set-1', sku: 'SOL-1', name: 'Classic Solitaire', description: null, style: 'SOLITAIRE', compatibleShapes: ['ROUND', 'OVAL'], centerCarat: { min: 0.5, max: 3 }, ringSize: { min: 4, max: 9 }, leadTimeDays: 14, video360Url: 'https://v360.ringbuilder.test/sol-1', thumbnailUrl: img('sol'), sideStones: [], variants: [variant('v-wg', 'WHITE_GOLD_14K', 1000), variant('v-pt', 'PLATINUM_950', 2000)], priceFrom: usd(1000) },
  { id: 'set-2', sku: 'HALO-1', name: 'Round Halo', description: null, style: 'HALO', compatibleShapes: ['ROUND'], centerCarat: { min: 0.9, max: 1.2 }, ringSize: { min: null, max: null }, leadTimeDays: null, video360Url: null, thumbnailUrl: img('halo'), sideStones: [], variants: [variant('v-halo', 'PLATINUM_950', 1500)], priceFrom: usd(1500),
    renders: { baseUrl: 'https://renders.ringbuilder.test/sample', combo: 'round-halo', viewerUrl: 'https://renders.ringbuilder.test/sample/viewer.html' } },
  { id: 'set-3', sku: 'XSS', name: '<img src=x onerror="window.__xss=1">Vintage', description: null, style: 'VINTAGE', compatibleShapes: ['ROUND'], centerCarat: { min: 0.5, max: 2 }, ringSize: { min: 4, max: 9 }, leadTimeDays: null, video360Url: 'javascript:window.__xss=1', thumbnailUrl: 'javascript:window.__xss=1', sideStones: [], variants: [variant('v-vin', 'ROSE_GOLD_14K', 1200)], priceFrom: usd(1200) },
];
const DIAMONDS = Array.from({ length: 30 }, (_, i) => ({
  id: `dia-${i + 1}`, inventory: i === 2 ? 'MERCHANT' : 'FEED', origin: i % 2 ? 'LAB_GROWN' : 'NATURAL', shape: i % 3 ? 'ROUND' : 'OVAL',
  carat: 0.7 + i * 0.05, color: 'DEFGHIJ'[i % 7], clarity: ['VVS1', 'VS1', 'VS2', 'SI1'][i % 4], cut: 'EXCELLENT', polish: 'EXCELLENT', symmetry: 'EXCELLENT', fluorescence: 'NONE',
  lab: 'GIA', certificateNumber: `21414${i}`, certificateUrl: `https://www.gia.edu/report-check?reportno=21414${i}`,
  measurements: { lengthMm: 6.4, widthMm: 6.4, depthMm: 3.9, lwRatio: 1 }, depthPercent: 61.8, tablePercent: 57, imageUrl: img(`dia-${i + 1}`), videoUrl: `https://v360.ringbuilder.test/dia-${i + 1}`, deliveryDays: 7, price: usd(1500 + i * 210.5),
}));
// A supplier's video as a file, and a stone whose links are not to be trusted.
DIAMONDS[3].videoUrl = 'https://cdn.ringbuilder.test/dia-4.mp4';
// Nivoda's kinds of video: a loupe360 player (500 px square, sized by its address) and its own MP4 file,
// kept without a file ending.
const LOUPE = 'https://loupe360.com/diamond/abc/video/500/500';
const NIVODA_FILE = 'https://nivoda-inhousemedia.s3.amazonaws.com/inhouse-test';
DIAMONDS[5].videoUrl = LOUPE;
DIAMONDS[7].videoUrl = NIVODA_FILE;
Object.assign(DIAMONDS[4], { imageUrl: null, videoUrl: 'javascript:window.__xss=1', certificateUrl: 'javascript:window.__xss=1' });

// A render collection's manifest (apps/ring-lab), with one rendered variant of the Round Halo.
const RENDER_MANIFEST = {
  version: 1, imageSize: 1000, halfSize: 500,
  views: [{ id: 'threequarter', label: 'Angled' }, { id: 'front', label: 'Front' }, { id: 'side', label: 'Side' }, { id: 'top', label: 'Top' }],
  metals: { white: { label: '18k white gold', swatch: '#eee' }, yellow: { label: '18k yellow gold', swatch: '#eb5' } },
  colours: { white: { label: 'White', swatch: '#fff' } },
  shapes: { round: { label: 'Round' } },
  combos: [{
    id: 'round-halo', head: 1, shank: 1, headLabel: 'Halo', shankLabel: 'Band', designedShape: 'round',
    variants: { 'white.round.white': { metal: 'white', shape: 'round', colour: 'white', dir: 'round-halo/white-round-white', views: ['threequarter', 'front', 'side', 'top'], video: 'spin.mp4', poster: 'spin-poster.webp' } },
  }],
};

// The engine's viewer page on the API (Setting.live): a stand-in photo studio that answers every
// request with a small JPEG and tells the host page what it was asked for.
const JPEG = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAQABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD6hooopDP/2Q==';
const LIVE_DESIGN = { head: 'four-prong', shank: 'classic', shape: 'round', carat: 1 };
const studioPage = (down) => `<!doctype html><script>
  if (${down}) parent.postMessage({ type: 'studio:unavailable' }, '*');
  else {
    addEventListener('message', (e) => {
      const m = e.data;
      if (e.source !== parent || !m || m.type !== 'studio:render') return;
      parent.postMessage({ type: 'test:asked', spec: m.spec, view: m.view }, '*');
      setTimeout(() => parent.postMessage({ type: 'studio:image', id: m.id, url: 'data:image/jpeg;base64,${JPEG}' }, '*'), 20);
    });
    parent.postMessage({ type: 'studio:ready' }, '*');
  }
</script>`;
const ASKED = 'window.__asked = []; addEventListener("message", (e) => { if (e.data && e.data.type === "test:asked") window.__asked.push(e.data); });';

// ── Host store ──
const calls = { cartAdd: [], wcAjax: [], paid: 0 };
const hostPage = (globals) => `<!doctype html><html lang="en"><head><meta charset="windows-1252"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
  /* A theme that would wreck any unprotected widget. */
  * { font-family: "Comic Sans MS", cursive !important; color: red !important; box-sizing: content-box !important; }
  body { margin: 0; padding: 24px; font-size: 30px; line-height: 3; text-transform: uppercase; letter-spacing: 6px; text-align: center; background: #efe9dc; }
  button, select, input { display: none !important; }
  h2 { font-size: 90px !important; margin: 200px !important; }
  div, section, article, li, ol, ul, footer, nav { float: right !important; width: 10px !important; border: 5px solid lime !important; }
  img { width: 5px !important; height: 5px !important; }
</style></head>
<body><h1>Hostile Store</h1>
<script>${globals}</script>
<script src="/jewelry-configurator.js"></script>
<jewelry-configurator ${pageAttrs} locale="en-US"></jewelry-configurator>
</body></html>`;

let pageGlobals = '';
const DIRECT = `api-base="${API}" api-key="pk_test_123"`;
let pageAttrs = DIRECT;
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const body = [];
  req.on('data', (c) => body.push(c));
  req.on('end', () => {
    const text = Buffer.concat(body).toString();
    if (url.pathname === '/jewelry-configurator.js') return res.writeHead(200, { 'content-type': 'text/javascript' }).end(bundle);
    if (url.pathname === '/cart/add.js') {
      calls.cartAdd.push(JSON.parse(text));
      return res.writeHead(200, { 'content-type': 'application/json' }).end('{"items":[]}');
    }
    if (url.searchParams.get('wc-ajax') === 'add_to_cart') {
      calls.wcAjax.push(Object.fromEntries(new URLSearchParams(text)));
      return res.writeHead(200, { 'content-type': 'application/json' }).end('{"fragments":{"div.cart":"<div>1</div>"},"cart_hash":"abc"}');
    }
    if (url.pathname === '/pay') {
      calls.paid++;
      return res.writeHead(200, { 'content-type': 'text/html' }).end('<h1 id="pay">Pay here</h1>');
    }
    if (url.pathname === '/cart') return res.writeHead(200, { 'content-type': 'text/html' }).end('<h1 id="cart">Cart</h1>');
    res.writeHead(200, { 'content-type': 'text/html; charset=windows-1252' }).end(hostPage(pageGlobals));
  });
});
await new Promise((r) => server.listen(0, r));
const origin = `http://localhost:${server.address().port}`;

// ── Mock API ──
const api = { requests: [], platform: 'SHOPIFY', failCartItem: null, soldOut: false, failRenders: false, live: false, studioDown: false, pageSize: 60 };
async function mockApi(page) {
  await page.route(/cdn\.ringbuilder\.test/, (route) => {
    const name = new URL(route.request().url()).pathname.slice(1, -4);
    route.fulfill({ contentType: 'image/svg+xml', body: decodeURIComponent(svg(name, name.startsWith('dia') ? '#eef3f7' : '#f1ece2').split(',')[1]) });
  });
  // Nivoda's video hosts: a loupe360 player 500 px square, and its own video files (empty here).
  await page.route(/loupe360\.com/, (route) => route.fulfill({ contentType: 'text/html', body: '<body style="margin:0"><div style="width:500px;height:500px;background:#eef3f7">500 × 500 player</div></body>' }));
  await page.route(/nivoda-inhousemedia\.s3\.amazonaws\.com/, (route) => route.fulfill({ contentType: 'video/mp4', body: '' }));
  await page.route(/v360\.ringbuilder\.test/, (route) => route.fulfill({ contentType: 'text/html', body: '<body style="margin:0;display:grid;place-items:center;height:100vh;font:20px sans-serif">360° viewer</body>' }));
  await page.route(/renders\.ringbuilder\.test/, (route) => {
    const path = new URL(route.request().url()).pathname;
    const cors = { 'access-control-allow-origin': '*' };
    if (path.endsWith('/manifest.json')) {
      if (api.failRenders) return route.fulfill({ status: 503, headers: cors, body: '' });
      return route.fulfill({ headers: cors, contentType: 'application/json', body: JSON.stringify(RENDER_MANIFEST) });
    }
    if (path.endsWith('.webp')) return route.fulfill({ contentType: 'image/svg+xml', body: decodeURIComponent(svg(path.split('/').pop(), '#ffffff').split(',')[1]) });
    if (path.endsWith('.mp4')) return route.fulfill({ contentType: 'video/mp4', body: '' });
    return route.fulfill({ contentType: 'text/html', body: '<body style="margin:0;display:grid;place-items:center;height:100vh;font:20px sans-serif">Live 3D</body>' });
  });
  // The same API, reached directly or through a store's own proxy path.
  const handler = async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    url.pathname = url.pathname.replace(/^\/apps\/ring-builder/, '');
    const cors = { 'access-control-allow-origin': origin, 'access-control-allow-headers': 'content-type,x-api-key', 'access-control-expose-headers': 'x-cache' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const q = Object.fromEntries(url.searchParams);
    const body = req.postData() ? JSON.parse(req.postData()) : null;
    api.requests.push({ method: req.method(), path: url.pathname, q, body, key: req.headers()['x-api-key'] });
    const json = (status, data) => route.fulfill({ status, headers: cors, contentType: 'application/json', body: JSON.stringify(data) });

    if (url.pathname === '/builder/viewer.html') {
      if (url.search.startsWith('?studio')) return route.fulfill({ contentType: 'text/html', body: studioPage(api.studioDown) });
      return route.fulfill({ contentType: 'text/html', body: '<body style="margin:0;display:grid;place-items:center;height:100vh;font:20px sans-serif">Live 3D</body>' });
    }
    if (url.pathname === '/api/v1/settings') {
      const data = SETTINGS.filter((s) => (!q.style || s.style === q.style) && (!q.metal || s.variants.some((v) => v.metal === q.metal)))
        .map((s) => (q.metal ? { ...s, variants: s.variants.filter((v) => v.metal === q.metal) } : s))
        .map((s) => (api.live && s.id === 'set-1' ? { ...s, live: { viewerUrl: `${API}/builder/viewer.html`, design: LIVE_DESIGN } } : s));
      const page = +q.page || 1, limit = Math.min(+q.limit || 24, api.pageSize);
      return json(200, { data: data.slice((page - 1) * limit, page * limit), page, limit, total: data.length, hasMore: page * limit < data.length });
    }
    if (url.pathname === '/api/v1/diamonds') {
      const shapes = q.shape?.split(',') ?? [];
      const colors = q.color?.split(',');
      let data = DIAMONDS.filter((d) => shapes.includes(d.shape) && d.carat >= +q.caratMin - 1e-9 && d.carat <= +q.caratMax + 1e-9 && (!q.origin || d.origin === q.origin) && (!colors || colors.includes(d.color)) && (!q.priceMax || +d.price.amount <= +q.priceMax) && (!q.priceMin || +d.price.amount >= +q.priceMin));
      if (q.sort === 'price_desc') data = [...data].reverse();
      const page = +q.page || 1, limit = +q.limit || 24;
      return json(200, { data: data.slice((page - 1) * limit, page * limit), page, limit, total: data.length, totalCapped: false, hasMore: page * limit < data.length });
    }
    if (url.pathname === '/api/v1/bundle') {
      if (api.soldOut) return json(409, { error: { code: 'diamond_unavailable', message: 'This diamond is no longer available.' } });
      const v = SETTINGS.flatMap((s) => s.variants).find((x) => x.id === body.settingVariantId);
      const d = DIAMONDS.find((x) => x.id === body.diamondId);
      return json(200, { bundleId: 'b-1', expiresAt: 1, token: 'tok.sig', lineItem: { title: 'Classic Solitaire in 14K White Gold with 0.75ct Round Diamond', sku: 'SOL-1', price: usd(+v.price.amount + +d.price.amount), imageUrl: null, properties: {} } });
    }
    if (url.pathname === '/api/v1/cart-item') {
      if (api.failCartItem) return json(api.failCartItem.status, { error: api.failCartItem });
      return json(200, { bundleId: 'b-1', platform: api.platform, purchasableId: '9001', quantity: 1, properties: { Metal: '14K White Gold', _bundle_id: 'b-1' } });
    }
    if (url.pathname === '/api/v1/checkout') return json(200, { bundleId: 'b-1', checkoutUrl: `${origin}/pay` });
    return json(404, { error: { code: 'not_found', message: 'nope' } });
  };
  await page.route(`${API}/**`, handler);
  await page.route('**/apps/ring-builder/api/**', handler);
}

// ── Helpers ──
const browser = await chromium.launch();
let passed = 0;
async function scenario(name, { globals = '', attrs = DIRECT, viewport = { width: 1200, height: 900 }, live = false, studioDown = false, pageSize = 60 }, run) {
  pageGlobals = globals;
  pageAttrs = attrs;
  api.requests = []; api.platform = 'SHOPIFY'; api.failCartItem = null; api.soldOut = false; api.failRenders = false;
  api.live = live; api.studioDown = studioDown; api.pageSize = pageSize;
  const context = await browser.newContext({ viewport, deviceScaleFactor: shots ? 2 : 1 });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await mockApi(page);
  await page.goto(origin);
  try {
    await run(page);
    assert.deepEqual(errors, [], 'no uncaught page errors');
    console.log(`  ✓ ${name}`);
    passed++;
  } catch (err) {
    if (shots) await page.screenshot({ path: join(shots, `FAILED-${name.replace(/\W+/g, '-')}.png`), fullPage: true });
    console.error(`  ✗ ${name}\n`, err);
    process.exitCode = 1;
  } finally {
    await context.close();
  }
}
const w = (page) => page.locator('jewelry-configurator');
const shot = async (page, name) => shots && (await page.screenshot({ path: join(shots, `${name}.png`) }));
const setRange = (locator, value) => locator.evaluate((el, v) => { el.value = String(v); el.dispatchEvent(new Event('input', { bubbles: true })); }, value);
const lastDiamondQuery = () => api.requests.filter((r) => r.path === '/api/v1/diamonds').at(-1).q;
/** Opens a diamond's own page from the list and chooses it there: the review opens. */
async function chooseDiamond(page, row) {
  await (typeof row === 'object' && !(row instanceof RegExp) ? row : w(page).getByRole('button', { name: row })).click();
  await w(page).locator('.product-info').getByRole('button', { name: 'Choose this diamond' }).click();
  await w(page).getByRole('heading', { name: 'Review your ring' }).waitFor();
}
async function buildRing(page) {
  await w(page).getByRole('button', { name: /Classic Solitaire/ }).click();
  await w(page).getByRole('button', { name: 'Choose a diamond', exact: true }).click();
  await chooseDiamond(page, /^View 0\.75 ct Round/);
}

console.log('jewelry-configurator e2e');

await scenario('survives hostile host CSS and never runs catalogue data as markup', {}, async (page) => {
  await w(page).getByRole('heading', { name: 'Choose your setting' }).waitFor();
  await w(page).getByRole('button', { name: /Classic Solitaire/ }).waitFor();
  const styles = await page.evaluate(() => {
    const root = document.querySelector('jewelry-configurator').shadowRoot;
    const cs = (sel) => getComputedStyle(root.querySelector(sel));
    return {
      h2Size: cs('h2').fontSize, h2Margin: cs('h2').marginTop, font: cs('h2').fontFamily, color: cs('h2').color,
      transform: cs('h2').textTransform, spacing: cs('.card-name').letterSpacing, align: cs('h2').textAlign, lineHeight: cs('.card-name').lineHeight,
      buttonDisplay: cs('.card-main').display, selectDisplay: cs('select').display, gridFloat: cs('.grid').float, sizing: cs('.card').boxSizing,
      cardWidth: root.querySelector('.card').getBoundingClientRect().width, imgWidth: root.querySelector('.thumb img').getBoundingClientRect().width,
      border: cs('.grid').borderTopWidth,
    };
  });
  assert.equal(styles.h2Size, '32px'); // 2rem of the widget's own 16px, not the store's 30px
  assert.equal(styles.h2Margin, '0px');
  assert.doesNotMatch(styles.font, /Comic/);
  assert.equal(styles.color, 'rgb(28, 27, 26)');
  assert.equal(styles.transform, 'none');
  assert.equal(styles.spacing, 'normal');
  assert.notEqual(styles.align, 'center');
  assert.equal(styles.lineHeight, '24.84px'); // 1.35rem × 1.15, not the store's line-height: 3
  assert.notEqual(styles.buttonDisplay, 'none');
  assert.notEqual(styles.selectDisplay, 'none');
  assert.equal(styles.gridFloat, 'none');
  assert.equal(styles.sizing, 'border-box');
  assert.equal(styles.border, '0px');
  assert.ok(styles.cardWidth > 150, `card width ${styles.cardWidth}`);
  assert.ok(styles.imgWidth > 100, `image width ${styles.imgWidth}`);
  // a long unbroken name must not stretch its card
  const widths = await page.evaluate(() => [...document.querySelector('jewelry-configurator').shadowRoot.querySelectorAll('.card')].map((c) => Math.round(c.getBoundingClientRect().width)));
  assert.equal(new Set(widths).size, 1, `card widths ${widths}`);
  // and the widget's styles do not leak out
  assert.match(await page.evaluate(() => getComputedStyle(document.querySelector('h1')).fontFamily), /Comic/);

  // hostile catalogue data is shown as text, and non-https URLs are dropped
  await w(page).getByText('<img src=x onerror="window.__xss=1">Vintage').waitFor();
  assert.equal(await page.evaluate(() => window.__xss), undefined);
  assert.equal(await page.evaluate(() => [...document.querySelector('jewelry-configurator').shadowRoot.querySelectorAll('[src],[href]')].filter((e) => /^javascript:/i.test(e.getAttribute('src') ?? e.getAttribute('href'))).length), 0);
  assert.equal(api.requests[0].key, 'pk_test_123');
  await shot(page, '1-settings-desktop');
});

await scenario('step 1 filters settings by metal and style', {}, async (page) => {
  await w(page).getByRole('button', { name: /Classic Solitaire/ }).waitFor();
  await w(page).getByLabel('Metal').selectOption('PLATINUM_950');
  await w(page).getByRole('button', { name: /Round Halo/ }).waitFor();
  assert.equal(await w(page).locator('.card').count(), 2);
  assert.equal(api.requests.at(-1).q.metal, 'PLATINUM_950');
  await w(page).getByRole('button', { name: 'Halo', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('jewelry-configurator').shadowRoot.querySelectorAll('.card').length === 1);
  assert.deepEqual({ metal: api.requests.at(-1).q.metal, style: api.requests.at(-1).q.style }, { metal: 'PLATINUM_950', style: 'HALO' });
  // nothing chosen yet: cannot continue
  assert.ok(await w(page).getByRole('button', { name: 'Choose a diamond', exact: true }).isDisabled());
  await w(page).getByRole('button', { name: 'Vintage', exact: true }).click();
  await w(page).getByText('No settings match these filters.').waitFor();
});

await scenario('step 2 searches diamonds with shape, carat, colour and price sliders', {}, async (page) => {
  await w(page).getByRole('button', { name: /Classic Solitaire/ }).click();
  await w(page).getByRole('button', { name: 'Platinum 950' }).click(); // metal swatch
  await w(page).getByText('Platinum 950 · $2,000').waitFor();
  await w(page).getByRole('button', { name: 'Choose a diamond', exact: true }).click();
  await w(page).getByText('30 diamonds').waitFor();
  // first search is limited to what the setting can hold
  assert.deepEqual(
    { shape: lastDiamondQuery().shape, caratMin: lastDiamondQuery().caratMin, caratMax: lastDiamondQuery().caratMax, limit: lastDiamondQuery().limit },
    { shape: 'ROUND,OVAL', caratMin: '0.5', caratMax: '3', limit: '24' },
  );
  assert.equal(await w(page).locator('.stone').count(), 24);
  await shot(page, '2-diamonds-desktop');

  await w(page).getByRole('button', { name: 'Show more diamonds' }).click();
  await page.waitForFunction(() => document.querySelector('jewelry-configurator').shadowRoot.querySelectorAll('.stone').length === 30);
  assert.equal(lastDiamondQuery().page, '2');

  await w(page).getByRole('button', { name: 'Oval', exact: true }).click();
  await w(page).getByText('10 diamonds').waitFor();
  assert.equal(lastDiamondQuery().shape, 'OVAL');

  await setRange(w(page).getByLabel('Maximum carat'), 12); // the carat slider's stops: 0.5, 0.6, 0.7, 0.75 … 1.5 is the 13th
  await setRange(w(page).getByLabel('Minimum colour'), 1);
  await setRange(w(page).getByLabel('Maximum colour'), 3);
  await setRange(w(page).getByLabel('Maximum price'), 10); // $5,000
  await w(page).getByText('E – G').waitFor();
  await w(page).getByText('$0 – $5,000').waitFor();
  await page.waitForFunction(() => /^\d diamonds?$/.test(document.querySelector('jewelry-configurator').shadowRoot.querySelector('.results-head span').textContent.trim()));
  const q = lastDiamondQuery();
  assert.deepEqual({ caratMax: q.caratMax, color: q.color, priceMax: q.priceMax, priceMin: q.priceMin, page: q.page }, { caratMax: '1.5', color: 'E,F,G', priceMax: '5000', priceMin: undefined, page: '1' });

  // thumbs cannot cross
  await setRange(w(page).getByLabel('Minimum carat'), 20); // 2.5 ct
  await w(page).getByText('1.50 ct – 1.50 ct').waitFor();

  await w(page).getByLabel('Sort by').selectOption('price_desc');
  await page.waitForFunction(() => true);
  await w(page).getByRole('button', { name: 'Lab-Grown' }).click();
  await page.waitForTimeout(400);
  assert.deepEqual({ sort: lastDiamondQuery().sort, origin: lastDiamondQuery().origin }, { sort: 'price_desc', origin: 'LAB_GROWN' });
});

await scenario("a diamond's own page shows its video, photo and grading report before the review", {}, async (page) => {
  await w(page).getByRole('button', { name: /Classic Solitaire/ }).click();
  await w(page).getByRole('button', { name: 'Choose a diamond', exact: true }).click();
  await w(page).getByRole('button', { name: /^View 0\.75 ct Round/ }).click();
  await w(page).getByRole('heading', { name: '0.75 ct Round' }).waitFor();
  // The supplier's 360° video first: another site's page, in a sandboxed frame, or in a tab of its own.
  const frame = w(page).locator('.hero iframe');
  assert.equal(await frame.getAttribute('src'), 'https://v360.ringbuilder.test/dia-2');
  assert.match(await frame.getAttribute('sandbox'), /allow-scripts/);
  assert.equal(await w(page).getByRole('link', { name: /Open it in a new tab/ }).getAttribute('href'), 'https://v360.ringbuilder.test/dia-2');
  await w(page).getByText('With the Classic Solitaire in 14K White Gold: $2,710.50').waitFor();
  await shot(page, '2-diamond-page-video');
  // Its photo.
  await w(page).getByRole('button', { name: 'Photo', exact: true }).click();
  await w(page).locator('.hero img[src="https://cdn.ringbuilder.test/dia-2.svg"]').waitFor();
  // Its grading report, and the lab's own report a click away.
  await w(page).getByRole('button', { name: 'Certificate', exact: true }).click();
  const report = w(page).locator('.report');
  await report.getByText('GIA grading report').waitFor();
  await report.getByText('Report no. 214141').waitFor();
  await report.getByText('61.8%').waitFor();
  assert.equal(await report.getByRole('link', { name: /See the full GIA report/ }).getAttribute('href'), 'https://www.gia.edu/report-check?reportno=214141');
  await shot(page, '2-diamond-page-report');
  // Back to the list, at that diamond: nothing is chosen yet.
  await w(page).getByRole('button', { name: '← All diamonds' }).click();
  await w(page).getByRole('heading', { name: 'Choose your diamond' }).waitFor();
  assert.ok(await w(page).getByRole('button', { name: 'Review ring', exact: true }).isDisabled());
  await page.waitForFunction(() => /^View 0\.75 ct Round/.test(document.querySelector('jewelry-configurator').shadowRoot.activeElement?.getAttribute('aria-label') ?? ''));
  // Links that are not https never reach the page: no video, no report link.
  await w(page).getByRole('button', { name: /^View 0\.90 ct Round/ }).click();
  await w(page).locator('.report').waitFor();
  assert.equal(await w(page).locator('.hero iframe, .hero video').count(), 0);
  assert.equal(await w(page).getByRole('button', { name: 'Video', exact: true }).count(), 0);
  assert.equal(await w(page).locator('a[href^="javascript"]').count(), 0);
  await w(page).getByText('Ask us for a copy of the full report.').waitFor();
  assert.equal(await page.evaluate(() => window.__xss), undefined);
  // A video file plays in the page; the bar's button chooses the diamond too.
  await w(page).getByRole('button', { name: 'Back', exact: true }).click();
  await w(page).getByRole('button', { name: /^View 0\.85 ct Oval/ }).click();
  assert.equal(await w(page).locator('.hero video').getAttribute('src'), 'https://cdn.ringbuilder.test/dia-4.mp4');
  await w(page).locator('.bar').getByRole('button', { name: 'Choose this diamond' }).click();
  await w(page).getByRole('heading', { name: 'Review your ring' }).waitFor();
  await w(page).locator('.summary').getByText('0.85 ct Oval').waitFor();
  // Back in the list, the chosen diamond shows as chosen.
  await w(page).locator('.summary').getByRole('button', { name: 'Change' }).nth(1).click();
  await w(page).getByRole('button', { name: /^View 0\.85 ct Oval.*, selected$/ }).waitFor();
});

await scenario('Shopify: adds the priced variant through /cart/add.js', { globals: 'window.Shopify = { shop: "x.myshopify.com", routes: { root: "/" } };' }, async (page) => {
  await buildRing(page);
  await w(page).getByText('$2,710.50').first().waitFor(); // setting 1000 + diamond 1710.50
  await w(page).getByLabel('Ring size').selectOption('7.5');
  await w(page).getByLabel(/Engraving/).fill('Forever');
  // The setting's photo and its 360° viewer (another site's page) are a gallery of two.
  await w(page).getByRole('button', { name: '360° view' }).click();
  await w(page).locator('.hero iframe').waitFor();
  await w(page).getByRole('button', { name: 'Photo 1' }).click();
  await w(page).locator('.hero img[src="https://cdn.ringbuilder.test/v-wg.svg"]').waitFor();
  await shot(page, '3-review-desktop');
  await w(page).getByRole('button', { name: 'Add to Cart' }).click();
  await w(page).getByRole('heading', { name: 'Added to your cart' }).waitFor();

  const bundleReq = api.requests.find((r) => r.path === '/api/v1/bundle').body;
  assert.deepEqual(bundleReq, { settingVariantId: 'v-wg', diamondId: 'dia-2', inventory: 'FEED', ringSize: 7.5, engraving: 'Forever' });
  assert.deepEqual(api.requests.find((r) => r.path === '/api/v1/cart-item').body, { token: 'tok.sig' });
  assert.deepEqual(calls.cartAdd.at(-1), { items: [{ id: 9001, quantity: 1, properties: { Metal: '14K White Gold', _bundle_id: 'b-1' } }] });
  assert.equal(api.requests.some((r) => r.path === '/api/v1/checkout'), false);
  assert.equal(await w(page).getByRole('link', { name: 'View cart' }).getAttribute('href'), '/cart');
  await shot(page, '4-added-desktop');
  await w(page).getByRole('button', { name: 'Build another ring' }).click();
  await w(page).getByRole('heading', { name: 'Choose your setting' }).waitFor();
});

await scenario('WooCommerce: adds the product through wc-ajax and refreshes cart fragments', {
  globals: 'window.wc_add_to_cart_params = { wc_ajax_url: "/?wc-ajax=%%endpoint%%", cart_url: "/cart" }; window.__triggered = []; window.jQuery = () => ({ trigger: (e, a) => window.__triggered.push([e, a]) });',
}, async (page) => {
  api.platform = 'WOOCOMMERCE';
  await page.evaluate(() => document.addEventListener('jc-added-to-cart', (e) => (window.__event = e.detail)));
  await buildRing(page);
  await w(page).getByRole('button', { name: 'Add to Cart' }).click();
  await w(page).getByRole('heading', { name: 'Added to your cart' }).waitFor();
  assert.deepEqual(calls.wcAjax.at(-1), { product_id: '9001', quantity: '1' });
  const triggered = await page.evaluate(() => window.__triggered);
  assert.equal(triggered[0][0], 'added_to_cart');
  assert.deepEqual(triggered[0][1][0], { 'div.cart': '<div>1</div>' });
  const event = await page.evaluate(() => window.__event);
  assert.deepEqual({ platform: event.platform, cartUrl: event.cartUrl, bundleId: event.bundleId }, { platform: 'WOOCOMMERCE', cartUrl: '/cart', bundleId: 'b-1' });
});

await scenario('Shopify App Proxy mode: same-origin API path, no key', {
  globals: 'window.Shopify = { shop: "x.myshopify.com", routes: { root: "/" } };',
  attrs: 'api-base="/apps/ring-builder" platform="shopify"',
}, async (page) => {
  await buildRing(page);
  await w(page).getByRole('button', { name: 'Add to Cart' }).click();
  await w(page).getByRole('heading', { name: 'Added to your cart' }).waitFor();
  assert.ok(api.requests.length >= 4);
  assert.deepEqual([...new Set(api.requests.map((r) => r.key))], [undefined], 'no API key is sent through the proxy');
  assert.equal(calls.cartAdd.at(-1).items[0].id, 9001);
});

await scenario('explains itself when it is not configured', { attrs: 'api-base="https://api.ringbuilder.test"' }, async (page) => {
  await w(page).getByRole('alert').getByText(/not configured/).waitFor();
  assert.equal(api.requests.length, 0);
});

await scenario('other sites, and a failing native cart, fall back to hosted checkout', {}, async (page) => {
  await buildRing(page);
  await w(page).getByRole('button', { name: 'Add to Cart' }).click();
  await page.locator('#pay').waitFor();
  assert.equal(api.requests.some((r) => r.path === '/api/v1/cart-item'), false, 'no native attempt on an unknown platform');

  // Shopify storefront, but the store's product API refuses
  await page.goto(origin);
  await page.evaluate(() => (window.Shopify = { shop: 'x', routes: { root: '/' } }));
  api.failCartItem = { status: 502, code: 'platform_error', message: 'nope' };
  const before = calls.cartAdd.length;
  await buildRing(page);
  await w(page).getByRole('button', { name: 'Add to Cart' }).click();
  await page.locator('#pay').waitFor();
  assert.equal(calls.cartAdd.length, before);
});

await scenario('a diamond that sold meanwhile is reported and removed', {}, async (page) => {
  await buildRing(page);
  api.soldOut = true;
  await w(page).getByRole('button', { name: 'Add to Cart' }).click();
  await w(page).getByRole('alert').getByText('This diamond is no longer available.').waitFor();
  assert.ok(await w(page).getByRole('button', { name: 'Add to Cart' }).isDisabled());
  await w(page).getByRole('button', { name: 'Choose another diamond' }).click();
  await w(page).getByRole('heading', { name: 'Choose your diamond' }).waitFor();
  assert.equal(await w(page).getByRole('button', { name: /^View 0\.75 ct Round/ }).count(), 0);
  assert.ok(await w(page).getByRole('button', { name: 'Review ring', exact: true }).isDisabled());
});

await scenario('review shows rendered photos from four angles, a 360° video and live 3D', {}, async (page) => {
  await w(page).getByRole('button', { name: /Round Halo/ }).click();
  await w(page).getByRole('button', { name: 'Choose a diamond', exact: true }).click();
  await chooseDiamond(page, /^View 0\.95 ct Round/); // the halo takes 0.9–1.2 ct
  const hero = w(page).locator('.hero.rendered');
  // Platinum is shown with the white-metal renders; the angled view comes first.
  const base = 'https://renders.ringbuilder.test/sample/media/round-halo/white-round-white';
  await hero.locator(`img[src="${base}/threequarter.webp"]`).waitFor();
  assert.match(await hero.locator('img').getAttribute('srcset'), /threequarter-half\.webp 500w/);
  assert.equal(await w(page).locator('.render-thumb').count(), 6); // four views, 360°, 3D
  await w(page).getByRole('button', { name: 'Front view' }).click();
  await hero.locator(`img[src="${base}/front.webp"]`).waitFor();
  await w(page).getByRole('button', { name: '360° video' }).click();
  assert.equal(await hero.locator('video').getAttribute('src'), `${base}/spin.mp4`);
  assert.equal(await hero.locator('video').getAttribute('poster'), `${base}/spin-poster.webp`);
  await w(page).getByRole('button', { name: 'Live 3D' }).click();
  const src = await hero.locator('iframe').getAttribute('src');
  assert.match(src, /^https:\/\/renders\.ringbuilder\.test\/sample\/viewer\.html\?embed&/);
  assert.match(src, /combo=round-halo&metal=white&shape=round&colour=white$/);
  await w(page).getByText('Rendered from the design files.').waitFor();
  await shot(page, '3-review-rendered');
});

{
  // The setting's own photos and 360° are the renderer's files; its manifest fails to load.
  const halo = SETTINGS[1].variants[0];
  const saved = { imageUrls: halo.imageUrls, video360Url: halo.video360Url };
  const base = 'https://renders.ringbuilder.test/sample/media/round-halo/white-round-white';
  Object.assign(halo, { imageUrls: ['threequarter', 'front', 'side', 'top'].map((v) => `${base}/${v}-half.webp`), video360Url: `${base}/spin.mp4` });
  await scenario('on a phone, review still offers every view, the 360° and 3D when the render list will not load', { viewport: { width: 390, height: 844 } }, async (page) => {
    api.failRenders = true;
    await w(page).getByRole('button', { name: /Round Halo/ }).click();
    await w(page).getByRole('button', { name: 'Choose a diamond', exact: true }).click();
    await chooseDiamond(page, /^View 0\.95 ct Round/);
    const hero = w(page).locator('.hero.rendered');
    await hero.locator(`img[src="${base}/threequarter.webp"]`).waitFor();
    assert.equal(await w(page).locator('.render-thumb').count(), 6); // four views, 360°, 3D
    for (const thumb of await w(page).locator('.render-thumb').all()) {
      const box = await thumb.boundingBox();
      assert.ok(box.width >= 40 && box.height >= 40 && box.y + box.height <= 844, 'each view can be seen and tapped on the first screen');
    }
    await w(page).getByRole('button', { name: 'Side view' }).click();
    await hero.locator(`img[src="${base}/side.webp"]`).waitFor();
    await w(page).getByRole('button', { name: '360° video' }).click();
    assert.equal(await hero.locator('video').getAttribute('src'), `${base}/spin.mp4`);
    await w(page).getByRole('button', { name: 'Live 3D' }).click();
    assert.match(await hero.locator('iframe').getAttribute('src'), /viewer\.html\?embed&combo=round-halo&metal=platinum$/);
    await w(page).getByText('Your ring is made to order.').waitFor();
    await shot(page, '3-review-phone-fallback');
    // Once the list loads (the next time the review opens), the photos match the chosen diamond.
    api.failRenders = false;
    await w(page).getByRole('button', { name: 'Back' }).click();
    await w(page).getByRole('button', { name: 'Review ring', exact: true }).click();
    await w(page).getByText('Rendered from the design files.').waitFor();
  });
  Object.assign(halo, saved);
}

await scenario('settings drawn live: stone shape on the cards, a setting page with shapes and metals, 360° and 3D, the shape carried to the diamonds and the review', { globals: ASKED, live: true }, async (page) => {
  const asked = () => page.evaluate(() => window.__asked);
  // The card is drawn by the engine, lying on its side, in white metal with a round stone.
  await w(page).locator('.card img.live').waitFor();
  assert.equal(await w(page).locator('.card img.live').count(), 1);
  assert.match(await w(page).locator('.card img.live').getAttribute('src'), /^data:image\/jpeg;base64,/);
  assert.deepEqual((await asked())[0], { type: 'test:asked', spec: { design: LIVE_DESIGN, metal: 'white', shape: 'round', carat: null }, view: 'face' });

  // Choosing a shape shows only the settings that hold it, drawn with it.
  await w(page).locator('.shape-bar').getByRole('button', { name: 'Oval' }).click();
  await page.waitForFunction(() => document.querySelector('jewelry-configurator').shadowRoot.querySelectorAll('.card').length === 1);
  await page.waitForFunction(() => window.__asked.some((a) => a.spec.shape === 'oval'));

  // The setting's page: photos, shapes, metals in their usual order, price.
  await w(page).getByRole('button', { name: /Classic Solitaire/ }).click();
  await w(page).getByRole('heading', { name: 'Classic Solitaire' }).waitFor();
  assert.equal(await w(page).locator('.pick-label').first().textContent(), 'Shape: Oval');
  assert.deepEqual((await w(page).locator('.metal-opt').allTextContents()).map((t) => t.trim()), ['14KW', 'PLT']);
  await w(page).locator('.hero img.live').waitFor();
  await shot(page, '7-setting-page-desktop');
  await w(page).getByRole('button', { name: /^Platinum 950/ }).click();
  await w(page).getByText('$2,000', { exact: true }).waitFor();
  await page.waitForFunction(() => ['face', 'threequarter', 'front', 'side'].every((v) => window.__asked.some((a) => a.view === v && a.spec.metal === 'platinum' && a.spec.shape === 'oval')));
  await w(page).getByRole('button', { name: 'Side view' }).click();
  await w(page).locator('.hero img.live[alt$="side view"]').waitFor();
  await w(page).getByRole('button', { name: '360° view' }).click();
  const spin = new URL(await w(page).locator('.hero iframe.spin').getAttribute('src'));
  assert.equal(`${spin.origin}${spin.pathname}`, `${API}/builder/viewer.html`);
  assert.deepEqual(
    { pose: spin.searchParams.get('pose'), shape: spin.searchParams.get('shape'), metal: spin.searchParams.get('metal'), design: JSON.parse(spin.searchParams.get('design')) },
    { pose: 'flat', shape: 'oval', metal: 'platinum', design: LIVE_DESIGN },
  );
  await w(page).getByRole('button', { name: 'Live 3D' }).click();
  assert.equal(new URL(await w(page).locator('.hero iframe').getAttribute('src')).searchParams.get('pose'), null);

  // The diamond search starts with ovals; the review is drawn with the chosen stone.
  await w(page).getByRole('button', { name: 'Choose an oval diamond' }).click();
  await w(page).locator('.stone').first().waitFor();
  assert.equal(lastDiamondQuery().shape, 'OVAL');
  // The diamond's own page draws the ring with it before it is chosen.
  await w(page).getByRole('button', { name: /^View 0\.85 ct Oval/ }).click();
  await w(page).getByRole('button', { name: 'On your ring' }).click();
  await w(page).getByText('Your Classic Solitaire in Platinum 950, drawn with this 0.85 ct diamond.').waitFor();
  await w(page).locator('.hero img.live').waitFor();
  await shot(page, '8-diamond-on-ring');
  await w(page).locator('.product-info').getByRole('button', { name: 'Choose this diamond' }).click();
  await w(page).getByRole('heading', { name: 'Review your ring' }).waitFor();
  await w(page).getByText('Drawn with your 0.85 ct oval diamond. Your ring is made to order.').waitFor();
  await page.waitForFunction(() => window.__asked.some((a) => a.spec.carat === 0.85 && a.spec.shape === 'oval' && a.spec.metal === 'platinum' && a.view === 'face'));
  await w(page).locator('.hero img.live').waitFor();
  await shot(page, '8-review-live-desktop');
});

{
  // A two-tone variant: the band in yellow gold, the head in white gold.
  const solitaire = SETTINGS[0];
  const saved = solitaire.variants;
  solitaire.variants = [{ ...variant('v-yw', 'YELLOW_GOLD_14K', 950), headMetal: 'WHITE_GOLD_14K' }, ...saved];
  await scenario('two-tone metals and the centre stone size on a setting drawn live', { globals: ASKED, live: true }, async (page) => {
    const asked = () => page.evaluate(() => window.__asked);
    // The card shows the ring all in one metal, though a two-tone one is cheaper.
    await w(page).locator('.card img.live').waitFor();
    assert.deepEqual((await asked())[0].spec, { design: LIVE_DESIGN, metal: 'white', shape: 'round', carat: null });

    await w(page).getByRole('button', { name: /Classic Solitaire/ }).click();
    await w(page).getByRole('heading', { name: 'Classic Solitaire' }).waitFor();
    assert.deepEqual((await w(page).locator('.metal-grid.one .metal-opt').allTextContents()).map((t) => t.trim()), ['14KW', 'PLT']);
    // The two-tone tile: head letter above the split, band letter below.
    const tile = w(page).getByRole('button', { name: '14K Yellow Gold band, 14K White Gold head, $950' });
    assert.deepEqual([await tile.locator('.h').textContent(), await tile.locator('.b').textContent()], ['W', 'Y']);
    assert.match(await tile.getAttribute('style'), /linear-gradient\(135deg,.*#fff 49\.1% 50\.9%/);
    await tile.click();
    await w(page).locator('.pick-label', { hasText: 'Metal: 14K Yellow Gold band, 14K White Gold head' }).waitFor();
    await w(page).getByText('$950', { exact: true }).waitFor();
    await page.waitForFunction(() => window.__asked.some((a) => a.spec.metal === 'yellow' && a.spec.headMetal === 'white' && a.spec.carat === 1));

    // Centre stone size: drawn with it, said in the caption, the 3D shows it.
    assert.equal(await w(page).locator('.pick-label', { hasText: 'Centre stone size: 1 ct' }).count(), 1);
    await w(page).getByRole('button', { name: '2 ct', exact: true }).click();
    await w(page).getByText('Shown with a 2 ct round diamond. Your ring is made to order.').waitFor();
    await page.waitForFunction(() => window.__asked.some((a) => a.spec.carat === 2 && a.spec.headMetal === 'white' && a.view === 'face'));
    await w(page).getByRole('button', { name: 'Live 3D' }).click();
    const live3d = new URL(await w(page).locator('.hero iframe').getAttribute('src'));
    assert.deepEqual({ metal: live3d.searchParams.get('metal'), headMetal: live3d.searchParams.get('headMetal'), carat: live3d.searchParams.get('carat') }, { metal: 'yellow', headMetal: 'white', carat: '2' });
    await shot(page, '9-two-tone-size');

    // The diamond search starts round the chosen size; the ring is added in the two-tone metal.
    await w(page).getByRole('button', { name: 'Choose a round diamond' }).click();
    await w(page).locator('.stone').first().waitFor();
    assert.deepEqual({ caratMin: lastDiamondQuery().caratMin, caratMax: lastDiamondQuery().caratMax }, { caratMin: '1.7', caratMax: '2.5' }); // on the slider's stops
    await w(page).locator('.lede', { hasText: 'For your Classic Solitaire in 14K Yellow Gold band, 14K White Gold head.' }).waitFor();
    await chooseDiamond(page, w(page).locator('.stone-main').first());
    await page.waitForFunction(() => window.__asked.some((a) => a.spec.headMetal === 'white' && a.spec.metal === 'yellow' && a.spec.carat > 1.6 && a.view === 'face'));
  });
  solitaire.variants = saved;
}

await scenario('a long list of settings shows more on request', { pageSize: 2 }, async (page) => {
  await w(page).locator('.card').nth(1).waitFor();
  assert.equal(await w(page).locator('.card').count(), 2);
  await w(page).getByText('Showing 2 of 3 settings').waitFor();
  await w(page).getByRole('button', { name: 'Show more settings' }).click();
  await w(page).locator('.card').nth(2).waitFor();
  assert.equal(await w(page).getByRole('button', { name: 'Show more settings' }).count(), 0);
  assert.equal(api.requests.filter((r) => r.path === '/api/v1/settings').at(-1).q.page, '2');
});

await scenario('settings drawn live fall back to their photos when the browser cannot draw 3D', { live: true, studioDown: true }, async (page) => {
  await w(page).getByRole('button', { name: /Classic Solitaire/ }).waitFor();
  await page.waitForFunction(() => document.querySelector('jewelry-configurator').shadowRoot.querySelector('.card img[src="https://cdn.ringbuilder.test/v-wg.svg"]'));
  assert.equal(await w(page).locator('img.live').count(), 0);
  await w(page).getByRole('button', { name: /Classic Solitaire/ }).click();
  await w(page).getByRole('heading', { name: 'Classic Solitaire' }).waitFor();
  assert.equal(await w(page).locator('.render-thumbs').count(), 0);
  await w(page).locator('.hero img[src="https://cdn.ringbuilder.test/v-wg.svg"]').waitFor();
});

await scenario("on a phone, a diamond's video fits the frame and starts by itself", { viewport: { width: 390, height: 844 } }, async (page) => {
  let release;
  const held = new Promise((r) => (release = r));
  // Nivoda's file answers only once the page has been checked (see mockApi for the hosts).
  await page.route(/nivoda-inhousemedia\.s3\.amazonaws\.com/, async (route) => (await held, route.fulfill({ contentType: 'video/mp4', body: '' })));
  await w(page).getByRole('button', { name: /Classic Solitaire/ }).click();
  await w(page).getByRole('button', { name: 'Choose a diamond', exact: true }).click();
  // The loupe360 player is asked to start by itself, drawn 500 px square and scaled down to the frame.
  await w(page).getByRole('button', { name: /^View 0\.95 ct Round/ }).click();
  const frame = w(page).locator('.hero iframe');
  assert.equal(await frame.getAttribute('src'), `${LOUPE}/autoplay`);
  const [hero, player] = [await w(page).locator('.hero').boundingBox(), await frame.boundingBox()];
  assert.ok(Math.abs(player.width - hero.width) <= 1 && Math.abs(player.height - hero.height) <= 1, `player ${player.width}×${player.height} in a ${hero.width}×${hero.height} frame`);
  assert.equal(await w(page).getByRole('link', { name: /Open it in a new tab/ }).getAttribute('href'), LOUPE);
  await shot(page, '2-diamond-video-phone');
  // Nivoda's own file plays in the page, muted, so that phones start it by themselves.
  await w(page).getByRole('button', { name: '← All diamonds' }).click();
  await w(page).getByRole('button', { name: /^View 1\.05 ct Round/ }).click();
  const video = w(page).locator('.hero video');
  assert.equal(await video.getAttribute('src'), NIVODA_FILE);
  assert.deepEqual(await video.evaluate((v) => [v.autoplay, v.muted, v.playsInline, v.loop]), [true, true, true, true]);
  // A link taken for a file by its address alone that will not play is shown as a player instead.
  release();
  assert.equal(await frame.getAttribute('src'), NIVODA_FILE);
  assert.equal(await video.count(), 0);
});

await scenario('phone-width layout has no horizontal overflow', { viewport: { width: 390, height: 844 } }, async (page) => {
  const overflow = () => page.evaluate(() => {
    const host = document.querySelector('jewelry-configurator');
    const wide = [...host.shadowRoot.querySelectorAll('*')].filter((el) => el.getBoundingClientRect().right > host.getBoundingClientRect().right + 1 && getComputedStyle(el).position !== 'absolute');
    return wide.map((el) => el.className || el.tagName).slice(0, 5);
  });
  await w(page).getByRole('button', { name: /Classic Solitaire/ }).click();
  assert.deepEqual(await overflow(), []);
  await shot(page, '1-settings-phone');
  await w(page).getByRole('button', { name: 'Choose a diamond', exact: true }).click();
  await w(page).getByText('30 diamonds').waitFor();
  assert.deepEqual(await overflow(), []);
  await shot(page, '2-diamonds-phone');
  await w(page).getByRole('button', { name: /^View 0\.75 ct Round/ }).click();
  await w(page).getByRole('button', { name: 'Certificate', exact: true }).click();
  await w(page).locator('.report').waitFor();
  assert.deepEqual(await overflow(), []);
  await shot(page, '2-diamond-page-phone');
  await w(page).locator('.bar').getByRole('button', { name: 'Choose this diamond' }).click();
  await w(page).getByRole('heading', { name: 'Review your ring' }).waitFor();
  assert.deepEqual(await overflow(), []);
  // tap targets
  const small = await page.evaluate(() => [...document.querySelector('jewelry-configurator').shadowRoot.querySelectorAll('.btn, select, input[type=text]')].filter((el) => el.getBoundingClientRect().height < 36).length);
  assert.equal(small, 0);
  await shot(page, '3-review-phone');
});

await browser.close();
server.close();
console.log(`${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
