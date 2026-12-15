/**
 * Browser test for the ring, band and eternity builders (configurator/*.html), in headless
 * Chromium. Serves the pages, answers the CDN's three.js requests from node_modules, and drives the
 * choices: the 3D stage must draw, choices must change the design, price and link, and the
 * cart hand-off must carry the design. The eternity builder has the engine's own styles; a shop's
 * own style is the test band (test/eternity-fixture.mjs), converted here as the server's worker would.
 *
 *   pnpm --filter @jewelry/ring-lab test:e2e
 *   SCREENSHOTS=/some/dir node test/configurator.e2e.mjs
 */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { convertEternity } from '../src/eternityCore.mjs';
import { eternityBand, loadRhino } from './eternity-fixture.mjs';

const root = fileURLToPath(new URL('../configurator/', import.meta.url));
const modules = fileURLToPath(new URL('../node_modules/', import.meta.url));
const shots = process.env.SCREENSHOTS;
const TYPES = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript' };

// One eternity style, as the API lists and serves a store's styles.
await loadRhino();
const style = await convertEternity(eternityBand(), { label: 'Two-prong' });
const ETERNITY = {
  '/eternity-test/styles.json': JSON.stringify({ styles: [{ id: 'two-prong', name: 'Two-prong', shape: 'round', url: '/eternity-test/two-prong/' }] }),
  '/eternity-test/none.json': JSON.stringify({ styles: [] }),
  '/eternity-test/two-prong/eternity.json': JSON.stringify(style.json),
  '/eternity-test/two-prong/eternity.b64.txt': style.b64,
};

const server = createServer((req, res) => {
  const path = decodeURIComponent(req.url.split('?')[0].split('#')[0]);
  if (ETERNITY[path]) return res.writeHead(200, { 'content-type': path.endsWith('.json') ? 'application/json' : 'text/plain' }).end(ETERNITY[path]);
  const file = join(root, path);
  if (!file.startsWith(root) || !existsSync(file) || statSync(file).isDirectory()) return res.writeHead(404).end();
  let body = readFileSync(file);
  // The pages are fragments (the artifact host wraps them); wrap them the same way.
  if (file.endsWith('.html')) body = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>${body}</body></html>`;
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(body);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ args: (process.env.RING_LAB_CHROMIUM_ARGS ?? '--use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist').split(' ').filter(Boolean) });
let failures = 0;
async function test(name, fn) {
  try { await fn(); console.log(`  ✓ ${name}`); } catch (e) { failures++; console.log(`  ✗ ${name}\n    ${e.message}`); }
}

async function open(page, { width = 1280, height = 800, touch = false } = {}) {
  const p = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1, ...(touch ? { isMobile: true, hasTouch: true } : {}) });
  await p.route(/^https:\/\/cdn\.jsdelivr\.net\/npm\/(.+?)@[^/]+\/(.*)$/, (route) => {
    const [, name, file] = route.request().url().match(/^https:\/\/cdn\.jsdelivr\.net\/npm\/(.+?)@[^/]+\/(.*)$/);
    try { route.fulfill({ status: 200, contentType: 'text/javascript', body: readFileSync(join(modules, name, file)) }); } catch { route.abort(); }
  });
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await p.goto(`${base}/${page}`);
  await p.waitForFunction(() => window.ringBuilder || window.bandBuilder || window.eternityBuilder, null, { timeout: 120_000 });
  return { p, errors };
}

/** Share of the stage's pixels that differ from its background, from a finished still. */
const drawnShare = (p, api) => p.evaluate(async (apiName) => {
  const url = await window[apiName].stage.snapshot(2);
  const img = new Image();
  img.src = url;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height).data;
  let drawn = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] < 235 || d[i + 1] < 235 || d[i + 2] < 235) drawn++;
  return drawn / (d.length / 4);
}, api);


/** Swipes a finger up the middle of an element; returns how far the page and the menu scrolled. */
async function swipeUp(p, selector, menu) {
  const box = await p.locator(selector).first().boundingBox();
  const x = box.x + box.width / 2, y0 = box.y + box.height * 0.8, y1 = box.y + box.height * 0.2;
  const where = () => p.evaluate((m) => ({ page: scrollY, menu: document.querySelector(m).scrollTop, stage: document.querySelector('.stage-wrap').getBoundingClientRect().top }), menu);
  // Let any earlier fling come to rest first, so it is not counted as this swipe's movement: still
  // for three looks in a row, since a busy machine can pause a fling for a frame or two.
  let before = await where();
  for (let i = 0, still = 0; i < 40 && still < 3; i++) {
    await p.waitForTimeout(150);
    const now = await where();
    still = JSON.stringify(now) === JSON.stringify(before) ? still + 1 : 0;
    before = now;
  }
  const cdp = await p.context().newCDPSession(p);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: y0 }] });
  for (let i = 1; i <= 10; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y0 + ((y1 - y0) * i) / 10 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await p.waitForTimeout(500);
  const after = await where();
  return { page: after.page - before.page, menu: after.menu - before.menu, stage: after.stage - before.stage };
}

/** On a phone the builder is one screen: the 3D stays at the top and only the menu scrolls. */
async function phoneScreenTests(p, menu) {
  await test('the page itself does not scroll', async () => {
    assert.ok(await p.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1));
  });
  await test('a swipe on the menu scrolls only the menu; the 3D stays put', async () => {
    const moved = await swipeUp(p, menu, menu);
    assert.ok(moved.menu > 50, `menu scrolled ${moved.menu} px`);
    assert.equal(moved.page, 0);
    assert.equal(moved.stage, 0);
  });
  await test('a drag on the 3D turns it and scrolls nothing', async () => {
    const moved = await swipeUp(p, '#stage canvas', menu);
    assert.deepEqual(moved, { page: 0, menu: 0, stage: 0 });
  });
  await test('leaves room for the menu', async () => {
    const room = await p.evaluate((m) => document.querySelector(m).getBoundingClientRect().height, menu);
    assert.ok(room > 200, `${room} px for the menu`);
  });
}

console.log('ring builder');
{
  const { p, errors } = await open('ring-builder.html');
  await p.evaluate(() => window.ringBuilder.stage.setAutoRotate(false));

  await test('draws the ring on the stage', async () => {
    const share = await drawnShare(p, 'ringBuilder');
    assert.ok(share > 0.03 && share < 0.6, `ring covers ${(share * 100).toFixed(1)}% of the stage`);
  });

  await test('a choice changes the design, its heading, the price and the link', async () => {
    const before = await p.evaluate(() => window.ringBuilder.price.total);
    await p.getByRole('radio', { name: 'Oval', exact: true }).click();
    await p.getByRole('heading', { name: 'Shape: Oval' }).waitFor();
    assert.equal(await p.evaluate(() => window.ringBuilder.design.specs.centre.shape), 'oval');
    assert.match(await p.evaluate(() => location.hash), /shape=oval/);
    await p.getByRole('radio', { name: '2.00 ct' }).click();
    const after = await p.evaluate(() => window.ringBuilder.price.total);
    assert.ok(after > before, `price ${before} → ${after}`);
    assert.match(await p.locator('#price').textContent(), /\$\d/);
  });

  await test('accent stones appear with a halo, and their choice with them', async () => {
    await p.getByRole('radio', { name: 'Classic', exact: true }).click();
    await p.getByRole('radio', { name: '4 Prong' }).click();
    assert.equal(await p.getByRole('heading', { name: /Accent stones/ }).count(), 0);
    await p.getByRole('radio', { name: 'Halo', exact: true }).click();
    await p.getByRole('heading', { name: /Accent stones/ }).waitFor();
    assert.ok(await p.evaluate(() => window.ringBuilder.design.specs.accents.count) > 10);
  });

  await test('three-stone side stones: shape, size and angle', async () => {
    await p.getByRole('radio', { name: 'Three Stone' }).click();
    await p.getByRole('radio', { name: 'Tapered baguette' }).click();
    assert.equal(await p.evaluate(() => window.ringBuilder.design.specs.sides.shape), 'tapered-baguette');
    const slider = p.getByRole('slider', { name: /Side stone angle/ });
    // Left to itself a baguette slopes steeply down the shoulder, as in the jeweller's CAD.
    assert.ok(await p.evaluate(() => window.ringBuilder.design.specs.sides.angle) > 30);
    await p.getByText(/down the shoulder/).first().waitFor();
    await slider.fill('30');
    await slider.dispatchEvent('change');
    assert.equal(await p.evaluate(() => window.ringBuilder.design.specs.sides.angle), 30);
    // The slider ends at the steepest lean that keeps the side stones touching the centre stone.
    const max = await p.evaluate(() => window.ringBuilder.design.specs.sides.maxAngle);
    assert.ok(max > 20 && max < 60, `steepest ${max}°`);
    assert.equal(Number(await slider.getAttribute('max')), max);
    await p.getByRole('radio', { name: '4 Prong' }).click();
    assert.equal(await p.getByRole('radio', { name: 'Tapered baguette' }).count(), 0);
  });

  await test('arrow keys move through a group of choices', async () => {
    const ruby = p.getByRole('radiogroup', { name: /Centre stone/ }).getByRole('radio', { name: 'Ruby' });
    await ruby.click();
    await ruby.focus();
    const next = await ruby.evaluate((b) => b.nextElementSibling.dataset.value);
    await p.keyboard.press('ArrowRight');
    assert.equal(await p.evaluate(() => window.ringBuilder.state.gem), next);
  });

  await test('a shared link opens the same design', async () => {
    const hash = await p.evaluate(() => location.hash);
    const other = await open(`ring-builder.html${hash}`);
    const [a, b] = await Promise.all([p.evaluate(() => window.ringBuilder.state), other.p.evaluate(() => window.ringBuilder.state)]);
    assert.deepEqual(b, a);
    await other.p.close();
  });

  await test('add to cart hands over the design, specs and price', async () => {
    const detail = await p.evaluate(() => new Promise((resolve) => {
      window.addEventListener('ring-builder:add-to-cart', (e) => resolve(e.detail), { once: true });
      document.getElementById('add').click();
    }));
    assert.equal(detail.design.shape, 'oval');
    assert.ok(detail.specs.metal.grams > 1);
    assert.equal(detail.price.total, await p.evaluate(() => window.ringBuilder.price.total));
  });

  if (shots) await p.screenshot({ path: join(shots, 'ring-builder.png') });
  await test('no errors on the page', async () => assert.deepEqual(errors, []));
  await p.close();
}

console.log('ring builder on a phone');
{
  const { p, errors } = await open('ring-builder.html', { width: 375, height: 667, touch: true });
  await test('fits the screen without scrolling sideways', async () => {
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  });
  await phoneScreenTests(p, '.panel');
  if (shots) await p.screenshot({ path: join(shots, 'ring-builder-phone.png') });
  await test('no errors on the page', async () => assert.deepEqual(errors, []));
  await p.close();
}

console.log('band builder');
{
  const { p, errors } = await open('band-builder.html');
  await p.evaluate(() => window.bandBuilder.stage.setAutoRotate(false));

  await test('draws one band on the stage, with no women\'s / men\'s bar and no steps', async () => {
    const share = await drawnShare(p, 'bandBuilder');
    assert.ok(share > 0.03 && share < 0.6, `the band covers ${(share * 100).toFixed(1)}% of the stage`);
    assert.equal(await p.locator('.tabs, .steps, [role="tab"]').count(), 0);
  });

  await test('every option is on one page: form, metal, stones and inscription', async () => {
    for (const name of ['Form & fit', 'Metal & finish', 'Stones', 'Inscription']) await p.getByRole('heading', { name, exact: true }).waitFor();
    await p.getByRole('radio', { name: 'Dome' }).click();
    assert.equal(await p.evaluate(() => window.bandBuilder.state.her.profile), 'dome');
    // US sizes in quarter steps; the band is made to the size's inside circumference.
    assert.equal(await p.getByLabel('Ring size').locator('option').count(), 41);
    await p.getByLabel('Ring size').selectOption({ label: 'US 7.25 · 17.5 mm across' });
    assert.equal(await p.evaluate(() => window.bandBuilder.state.her.size), 55);
    await p.getByText('US 7.25', { exact: true }).first().waitFor();
  });

  await test('width moves in steps of 0.1 mm', async () => {
    const before = await p.evaluate(() => window.bandBuilder.state.her.width);
    await p.getByRole('button', { name: 'Wider by 0.1 mm' }).click();
    await p.getByRole('button', { name: 'Wider by 0.1 mm' }).click();
    await p.getByRole('button', { name: 'Narrower by 0.1 mm' }).click();
    assert.equal(await p.evaluate(() => window.bandBuilder.state.her.width), Math.round((before + 0.1) * 10) / 10);
  });

  await test('metal, stones and the inscription change the band, and are priced', async () => {
    await p.getByRole('radio', { name: 'Hammered' }).first().click();
    await p.getByRole('radio', { name: '3', exact: true }).first().click();
    assert.equal(await p.evaluate(() => window.bandBuilder.designs.her.specs.sections), 3);
    await p.getByRole('radio', { name: 'Milgrain' }).click();
    assert.equal(await p.evaluate(() => window.bandBuilder.state.her.edge), 'milgrain');
    await p.getByRole('radio', { name: 'Row along' }).click();
    await p.getByRole('radio', { name: 'Channel' }).click();
    await p.getByRole('radio', { name: 'All round' }).click();
    assert.ok(await p.evaluate(() => window.bandBuilder.designs.her.specs.stones.count) > 20);
    await p.getByLabel('Engraving text').fill('Always');
    await p.waitForFunction(() => window.bandBuilder.designs.her.specs.engraving === 'Always');
    assert.ok(await p.evaluate(() => window.bandBuilder.prices.her.lines.some((l) => l.key === 'engraving')));
    const total = await p.evaluate(() => window.bandBuilder.prices.her.total);
    assert.equal((await p.locator('#total').textContent()).replace(/\D/g, ''), String(total));
  });

  await test('add to cart hands over the one band', async () => {
    const detail = await p.evaluate(() => new Promise((resolve) => {
      window.addEventListener('band-builder:add-to-cart', (e) => resolve(e.detail), { once: true });
      document.getElementById('next').click();
    }));
    assert.deepEqual(detail.rings, ['her']);
    assert.equal(detail.her.design.engraving, 'Always');
    assert.ok(detail.her.specs.grams > 1);
  });

  if (shots) await p.screenshot({ path: join(shots, 'band-builder.png') });
  await test('no errors on the page', async () => assert.deepEqual(errors, []));
  await p.close();
}

console.log('band builder on a phone');
{
  const { p, errors } = await open('band-builder.html', { width: 375, height: 667, touch: true });
  await test('fits the screen without scrolling sideways', async () => {
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  });
  await phoneScreenTests(p, '.scroller');
  if (shots) await p.screenshot({ path: join(shots, 'band-builder-phone.png') });
  await test('no errors on the page', async () => assert.deepEqual(errors, []));
  await p.close();
}

console.log('band builder on a phone, framed in a store page');
{
  const { p, errors } = await open('band-builder.html?embed', { width: 375, height: 667, touch: true });
  await test('the menu starts right under the 3D', async () => {
    const at = await p.evaluate(() => ({
      stage: document.querySelector('.stage-wrap').getBoundingClientRect().bottom,
      menu: document.querySelector('.scroller').getBoundingClientRect().top,
    }));
    assert.ok(Math.abs(at.menu - at.stage) <= 1, `menu starts at ${at.menu}, 3D ends at ${at.stage}`);
  });
  await test('no errors on the page', async () => assert.deepEqual(errors, []));
  await p.close();
}

console.log('eternity builder');
{
  const { p, errors } = await open('eternity-builder.html');
  await p.evaluate(() => window.eternityBuilder.stage.setAutoRotate(false));
  const design = () => p.evaluate(() => ({ ...window.eternityBuilder.state.design }));
  const count = () => p.evaluate(() => window.eternityBuilder.built.specs.stones.count);

  await test('starts with the engine’s classic two-prong: 16 round stones of 3.9 mm in US 6', async () => {
    const share = await drawnShare(p, 'eternityBuilder');
    assert.ok(share > 0.03 && share < 0.6, `the band covers ${(share * 100).toFixed(1)}% of the stage`);
    // (A direction is kept for every shape; the page offers it only for long ones.)
    const { orientation, ...rest } = await design();
    assert.deepEqual(rest, { style: 'classic-two-prong', shape: 'round', stoneSize: 3.9, metal: 'white', karat: '14k', size: 51.9, stoneColour: 'diamond' });
    assert.equal(await p.getByRole('heading', { name: /^Direction/ }).count(), 0, `round stones offered a direction (${orientation})`);
    assert.equal(await count(), 16);
    // Every shop has the engine's three styles, with no files at all.
    for (const name of ['Classic two-prong', 'Shared prong', 'Three-prong heart']) await p.getByRole('radio', { name: new RegExp(`^${name}`) }).waitFor();
  });

  await test('each style starts in the shape it was designed for', async () => {
    await p.getByRole('radio', { name: /^Shared prong/ }).click();
    assert.equal((await design()).shape, 'cushion');
    await p.getByRole('radio', { name: /^Three-prong heart/ }).click();
    assert.equal((await design()).shape, 'heart');
    assert.ok(await p.evaluate(() => window.eternityBuilder.built.specs.cad), 'the heart style has posts for the setter');
    await p.getByRole('radio', { name: /^Classic two-prong/ }).click();
    assert.equal((await design()).shape, 'round');
  });

  await test('makes the style in another stone shape, along or across the band', async () => {
    await p.getByRole('radio', { name: 'Oval', exact: true }).click();
    await p.getByRole('radio', { name: 'Along the band' }).click();
    const d = await design();
    assert.equal(d.shape, 'oval');
    assert.equal(d.orientation, 'east-west');
    assert.ok(await p.evaluate(() => window.eternityBuilder.built.specs.stoneLength > window.eternityBuilder.built.specs.stoneSize));
  });

  await test('stone size moves in steps of 0.1 mm; bigger stones, fewer of them', async () => {
    await p.getByRole('radio', { name: 'Round', exact: true }).click();
    const before = await design(), stones = await count();
    for (let i = 0; i < 5; i++) await p.getByRole('button', { name: 'Larger by 0.1 mm' }).click();
    await p.getByRole('button', { name: 'Smaller by 0.1 mm' }).click();
    assert.equal((await design()).stoneSize, Math.round((before.stoneSize + 0.4) * 10) / 10);
    assert.ok((await count()) < stones, `${await count()} stones of ${(await design()).stoneSize} mm, ${stones} of ${before.stoneSize} mm`);
  });

  await test('a bigger ring size takes more stones, and the price and summary follow', async () => {
    const stones = await count();
    await p.getByLabel('Ring size').selectOption({ label: 'US 10 · 19.8 mm across' });
    assert.equal((await design()).size, 62.1);
    assert.ok((await count()) > stones);
    await p.getByRole('radio', { name: 'Yellow gold' }).click();
    const total = await p.evaluate(() => window.eternityBuilder.price.total);
    assert.equal((await p.locator('#total').textContent()).replace(/\D/g, ''), String(total));
    assert.match(await p.locator('#each').textContent(), new RegExp(`^${await count()} × round · US 10 · `));
  });

  await test('add to cart hands over the design with its style; the link keeps it', async () => {
    const detail = await p.evaluate(() => new Promise((resolve) => {
      window.addEventListener('eternity-builder:add-to-cart', (e) => resolve(e.detail), { once: true });
      document.getElementById('next').click();
    }));
    assert.equal(detail.type, 'eternity-builder:add-to-cart');
    assert.deepEqual(detail.design, await design());
    assert.equal(detail.design.style, 'classic-two-prong');
    assert.ok(detail.specs.grams > 1 && detail.price.total > 0);
    // The same page opened again from its address.
    await p.reload({ waitUntil: 'domcontentloaded' });
    await p.waitForFunction(() => window.eternityBuilder?.built, null, { timeout: 120_000 });
    assert.deepEqual(await design(), detail.design);
  });

  if (shots) await p.screenshot({ path: join(shots, 'eternity-builder.png') });
  await test('no errors on the page', async () => assert.deepEqual(errors, []));
  await p.close();
}

console.log('eternity builder with the shop’s own style');
{
  const { p, errors } = await open('eternity-builder.html?styles=/eternity-test/styles.json');
  const design = () => p.evaluate(() => ({ ...window.eternityBuilder.state.design }));

  await test('offers the shop’s style after the engine’s, and draws it as it was designed', async () => {
    assert.deepEqual(await p.evaluate(() => window.eternityBuilder.styles.map((s) => s.id)), ['classic-two-prong', 'shared-prong', 'three-prong-heart', 'basket', 'single-prong', 'bar', 'u-prong', 'box', 'u-cut', 'bead-channel', 'bezel', 'two-prong']);
    await p.getByRole('radio', { name: /^Two-prong/ }).click();
    // Its files load, then it is drawn at its own stone size (the engine's classic is 3.9 mm).
    await p.waitForFunction(() => window.eternityBuilder.built?.specs.stoneSize === 3.8, null, { timeout: 60_000 });
    assert.equal(await p.evaluate(() => window.eternityBuilder.built.specs.stones.count), 16);
    const { orientation: _, ...rest } = await design();
    assert.deepEqual(rest, { style: 'two-prong', shape: 'round', stoneSize: 3.8, metal: 'white', karat: '14k', size: 51.9, stoneColour: 'diamond' });
  });

  await test('add to cart hands over the shop’s style', async () => {
    const detail = await p.evaluate(() => new Promise((resolve) => {
      window.addEventListener('eternity-builder:add-to-cart', (e) => resolve(e.detail), { once: true });
      document.getElementById('next').click();
    }));
    assert.equal(detail.design.style, 'two-prong');
  });
  await test('no errors on the page', async () => assert.deepEqual(errors, []));
  await p.close();
}

console.log('eternity builder on a phone');
{
  const { p, errors } = await open('eternity-builder.html', { width: 375, height: 667, touch: true });
  await test('fits the screen without scrolling sideways', async () => {
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  });
  await phoneScreenTests(p, '.scroller');
  if (shots) await p.screenshot({ path: join(shots, 'eternity-builder-phone.png') });
  await test('no errors on the page', async () => assert.deepEqual(errors, []));
  await p.close();
}

console.log('eternity builder in a shop with no styles of its own');
{
  const { p, errors } = await open('eternity-builder.html?styles=/eternity-test/none.json');
  await test('offers the engine’s styles', async () => {
    assert.deepEqual(await p.evaluate(() => window.eternityBuilder.styles.map((s) => s.id)), ['classic-two-prong', 'shared-prong', 'three-prong-heart', 'basket', 'single-prong', 'bar', 'u-prong', 'box', 'u-cut', 'bead-channel', 'bezel']);
    assert.equal(await p.evaluate(() => window.eternityBuilder.built.specs.stones.count), 16);
  });
  await test('no errors on the page', async () => assert.deepEqual(errors, []));
  await p.close();
}

console.log('viewer: photo studio and live 3D from a design');
{
  const p = await browser.newPage({ viewport: { width: 480, height: 480 } });
  await p.route(/^https:\/\/cdn\.jsdelivr\.net\/npm\/(.+?)@[^/]+\/(.*)$/, (route) => {
    const [, name, file] = route.request().url().match(/^https:\/\/cdn\.jsdelivr\.net\/npm\/(.+?)@[^/]+\/(.*)$/);
    try { route.fulfill({ status: 200, contentType: 'text/javascript', body: readFileSync(join(modules, name, file)) }); } catch { route.abort(); }
  });
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await test('answers photo requests with a JPEG of the design, in any shape', async () => {
    // Opened on its own, the studio's parent is the page itself.
    await p.goto(`${base}/viewer.html?studio`);
    await p.waitForFunction(() => window.studio);
    const ask = (spec, view) => p.evaluate(({ spec, view }) => new Promise((resolve) => {
      const id = Math.random().toString(36).slice(2);
      addEventListener('message', function on(e) {
        // The request itself comes by too: wait for the answer.
        if (e.data?.id !== id || e.data.type === 'studio:render') return;
        removeEventListener('message', on);
        resolve(e.data);
      });
      postMessage({ type: 'studio:render', id, spec, view, samples: 2 }, '*');
    }), { spec, view });
    const design = { head: 'four-prong', shank: 'cathedral', shape: 'round', carat: 1 };
    const round = await ask({ design, metal: 'yellow' }, 'face');
    assert.equal(round.type, 'studio:image', round.message);
    assert.match(round.url, /^data:image\/jpeg;base64,/);
    const pear = await ask({ design, metal: 'yellow', shape: 'pear', carat: 1.5 }, 'face');
    assert.equal(pear.type, 'studio:image', pear.message);
    assert.notEqual(pear.url, round.url);
    const side = await ask({ design, metal: 'yellow', shape: 'pear', carat: 1.5 }, 'side');
    assert.notEqual(side.url, pear.url);
    const bad = await ask({ design: { head: 'no-such-head' }, metal: 'white' }, 'face');
    assert.equal(bad.type, 'studio:error');
  });
  await test('shows a design in 3D from its address, lying down for the 360°', async () => {
    const q = new URLSearchParams({ design: JSON.stringify({ head: 'halo', shank: 'classic', shape: 'round', carat: 1 }), metal: 'rose', shape: 'oval', carat: '1.2', pose: 'flat', rotate: '1', still: '' });
    await p.goto(`${base}/viewer.html?embed&${q}`);
    await p.waitForFunction(() => document.getElementById('status').hidden, null, { timeout: 120_000 });
    const view = await p.evaluate(() => {
      const s = window.studio.stage;
      return { enabled: s.controls.enabled, speed: s.controls.autoRotateSpeed, camera: s.camera.position.z - s.controls.target.z, touch: s.renderer.domElement.style.touchAction };
    });
    assert.equal(view.enabled, false);
    // It opens on the stone's side (lying down, the head points along −z) and turns once in about 13 s.
    assert.ok(view.camera < 0, `camera at z ${view.camera}`);
    assert.equal(view.speed, 3.6);
    // In a shop's frame, a drag on the 3D turns the ring rather than scrolling the page.
    assert.equal(view.touch, 'none');
  });
  await test('no errors on the page', async () => assert.deepEqual(errors, []));
  await p.close();
}

await browser.close();
server.close();
if (failures) { console.log(`${failures} failed`); process.exit(1); }
console.log('all passed');
