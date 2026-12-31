# Claude Code guidance

## Project context

B2B SaaS that connects retail jewelers' storefronts (Shopify, WooCommerce, Wix) to virtual diamond
feeds (Nivoda; RapNet adapter present but unused) through an embeddable ring builder. See `README.md`
for the layout, purchase flow and store setup.

**Business model (the owner's own words: "I'm not a retail. I'm a wholesale").** The owner is a
wholesaler and maker, not a store. Their customers are jewelry stores, which put the builders, designs
and diamond feed in front of *their* shoppers through the API. Each store sets its own retail markup;
the owner earns the monthly plan, the per-sale fee and, for pieces they make, the making price
(metal by weight at the day's price + their markup). Engine-made pieces are made by the owner's
model maker from the order's maker pack, so the engine's grams are the basis of the owner's
wholesale price. Meloré is only a practice store. Explain things in plain, non-technical words.

- TypeScript pnpm workspace, Node 20+. Packages export their TypeScript source directly (run with `tsx`).
- `packages/db` — Prisma 6 schema and migrations (PostgreSQL). Partial indexes and check constraints
  live in hand-written migrations because the schema language cannot express them.
- `packages/pricing` — markup engine. It is the single source of truth for retail prices; the SQL in
  `apps/api/src/routes/diamonds.ts` mirrors it only for filtering and sorting.
- `packages/feeds` — Nivoda ingestor, RapNet adapter, shared grading normaliser.
- `packages/platforms` — storefront connectors and credential encryption.
- `apps/api` — Fastify storefront API.
- `apps/widget` — Lit web component (`<jewelry-configurator>`), built by Vite into one ASCII-only script.
- `apps/site` — the store's own website (Meloré: home, shop, both 3D builders, bag, order page), plain HTML,
  CSS and JS served by `apps/api/src/routes/site.ts`; checkout re-prices everything, pays with Stripe Checkout,
  or places practice orders for the practice store.
- `apps/worker` — background jobs: Nivoda feed sync (notes its progress in `AppState` after every page, so a
  restart carries the run on), supplier holds, checkout-session / cart-product cleanup,
  daily metal prices, billing platform charges. In the Docker image it starts beside the API, after the
  practice store's start-up when `PRACTICE_SITE` is set.
- `packages/shared` — `storefront.ts` is the API response contract used by the widget; the API proves
  its DTOs match it in `apps/api/src/contract.ts`. `cache.ts` is the cache shared by API and worker.
- `integrations/wordpress/jewelry-builder` — the WooCommerce plugin (PHP, WordPress coding style, tabs).
- `apps/ring-lab/configurator` — ring and band builders made from measurements (no CAD): `engine/cuts.mjs`
  (facet-plane gem cuts; the stone shader traces the same planes), `ring.mjs` / `band.mjs` (geometry,
  carats, grams), `pricing.mjs`, `stage.mjs` (three.js stage; `resolution.mjs` sets its sharpness; `diamond.mjs` is the diamond engine: spectral
  fire, exact Fresnel, the stones' light-tent studio; `metal.mjs` is the metal engine: the metal's light
  tent, the ring's own reflection across its finger hole, deeper colour in darker reflections). Engine modules other than `stage.mjs` are
  plain math with no three.js, tested in `test/configurator.test.ts`; `pnpm --filter @jewelry/ring-lab
  test:e2e` drives both pages in Chromium.
- `apps/ring-lab` — 3D configurator and render studio (plain ESM JavaScript, not typechecked): `.3dm`
  converter, compact mesh format, head/shank fit check, three.js viewer (photo mode, embed mode,
  `window.ringViewer` API), `renderMedia.mjs` (four angles + 360° MP4 per metal/shape/colour, made with
  the configurator engine through `configurator/viewer.html`; needs ffmpeg) and `gallery.html`. Never
  commit customer CAD files or rendered media. The mesh decoder lives in `configurator/engine/meshDecode.mjs`
  (re-exported by `src/meshData.mjs`); the CAD lab viewer (one HTML file) has its own copy; change both together.
- Renders reach the ring builder through `VirtualSetting.renderKey` ("<collection>/<combo>"), the API's
  `RENDERS_DIR` / `RENDERS_PUBLIC_URL` and `/renders/*`, and `Setting.renders` / `RenderManifest` in
  `packages/shared/src/storefront.ts`. The widget's live 3D frames the collection's `viewer.html`.
- Two-tone rings: `VirtualSettingVariant.headMetal` (and `CastingOrder.headMetal`) is the head's metal when it
  differs from the band's (`metal`); null means all one metal. A partial unique index and a check constraint in
  the `two_tone` migration keep one single-metal variant per metal. The practice store's 273 rings
  (`apps/api/scripts/practice-rings.ts`) come in four metals and eight two-tone pairs. Start-up (`practice --ensure`)
  weighs them all again when `weighingFingerprint` (the engine files the weighing imports, `practice-rings.ts`,
  `practice-store.ts`, `manufacturing.ts`) differs from the one kept in `AppState`, and writes only what changed,
  so engine design changes reach the shop's prices on deploy; otherwise it only checks them (seconds) and weighs
  a ring only if it is missing or missing a metal. A full weighing takes about ten minutes at a tenth of a
  processor (Render's free plan), longer than Render waits for a new server, so `infra/docker/start.sh` starts
  the API first and runs it in the background, then the worker.
  Its sample diamonds are put away while a diamond feed has stones; it refuses beside another store, and
  the server then runs without it.
- Settings with `VirtualSetting.design` (an engine design) need no renders: the API returns `Setting.live`
  and the widget draws photos, 360° and 3D in the browser through `/builder/viewer.html` (`?studio` answers
  postMessage photo requests; see `apps/widget/src/studio.ts`). The practice store works this way, with no
  media hosted anywhere.
- `apps/dashboard` — Next.js (App Router) merchant admin: markup matrix, order fulfilment, billing
  (Shopify Billing API for Shopify stores, Stripe Subscriptions otherwise). The owner's Workshop
  (`/foundry`, signed in with `FOUNDRY_KEY`) lists every store's foundry orders with maker packs
  (`lib/maker.ts` → `engine/maker.mjs`: sheet + STL) and the weight check; stores never get the STLs. Its Stores
  page (`lib/stores.ts`) adds real stores (free trial, web addresses, a sign-in and a website key shown once,
  made by `@jewelry/shared/api-key`) and replaces lost keys; it refuses on the practice server. Server code reads the
  database directly through `@jewelry/db`; client components must import `lib/markup-shared.ts`, never
  `lib/markup.ts`, which pulls in Prisma.
- The dashboard's Designs page is the store's CAD library (`CadFile`): `.3dm`, STL and `.zip` uploads
  checked by `lib/designs.ts` (same bytes, same design, the same design in the other format kept as
  OTHER_FORMAT, ring/band/neither, read by `lib/cad.ts` with rhino3dm or its STL reader; `lib/zip.ts`
  unpacks archives) and kept in CAD storage (`@jewelry/shared/cad-storage`: a folder or an S3-compatible bucket).
  `designs:import` does the same for a folder. Tests make their own files (`test/cad-fixtures.ts`).
- Library rings go in the shop from the Designs page (`lib/shop.ts`: suggestions, one press): a
  `VirtualSetting` with `cadId` and `design: { cad: { version } }` (`packages/shared/src/libraryDesign.ts`).
  The worker's `cad-shop` job converts the `.3dm` with `apps/ring-lab/src/convertCore.mjs` (also the CLI's
  core) into CAD storage and reprices from metal prices (`packages/shared/src/metals.ts`); the API serves
  the converted files at `/builder/cad/…` and returns `live.design.cadUrl`; `viewer.html` draws it.
  CAD storage (`packages/shared/src/cadStorage.ts`) is shared by dashboard, worker and API.
- Ring sizes: every builder offers US quarter sizes. Rings carry the US size; bands and eternity bands carry the
  inside circumference in mm (EU, to a tenth) of the chosen US size (`usToEu` / `euToUs` in `engine/materials.mjs`,
  `@jewelry/shared/ring-size` for the API), and every label shows the US size.
- Three-stone side stones always touch the centre stone: `buildRing` places them against it (pushing in past the
  collar when leant) and limits the lean to the steepest where they stay clear of the band (`specs.sides.maxAngle`);
  the builders' angle sliders end there.
- Eternity builder (`apps/ring-lab/configurator/eternity-builder.html`): every store has the engine's eleven
  styles (`engine/eternityStyles.mjs`: classic two-prong, shared prong, three-prong heart, and eight round
  settings: basket, single prong, bar, U-prong, box, U-cut, bead channel, bezel), made from
  measurements in proportion to the stone and handed to `engine/cadEternity.mjs` as one stone's section;
  the API's `BUILT_IN_ETERNITY_STYLES` lists the same ids. Overlapping metal is weighed once (ray-cast
  union), so the grams are the making price's basis. Optionally, one eternity band `.3dm` from the
  library is a style for every stone shape, stone size and ring size (`EternityStyle`; Designs → Bands,
  `lib/eternity.ts`). The worker's `eternity-styles` job converts it with `apps/ring-lab/src/eternityCore.mjs`
  (one stone's section: `eternity.json` + `eternity.b64.txt` in CAD storage); `engine/cadEternity.mjs` lays
  it round any size. Shoppers see finished prongs; weights, prices and the maker pack use the band as cast
  (`finished: false`). The API serves styles at `/builder/eternity/…` (`routes/eternity.ts`) and prices
  `kind: 'eternity'` from the engine's styles or the store's own only. A band file with eternity bands on order cannot be
  removed from the library.

## Commands

```
pnpm install                                  # also generates the Prisma client
pnpm typecheck
pnpm test                                     # unit tests; API integration tests skip without a database
DATABASE_URL=... pnpm --filter @jewelry/db migrate:deploy
TEST_DATABASE_URL=... [TEST_REDIS_URL=...] pnpm test   # full suite, needs a disposable migrated Postgres
pnpm dev:api
php integrations/wordpress/tests/run.php     # plugin smoke test (stand-ins for WordPress, no WP needed)
TEST_DATABASE_URL=... pnpm --filter @jewelry/dashboard test:e2e   # builds the dashboard, drives it in Chromium
pnpm --filter @jewelry/widget test:e2e       # builds the widget and drives it in Chromium (needs Playwright's browser)
pnpm --filter @jewelry/ring-lab test:e2e     # ring and band builders in Chromium
```

New migrations: `prisma migrate dev` needs an interactive terminal; in a non-interactive session
generate SQL with `prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.prisma --script`.

## Things to know

- Wholesale price, supplier name, casting cost and CAD ids must never appear in API responses.
- An item that no markup rule prices is not for sale and must look like it does not exist.
- Vendor integrations were checked against primary sources, not live accounts: Nivoda's published
  examples (bitbucket.org/nivoda/nivoda-api) and its GraphQL API Installation & Setup Guide (v2.0,
  April 2026: `as(token:)`, 50 stones a request and 50,000 a search, 30 s between requests, holds by
  offer id). The feed sync has run against Nivoda's test server (staging, the guide's test account): login,
  `as(token:)`, the range filters and the cents price check all passed, but `total_count` came back as 50
  (one page) for both searches, so paging follows full pages and asks `diamonds_by_query_count` when a total
  is one page. Also checked against the Shopify Admin GraphQL schema and `@shopify/shopify-api`,
  Wix's SDK packages, and WooCommerce's source. None has been run against a real store or account.
- Not established by any source: whether Nivoda's `price` is in cents (assumed; `NIVODA_PRICE_UNIT`).
  Nivoda documents cents for its price *filters* only (the setup guide too). The feed sync refuses to write anything if the
  cheapest stones' per-carat prices are implausible for the configured unit (`assertPlausiblePrices`).
- Billing was checked the same way (Shopify schema, Stripe's `stripe` package) and tested against a
  local stand-in for Stripe, never a real Stripe or Shopify account.
- The WordPress plugin was exercised on a real WordPress 6.4 site, but without WooCommerce installed.
- A stone on a live casting order stays `ON_HOLD` locally. The worker can also place a Nivoda hold
  (`NIVODA_AUTO_HOLD=true`, off by default). Nothing ever buys a stone automatically.
- Beyond the monthly plan the platform charges a fee on each ring-builder sale (`TRANSACTION_FEE_PERCENT`,
  recorded at order intake) and, only when a jeweller sends an order to the platform's foundry, a making
  price locked at order time (metal at the day's price + `MANUFACTURING_MARKUP_PERCENT`). Both are
  `PlatformCharge` rows, billed once by the worker (Shopify usage charges or Stripe invoice items).
- Test files that use the database run one at a time (`fileParallelism: false`) and truncate it first.
- Two Render Blueprints: `render.yaml` is the practice server (free plans, `PRACTICE_SITE`, Meloré);
  `render.live.yaml` is the live server for real stores (paid plans, its own database, no practice store).
  The live server's own address shows Meloré as the owner's demo shop (`SITE_STORE` + `SITE_DEMO`: no orders,
  no payments): start-up's `practice --showcase` makes the store and its rings, priced from the day's metal
  prices and the making markup, with no sample diamonds. Steps for the owner: `docs/live-server.md`. Keep
  their service names apart.
- The Docker image (Render builds it) leaves out most of `apps/ring-lab` (`.dockerignore`): only its
  `package.json`, `configurator/` and `src/` go in. Code the API, worker or dashboard runs must not import
  anything else from it. The dashboard's `next build` type-checks app code only (`tsconfig.build.json`);
  its tests are checked by `pnpm typecheck`.

## Working agreements

- Follow the conventions already present in the repository; keep changes focused and consistent.
- Before changing files, inspect the relevant code and configuration.
- Do not add dependencies, credentials, or generated files unless the task requires them.
- Never commit secrets. Use environment variables for sensitive configuration and document required variable names without including their values.
- Run the available relevant tests, linters, and build checks after changes. If none are configured, say so rather than inventing commands.
- Update the README when setup, usage, or project behavior changes.
