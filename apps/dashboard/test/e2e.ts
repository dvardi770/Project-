/**
 * Browser test of the dashboard: the built Next.js app, a real Postgres, and a
 * local stand-in for Stripe.
 *
 *   TEST_DATABASE_URL=postgresql://… pnpm --filter @jewelry/dashboard test:e2e
 *   SCREENSHOTS=/some/dir …            (also writes screenshots)
 *
 * The database is emptied first: point it at a disposable one.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { PrismaClient } from '@jewelry/db';
import { band, disc, eternity, file3dm, loadRhino, ring, stl, torus, zipOf } from './cad-fixtures';

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) {
  console.error('TEST_DATABASE_URL is required');
  process.exit(2);
}
const shots = process.env.SCREENSHOTS;
const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const PORT = 3111;
const APP = `http://localhost:${PORT}`;
const SECRET_KEY = 'sk_test_dashboard_e2e_key';
const FOUNDRY_KEY = 'e2e-foundry-key-e2e-foundry-key';
const WHSEC = 'whsec_e2e';

// ── Seed ──
const db = new PrismaClient({ datasourceUrl: databaseUrl });
await db.$executeRawUnsafe(
  'TRUNCATE "tenants", "diamond_cache", "virtual_settings", "casting_vendors", "custom_merchant_stock" RESTART IDENTITY CASCADE',
);
const tenant = await db.tenant.create({
  data: {
    name: 'Example Jewelers',
    slug: 'example-jewelers',
    platformType: 'WOOCOMMERCE',
    subscriptionStatus: 'TRIALING',
    trialEndsAt: new Date('2026-12-01T00:00:00Z'),
    apiKeys: {
      create: { type: 'SECRET', prefix: 'sk_test_dash', keyHash: createHash('sha256').update(SECRET_KEY).digest('hex') },
    },
  },
});
const setting = await db.virtualSetting.create({
  data: {
    sku: 'SOL-1',
    name: 'Classic Solitaire',
    style: 'SOLITAIRE',
    compatibleShapes: ['ROUND', 'OVAL'],
    centerCaratMin: '0.5',
    centerCaratMax: '3',
    cadId: 'CAD-1',
    variants: { create: { metal: 'WHITE_GOLD_14K', castingCost: '400' } },
  },
  include: { variants: true },
});
const order = (n: number, status: 'CONFIRMED' | 'ON_HOLD', total: string, stone: object, extra: object = {}) =>
  db.castingOrder.create({
    data: {
      tenantId: tenant.id,
      jobBagNumber: `JB-261113-00000${n}`,
      status,
      currentStage: 'CAD_PREP',
      externalOrderId: `50${n}`,
      settingVariantId: setting.variants[0]!.id,
      metal: 'WHITE_GOLD_14K',
      cadId: 'CAD-1',
      ringSize: '6.5',
      centerStoneSnapshot: stone,
      castingCost: '400',
      stoneCost: '800',
      retailTotal: total,
      createdAt: new Date(Date.UTC(2026, 10, 10 + n)),
      routeSteps: { create: ['CAD_PREP', 'WAX_PRINT', 'CASTING', 'STONE_SETTING'].map((stage, i) => ({ sequence: i + 1, stage: stage as 'CAD_PREP' })) },
      ...extra,
    },
  });
const first = await order(1, 'CONFIRMED', '2600.99', { carat: '1.5', shape: 'OVAL', origin: 'LAB_GROWN', color: 'G', clarity: 'VS1' }, {
  engraving: 'Forever',
  // What we would charge to make it: its gold at the day's price + 30%.
  manufacturingQuote: {
    price: '330.38', currency: 'USD', metalValue: '254.14', markupPercent: 30, quotedAt: '2026-11-13T00:00:00.000Z',
    parts: [{ metal: 'GOLD', grams: 5.63, purity: 0.585, usdPerOunce: 2400, pricedAt: '2026-11-13T00:00:00.000Z' }],
  },
});
// The platform's 3% on that sale, this month.
await db.platformCharge.create({
  data: { tenantId: tenant.id, kind: 'TRANSACTION_FEE', castingOrderId: first.id, description: '3% of ring builder sale JB-261113-000001 (order 501)', basis: '2600.99', ratePercent: 3, amount: '78.03', currency: 'USD' },
});
await order(2, 'ON_HOLD', '4000.00', { carat: '1.2', shape: 'ROUND', origin: 'NATURAL', color: 'F', clarity: 'VS2' }, {
  notes: 'Paid 10.00 but the bundle was quoted at 4000.00.',
});

// ── Stand-in for Stripe ──
const stripeCalls: { path: string; body: Record<string, string> }[] = [];
const stripe = createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (c: Buffer) => chunks.push(c));
  req.on('end', () => {
    const path = req.url ?? '';
    stripeCalls.push({ path, body: Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString())) });
    const json = (body: unknown) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    if (path === '/v1/checkout/sessions') return json({ url: `http://localhost:${stripePort}/pay` });
    if (path === '/v1/billing_portal/sessions') return json({ url: `http://localhost:${stripePort}/portal` });
    if (path === '/v1/subscriptions/sub_e2e') {
      return json({ id: 'sub_e2e', customer: 'cus_e2e', status: 'active', items: { data: [{ current_period_end: 1797120000 }] }, metadata: { tenant_id: tenant.id } });
    }
    if (path === '/pay') return res.writeHead(200, { 'content-type': 'text/html' }).end('<h1 id="stripe-checkout">Stripe Checkout</h1>');
    if (path === '/portal') return res.writeHead(200, { 'content-type': 'text/html' }).end('<h1 id="stripe-portal">Stripe Billing Portal</h1>');
    res.writeHead(404).end();
  });
});
await new Promise<void>((r) => stripe.listen(0, r));
const stripePort = (stripe.address() as { port: number }).port;

// ── The app ──
// Started with node directly (not through npx) so that stopping it stops the server itself.
const next = spawn(process.execPath, [require.resolve('next/dist/bin/next'), 'start', '-p', String(PORT)], {
  cwd: join(here, '..'),
  env: {
    ...process.env,
    NODE_ENV: 'production',
    DATABASE_URL: databaseUrl,
    DASHBOARD_URL: APP,
    SESSION_SECRET: 'e2e-session-secret-e2e-session-secret-123',
    STRIPE_SECRET_KEY: 'sk_test_stripe',
    STRIPE_PRICE_ID: 'price_e2e',
    STRIPE_WEBHOOK_SECRET: WHSEC,
    STRIPE_API_BASE: `http://localhost:${stripePort}`,
    BILLING_PRICE_USD: '99.00',
    FOUNDRY_KEY,
    CAD_STORAGE: 'disk',
    CAD_LIBRARY_DIR: mkdtempSync(join(tmpdir(), 'e2e-cad-')),
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
next.stdout.on('data', (d: Buffer) => (serverLog += d));
next.stderr.on('data', (d: Buffer) => (serverLog += d));
for (let i = 0; ; i++) {
  try {
    if ((await fetch(`${APP}/login`)).ok) break;
  } catch {
    /* not up yet */
  }
  if (i > 60) throw new Error(`dashboard did not start:\n${serverLog}`);
  await new Promise((r) => setTimeout(r, 500));
}

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: shots ? 2 : 1 });
const page = await context.newPage();
const pageErrors: string[] = [];
page.on('pageerror', (e) => pageErrors.push(e.message));
const shot = async (name: string) => {
  if (shots) await page.screenshot({ path: join(shots, `dashboard-${name}.png`), fullPage: true });
};
/** Waits (up to 15 s) until the element's text matches: the page refreshes its lists after uploads. */
async function waitForText(locator: import('playwright').Locator, pattern: RegExp): Promise<void> {
  const until = Date.now() + 15_000;
  let text = '';
  while (Date.now() < until) {
    text = await locator.innerText().catch(() => '');
    if (pattern.test(text)) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  assert.match(text, pattern);
}
let passed = 0;
const step = (name: string) => {
  passed++;
  console.log(`  ✓ ${name}`);
};

try {
  console.log('dashboard e2e');

  // ── Sign-in ──
  await page.goto(`${APP}/fulfillment`);
  await page.waitForURL(`${APP}/login`);
  step('signed-out visitors are sent to the login page');

  await page.getByLabel('Secret API key').fill('sk_wrong_key');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('alert').getByText(/not recognised/).waitFor();
  step('a wrong key is refused');

  await page.getByLabel('Secret API key').fill(SECRET_KEY);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL(`${APP}/fulfillment`);
  const cookie = (await context.cookies()).find((c) => c.name === 'jb_session')!;
  assert.equal(cookie.httpOnly, true);
  assert.equal(cookie.sameSite, 'Lax');
  assert.ok(!cookie.value.includes(SECRET_KEY), 'the key is not kept in the browser');
  step('the secret key signs in and becomes an HTTP-only session cookie');

  // ── Orders ──
  await page.getByRole('heading', { name: 'Orders', level: 1 }).waitFor();
  const rows = page.locator('tbody tr');
  assert.equal(await rows.count(), 2);
  const held = rows.nth(0);
  const ready = rows.nth(1);
  assert.match(await ready.innerText(), /JB-261113-000001[\s\S]*Classic Solitaire[\s\S]*14K White Gold, size 6\.5[\s\S]*1\.50 ct Oval, Lab-Grown, G VS1[\s\S]*Forever[\s\S]*\$2,600\.99[\s\S]*Ready to send/);
  assert.match(await ready.innerText(), /We make it for \$330\.38[\s\S]*5\.63 g of 14K gold at \$2,400\/oz, \+ 30%/);
  assert.match(await held.innerText(), /On hold[\s\S]*Paid 10\.00 but the bundle was quoted at 4000\.00[\s\S]*Resolve the hold first/);
  assert.equal(await held.getByRole('button').count(), 0, 'no fulfil button on a held order');
  assert.doesNotMatch(await page.locator('body').innerText(), /800\.00|\$400/, 'no cost data on the page');
  await shot('orders');
  step('order history lists both rings; the held one explains why and has no button');

  await ready.getByRole('button', { name: /Fulfill casting for JB-261113-000001/ }).click();
  await ready.getByText('In production').waitFor();
  assert.match(await ready.innerText(), /Cad Prep at Platform Foundry/);
  assert.equal(await ready.getByRole('button').count(), 0);
  const sent = await db.castingOrder.findFirstOrThrow({ where: { jobBagNumber: 'JB-261113-000001' }, include: { vendor: true, routeSteps: { orderBy: { sequence: 'asc' } } } });
  assert.equal(sent.status, 'IN_PRODUCTION');
  assert.equal(sent.vendor?.name, 'Platform Foundry');
  assert.deepEqual(sent.routeSteps.map((s) => s.status), ['IN_PROGRESS', 'PENDING', 'PENDING', 'PENDING']);
  step('"Fulfill Casting via Platform Foundry" moves the job into production');

  // ── Markup ──
  await page.getByRole('link', { name: 'Markup' }).click();
  await page.getByText('No markup has been saved yet').waitFor();
  assert.equal(await page.locator('.matrix tbody tr').count(), 3);
  await page.getByLabel('Natural markup percent, tier 1').fill('45');
  await page.getByText('$1,000 cost sells for $1,450').waitFor();
  await page.getByLabel('Lab-grown flat amount, tier 2').fill('75');
  await page.getByRole('button', { name: 'Add a carat tier' }).click();
  assert.equal(await page.locator('.matrix tbody tr').count(), 4);
  await page.getByLabel('Upper carat limit of tier 3').fill('1.5'); // below tier 2's limit of 2
  await page.getByRole('alert').getByText(/smallest to largest/).waitFor();
  assert.ok(await page.getByRole('button', { name: 'Save markup' }).isDisabled());
  await page.getByLabel('Upper carat limit of tier 3').fill('3');
  await page.getByLabel('Round diamond prices').selectOption('NEAREST_10');
  await page.getByLabel('Markup on ring settings (%)').fill('120');
  await shot('markup');
  await page.getByRole('button', { name: 'Save markup' }).click();
  await page.getByText('Saved. New prices appear on your store within a minute.').waitFor();
  step('markup tiers can be edited, validated and saved');

  await page.reload();
  assert.equal(await page.getByText('No markup has been saved yet').count(), 0);
  assert.equal(await page.getByLabel('Natural markup percent, tier 1').inputValue(), '45');
  assert.equal(await page.getByLabel('Lab-grown flat amount, tier 2').inputValue(), '75');
  assert.equal(await page.getByLabel('Upper carat limit of tier 3').inputValue(), '3');
  assert.equal(await page.locator('.matrix tbody tr').count(), 4);
  assert.equal(await page.getByLabel('Markup on ring settings (%)').inputValue(), '120');
  const saved = await db.markupRule.findMany({ where: { tenantId: tenant.id } });
  assert.equal(saved.length, 9); // 4 tiers × 2 origins + settings
  const top = saved.find((r) => r.origin === 'NATURAL' && r.caratMin?.toNumber() === 3)!;
  assert.deepEqual([top.caratMax, top.rounding, top.markupPercent.toNumber()], [null, 'NEAREST_10', 30]);
  step('saved markup survives a reload and is stored as pricing rules');

  // ── Billing ──
  await page.getByRole('link', { name: 'Billing' }).click();
  await page.getByText('Trial', { exact: true }).waitFor();
  assert.match(await page.locator('main').innerText(), /\$99\.00 per month, plus 3% of each sale made through the ring builder[\s\S]*Trial ends[\s\S]*December 1, 2026[\s\S]*Stripe/);
  // The 3% on the sale, and the making charge added when the order was sent to the foundry above.
  assert.match(await page.locator('main').innerText(), /Made to order[\s\S]*5\.63 g of 14K gold[\s\S]*\$330\.38[\s\S]*To be billed[\s\S]*3% of a sale[\s\S]*JB-261113-000001[\s\S]*\$78\.03[\s\S]*To be billed[\s\S]*Total this month: \$408\.41/);
  await shot('billing');
  await page.getByRole('button', { name: 'Subscribe for $99.00 a month' }).click();
  await page.locator('#stripe-checkout').waitFor();
  const checkout = stripeCalls.find((c) => c.path === '/v1/checkout/sessions')!;
  assert.equal(checkout.body.mode, 'subscription');
  assert.equal(checkout.body.client_reference_id, tenant.id);
  assert.equal(checkout.body['line_items[0][price]'], 'price_e2e');
  step('Subscribe sends the merchant to Stripe Checkout for this tenant');

  // Stripe confirms the payment by webhook
  const event = JSON.stringify({ type: 'checkout.session.completed', data: { object: { mode: 'subscription', subscription: 'sub_e2e', customer: 'cus_e2e', client_reference_id: tenant.id } } });
  const at = Math.floor(Date.now() / 1000);
  const signature = `t=${at},v1=${createHmac('sha256', WHSEC).update(`${at}.${event}`).digest('hex')}`;
  const forged = await fetch(`${APP}/api/billing/stripe/webhook`, { method: 'POST', body: event, headers: { 'stripe-signature': signature.replace(/.$/, '0') === signature ? `${signature}1` : signature.replace(/.$/, '0') } });
  assert.equal(forged.status, 401);
  assert.equal((await db.tenant.findUniqueOrThrow({ where: { id: tenant.id } })).subscriptionStatus, 'TRIALING');
  const delivered = await fetch(`${APP}/api/billing/stripe/webhook`, { method: 'POST', body: event, headers: { 'stripe-signature': signature } });
  assert.deepEqual([delivered.status, await delivered.json()], [200, { received: true, handled: true }]);

  await page.goto(`${APP}/billing?checkout=success`);
  await page.getByText('Active', { exact: true }).waitFor();
  assert.match(await page.locator('main').innerText(), /Next payment[\s\S]*December 13, 2026/);
  step('a signed Stripe webhook activates the subscription; a forged one is refused');

  await page.getByRole('button', { name: 'Manage card, invoices or cancel' }).click();
  await page.locator('#stripe-portal').waitFor();
  assert.equal(stripeCalls.find((c) => c.path === '/v1/billing_portal/sessions')!.body.customer, 'cus_e2e');
  step('an active subscriber is sent to the Stripe billing portal');

  // ── Protection ──
  const crossSite = await fetch(`${APP}/api/billing/subscribe`, { method: 'POST', redirect: 'manual', headers: { origin: 'https://evil.example', cookie: `jb_session=${cookie.value}` } });
  assert.equal(crossSite.status, 403);
  const anonymous = await fetch(`${APP}/api/billing/subscribe`, { method: 'POST', redirect: 'manual' });
  assert.equal(anonymous.status, 303);
  assert.match(anonymous.headers.get('location') ?? '', /\/login$/);
  step('billing actions refuse cross-site and signed-out requests');

  // ── Designs ──
  await loadRhino();
  const solitaire = Buffer.from(ring(6.5, 'v1'));
  const solitaireFinal = Buffer.from(ring(6.5, 'v2'));
  const files = [
    { name: 'Solitaire.3dm', buffer: solitaire },
    { name: 'Solitaire (1).3dm', buffer: solitaire },
    { name: 'Solitaire final.3dm', buffer: solitaireFinal },
    { name: 'Two carat.3dm', buffer: Buffer.from(ring(8)) },
    { name: 'Plain band.3dm', buffer: Buffer.from(band()) },
    { name: 'Pendant.3dm', buffer: Buffer.from(file3dm([disc(10, 2)])) },
    { name: 'notes.txt', buffer: Buffer.from('not a design') },
  ].map((f) => ({ ...f, mimeType: 'application/octet-stream' }));
  await page.goto(`${APP}/designs`);
  await page.getByLabel('Rings', { exact: true }).check();
  const picker = page.locator('input[type=file][accept=".3dm,.stl,.zip"]');
  await picker.setInputFiles(files);
  await page.getByText('Done: 6 files checked.').waitFor({ timeout: 60_000 });
  const log = await page.locator('.upload-log').innerText();
  // Two saves of one design, checked side by side: whichever is read first is kept.
  const kept = /Solitaire final\s+Added as a ring/.test(log) ? 'Solitaire final' : 'Solitaire';
  const copy = kept === 'Solitaire' ? 'Solitaire final' : 'Solitaire';
  assert.match(log, new RegExp(`(^|\\n)${kept}\\s+Added as a ring \\(a 6\\.5 mm centre stone\\)`));
  assert.match(log, new RegExp(`(^|\\n)${copy}\\s+Skipped: the same design as “${kept}”`));
  assert.match(log, /Solitaire \(1\)\s+The same file as “Solitaire”, already in this upload/);
  assert.match(log, /Plain band\s+Added, but it reads as a band/);
  assert.match(log, /Pendant\s+Skipped: not a ring or band \(there is no finger hole in the middle\)/);
  assert.match(await page.locator('.uploader [role=alert]').innerText(), /Left out 1 file that is not \.3dm, STL or \.zip\./);
  await waitForText(page.locator('.tabs'), /Rings 2[\s\S]*Bands 0[\s\S]*Need a look 1[\s\S]*Skipped 2/);
  await shot('designs');
  step('the Designs page adds rings, and skips the same file, copies of a design and what is not a ring');

  await page.getByRole('link', { name: /^Need a look/ }).click();
  await page.getByRole('button', { name: 'It’s a band' }).click();
  await page.getByText('Nothing needs a look.').waitFor();
  await waitForText(page.locator('.tabs'), /Bands 1/);
  await page.getByRole('link', { name: /^Rings/ }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('row', { name: new RegExp(`^${kept}\\b`) }).getByRole('link', { name: 'Download' }).click();
  const downloaded = await (await download).path();
  const { readFileSync } = await import('node:fs');
  assert.equal(createHash('sha256').update(readFileSync(downloaded)).digest('hex'), createHash('sha256').update(kept === 'Solitaire' ? solitaire : solitaireFinal).digest('hex'));
  assert.equal((await db.cadFile.count({ where: { tenantId: tenant.id } })), 5);
  step('an unsure file is settled as a band; a kept file downloads exactly as uploaded');

  // A .zip with the band's STL (the same shape as Plain band.3dm) and a note.
  await page.getByLabel('Bands', { exact: true }).check();
  await picker.setInputFiles([
    {
      name: 'Band exports.zip',
      mimeType: 'application/zip',
      buffer: Buffer.from(zipOf([
        { path: 'Plain band.stl', bytes: stl([torus(9.5, 1)]) },
        { path: 'readme.txt', bytes: Buffer.from('exported from Rhino') },
      ])),
    },
  ]);
  await page.getByText('Done: 1 file checked.').waitFor({ timeout: 60_000 });
  assert.match(await page.locator('.upload-log').innerText(), /Plain band \(STL\)\s+Kept with “Plain band” as its STL/);
  assert.match(await page.locator('.uploader [role=alert]').innerText(), /Left out 1 file that is not \.3dm or STL inside \.zip archives\./);
  await page.getByRole('link', { name: /^Bands/ }).click();
  const bandRow = page.getByRole('row', { name: /^Plain band\b/ });
  await waitForText(bandRow, /\.3dm · added[\s\S]*Also as STL: download/);
  const stlDownload = page.waitForEvent('download');
  await bandRow.getByRole('link', { name: 'Download Plain band as STL' }).click();
  assert.match((await stlDownload).suggestedFilename(), /^Plain band\.stl$/);
  await waitForText(page.locator('.lede'), /1 of them also in a second format/);
  await shot('designs-bands');
  step('a .zip is unpacked; a band’s STL is kept with its .3dm and downloads as .stl');

  // ── To the eternity builder ──
  await picker.setInputFiles([{ name: 'ROUND ETERNITY BAND.3dm', mimeType: 'application/octet-stream', buffer: Buffer.from(eternity()) }]);
  await page.getByText('Done: 1 file checked.').waitFor({ timeout: 60_000 });
  await page.goto(`${APP}/designs?view=bands`);
  await page.getByRole('heading', { name: 'Eternity builder' }).waitFor();
  assert.match(await bandRow.innerText(), /Not for the eternity builder: it has no stones/);
  const eternityRow = page.getByRole('row', { name: /^ROUND ETERNITY BAND\b/ });
  await eternityRow.getByRole('button', { name: 'Use in the eternity builder: ROUND ETERNITY BAND' }).click();
  await waitForText(eternityRow, /Preparing…/);
  const style = await db.eternityStyle.findFirstOrThrow({ where: { tenantId: tenant.id } });
  assert.equal(style.name, 'Round Eternity Band');
  // The worker's eternity-styles job makes it ready.
  await db.eternityStyle.update({ where: { id: style.id }, data: { readyAt: new Date(), shape: 'round' } });
  await page.reload();
  await waitForText(eternityRow, /In the eternity builder/);
  await eternityRow.getByLabel('Name shoppers see for ROUND ETERNITY BAND').fill('Classic two-prong');
  await eternityRow.getByRole('button', { name: 'Rename' }).click();
  const named = async () => (await db.eternityStyle.findUniqueOrThrow({ where: { id: style.id } })).name;
  for (let i = 0; i < 75 && (await named()) !== 'Classic two-prong'; i++) await new Promise((r) => setTimeout(r, 200));
  assert.equal(await named(), 'Classic two-prong');
  await shot('designs-eternity');
  await eternityRow.getByRole('button', { name: 'Take ROUND ETERNITY BAND out of the eternity builder' }).click();
  await waitForText(eternityRow, /“Classic two-prong” was taken out of the eternity builder\.[\s\S]*Use it again/);
  step('an eternity band becomes an eternity builder style, is renamed and taken out; a plain band cannot');

  // ── To the shop ──
  await db.metalPrice.createMany({ data: [{ metal: 'GOLD', usdPerOunce: 2400, source: 'e2e' }, { metal: 'PLATINUM', usdPerOunce: 950, source: 'e2e' }] });
  await page.goto(`${APP}/designs?view=rings`);
  await page.getByRole('heading', { name: 'To the shop' }).waitFor();
  // Both rings have a centre stone: suggested and ticked, with what they would go in as.
  const keptRow = page.getByRole('row', { name: new RegExp(`^${kept}\\b`) });
  assert.equal(await keptRow.getByRole('checkbox').isChecked(), true);
  assert.match(await keptRow.innerText(), /Solitaire · Round 0\.80–1\.20 ct[\s\S]*g in 14K, \$\d[\d,]* to make/);
  assert.match(await page.getByRole('row', { name: /^Two carat\b/ }).innerText(), /Round 1\.\d\d–2\.\d\d ct/);
  await shot('designs-shop');
  await page.getByRole('button', { name: /^Add the ticked rings to the shop \(2 on this page\)$/ }).click();
  await waitForText(page.locator('.shop-bar [role=status]'), /2 rings added to the shop\. Each appears there once its 3D is ready/);
  await waitForText(keptRow, /Preparing its 3D…[\s\S]*Take out of the shop/);
  const listed = await db.virtualSetting.findMany({ where: { tenantId: tenant.id, cadId: { not: '' } }, include: { variants: true } });
  const fromLibrary = listed.filter((v) => (v.design as { cad?: unknown } | null)?.cad);
  assert.equal(fromLibrary.length, 2);
  assert.ok(fromLibrary.every((v) => v.variants.length === 7 && v.isActive));
  step('rings with a centre stone are suggested and ticked; one press adds them to the shop, waiting for their 3D');

  await keptRow.getByRole('button', { name: `Take ${kept} out of the shop` }).click();
  await waitForText(keptRow, /taken out of the shop/);
  assert.equal(await keptRow.getByRole('checkbox').isChecked(), false);
  step('a ring taken out of the shop can be ticked to go back');

  await page.goto(`${APP}/fulfillment`);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.waitForURL(`${APP}/login`);
  await page.goto(`${APP}/markup-settings`);
  await page.waitForURL(`${APP}/login`);
  step('signing out ends the session');

  // ── The Workshop (the platform owner) ──
  // A ring from the 3D ring builder, sent to the platform's foundry, priced at 2.60 g.
  const foundry = await db.castingVendor.findUniqueOrThrow({ where: { name: 'Platform Foundry' } });
  const custom = await db.castingOrder.create({
    data: {
      tenantId: tenant.id, jobBagNumber: 'JB-261201-000009', status: 'IN_PRODUCTION', currentStage: 'CAD_PREP', externalOrderId: '509',
      vendorId: foundry.id, ringSize: '6', castingCost: '0', stoneCost: '0', retailTotal: '3100.00', centerStoneSnapshot: {},
      customDesign: {
        kind: 'ring', title: 'Custom ring: 1.00 ct Round Halo in 14k White gold',
        design: { head: 'halo', shank: 'pave', shape: 'round', carat: 1, size: 6, headMetal: 'white', shankMetal: 'white', karat: '14k' },
        specs: { head: 'halo', metal: { head: { label: '14k White gold' }, shank: { label: '14k White gold' } } },
      },
      manufacturingQuote: {
        price: '250.00', currency: 'USD', metalValue: '192.31', markupPercent: 30, quotedAt: '2026-12-01T00:00:00.000Z',
        parts: [{ metal: 'GOLD', grams: 2.6, purity: 0.585, usdPerOunce: 2400, pricedAt: '2026-12-01T00:00:00.000Z' }],
      },
    },
  });

  await page.goto(`${APP}/foundry`);
  await page.waitForURL(`${APP}/login`);
  await page.getByLabel('Secret API key').fill('not-the-workshop-key-at-all');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await waitForText(page.locator('.login .notice.error'), /^That key was not recognised\.$/);
  await page.getByLabel('Secret API key').fill(FOUNDRY_KEY);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL(`${APP}/foundry`);
  await page.getByRole('heading', { name: 'Pieces to make' }).waitFor();
  const customRow = page.getByRole('row', { name: /JB-261201-000009/ });
  assert.match(await customRow.innerText(), /Example Jewelers[\s\S]*Custom ring: 1\.00 ct Round Halo[\s\S]*14k White gold, size 6[\s\S]*Maker pack[\s\S]*2\.60 g[\s\S]*\$250\.00[\s\S]*Not yet/);
  assert.match(await page.getByRole('row', { name: /JB-261113-000001/ }).innerText(), /5\.63 g/);
  await shot('workshop');
  step('the foundry key opens the Workshop: every store’s pieces sent to the foundry, with the grams they were priced at');

  await customRow.getByRole('link', { name: 'Maker pack →' }).click();
  await page.waitForURL(`${APP}/foundry/${custom.id}`);
  await page.getByRole('heading', { name: /JB-261201-000009: Halo ring, Pavé band/ }).waitFor();
  const sheetText = await page.locator('main').innerText();
  assert.match(sheetText, /Ring size\s+US 6 \(inside 16\.51 mm across\)/);
  assert.match(sheetText, /Centre\s+Round [\d.]+ mm × [\d.]+ mm, 1\.00 ct white diamond/);
  assert.match(sheetText, /Total\s+[23]\.\d\d g/);
  const metalDownload = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download the metal (STL)' }).click();
  const metalFile = await metalDownload;
  assert.equal(metalFile.suggestedFilename(), 'JB-261201-000009 metal.stl');
  const bytes = await (await fetch(`${APP}/api/foundry/${custom.id}/metal.stl`, { headers: { cookie: (await context.cookies()).map((c) => `${c.name}=${c.value}`).join('; ') } })).arrayBuffer();
  assert.equal(bytes.byteLength, 84 + new DataView(bytes).getUint32(80, true) * 50);
  await shot('workshop-maker-pack');
  step('a piece’s maker pack: the measurement sheet, and the engine’s model as STL');

  await page.getByLabel(/Model maker’s CAD/).fill('2.86');
  await page.getByLabel(/Finished casting/).fill('2,99');
  await page.getByRole('button', { name: 'Save weights' }).click();
  await page.getByRole('status').getByText('Saved.').waitFor();
  await waitForText(page.locator('main'), /CAD\s+2\.86 g \(\+10\.0% against the price\)[\s\S]*Casting\s+2\.99 g \(\+15\.0% against the price\)/);
  await page.getByRole('link', { name: '← Pieces to make' }).click();
  await waitForText(page.locator('.card').first(), /All pieces\s+\+10\.0% \(1\)\s+\+15\.0% \(1\)/);
  await shot('workshop-weights');
  step('the weight check: CAD and casting weights against the priced weight');

  // ── Adding a store (the Workshop) ──
  await page.getByRole('link', { name: 'Stores' }).click();
  await page.waitForURL(`${APP}/foundry/stores`);
  assert.match(await page.getByRole('row', { name: /Example Jewelers/ }).innerText(), /WooCommerce[\s\S]*Subscribed\s+3%\s+3/);
  await page.getByRole('link', { name: 'Add a store' }).click();
  await page.waitForURL(`${APP}/foundry/stores/new`);
  await page.getByLabel('Store name').fill('Smith Jewelers');
  await page.getByLabel('Where their shop runs').selectOption('SHOPIFY');
  await page.getByLabel(/Their Shopify address/).fill('smithjewelers.com');
  await page.getByRole('button', { name: 'Add the store' }).click();
  await waitForText(page.locator('main').getByRole('alert'), /ends in \.myshopify\.com/);
  assert.equal(await page.getByLabel('Store name').inputValue(), 'Smith Jewelers', 'what was typed stays after a mistake');
  assert.equal(await page.getByLabel('Where their shop runs').inputValue(), 'SHOPIFY');
  assert.equal(await page.getByLabel(/Their Shopify address/).inputValue(), 'smithjewelers.com');
  await page.getByLabel('Where their shop runs').selectOption('WOOCOMMERCE');
  await page.getByLabel('Their website address').fill('https://www.smithjewelers.com/');
  await page.getByLabel('Fee on each sale (%)').fill('2.5');
  await shot('workshop-add-store');
  await page.getByRole('button', { name: 'Add the store' }).click();
  await page.locator('main').getByRole('status').getByText(/Smith Jewelers\s*is added/).waitFor();
  const newSignInKey = await page.getByLabel('Sign-in key (for their dashboard)').inputValue();
  const newWebsiteKey = await page.getByLabel('Website key (for their ring builder)').inputValue();
  assert.match(newSignInKey, /^sk_live_[\w-]{32}$/);
  assert.match(newWebsiteKey, /^pk_live_[\w-]{32}$/);
  assert.match(await page.locator('main').innerText(), /Works only on smithjewelers\.com and www\.smithjewelers\.com[\s\S]*They sign in at http:\/\/localhost:3111[\s\S]*Jewelry Builder/);
  await shot('workshop-store-added');
  step('the Workshop adds a store: its web addresses, and its sign-in and website keys shown once');

  await page.getByRole('link', { name: 'Open Smith Jewelers' }).click();
  await page.getByRole('heading', { name: 'Smith Jewelers' }).waitFor();
  assert.match(await page.locator('main').innerText(), /smithjewelers\.com, www\.smithjewelers\.com[\s\S]*2\.5%/);
  page.once('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: 'Make a new sign-in key' }).click();
  await page.locator('main').getByRole('status').getByText(/New sign-in key made/).waitFor();
  const replacedKey = await page.locator('main').getByRole('status').getByLabel('Sign-in key').inputValue();
  assert.notEqual(replacedKey, newSignInKey);
  await page.reload();
  assert.match(await page.getByRole('table').innerText(), /Sign-in key\s+sk_live_\S+…[\s\S]*Yes[\s\S]*Stopped/);
  await shot('workshop-store');
  step('a store’s page: a lost key is replaced, and the old one stops working');

  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.waitForURL(`${APP}/login`);
  await page.getByLabel('Secret API key').fill(newSignInKey);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await waitForText(page.locator('.login .notice.error'), /^That key was not recognised\. Use your secret key/);
  await page.getByLabel('Secret API key').fill(replacedKey);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL(`${APP}/fulfillment`);
  await page.locator('.who').getByText('Smith Jewelers').waitFor();
  step('the new store signs in to its own dashboard with its new key (not the replaced one)');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.waitForURL(`${APP}/login`);
  await page.getByLabel('Secret API key').fill(FOUNDRY_KEY);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL(`${APP}/foundry`);

  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.waitForURL(`${APP}/login`);
  await page.getByLabel('Secret API key').fill(SECRET_KEY);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL(`${APP}/fulfillment`);
  await page.goto(`${APP}/foundry/${custom.id}`);
  await page.waitForURL(`${APP}/fulfillment`);
  const asStore = await fetch(`${APP}/api/foundry/${custom.id}/metal.stl`, { headers: { cookie: (await context.cookies()).map((c) => `${c.name}=${c.value}`).join('; ') } });
  assert.equal(asStore.status, 401);
  step('stores cannot open the Workshop or download a design’s model');

  assert.deepEqual(pageErrors, [], 'no uncaught page errors');
  console.log(`${passed} passed`);
} catch (err) {
  if (shots) await page.screenshot({ path: join(shots, 'dashboard-FAILED.png'), fullPage: true }).catch(() => {});
  console.error(err);
  console.error('--- server log ---\n' + serverLog.split('\n').slice(-25).join('\n'));
  process.exitCode = 1;
} finally {
  await browser.close();
  next.kill('SIGTERM');
  stripe.close();
  await db.$disconnect();
  // Open sockets to the stopped servers would otherwise keep the process alive.
  process.exit(process.exitCode ?? 0);
}
