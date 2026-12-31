# Jewelry SaaS Platform

Connects retail jewelers' storefronts (Shopify, WooCommerce, Wix) to virtual
diamond feeds (Nivoda, RapNet) through an embeddable ring builder.

## Layout

```
.
├── apps/
│   ├── api/                    # Fastify storefront API
│   │   ├── src/
│   │   │   ├── server.ts           # Fastify bootstrap, CORS, route registration
│   │   │   ├── config/env.ts
│   │   │   ├── common/             # tenant auth, cache, errors, bundle token
│   │   │   ├── routes/
│   │   │   │   ├── diamonds.ts     # GET  /api/v1/diamonds
│   │   │   │   ├── settings.ts     # GET  /api/v1/settings
│   │   │   │   ├── cart.ts         # POST /api/v1/bundle, /cart-item, /checkout
│   │   │   │   ├── webhooks.ts     # POST /webhooks/:platform/:tenantId
│   │   │   │   ├── shopifyProxy.ts # Shopify App Proxy: ring builder page + API through the proxy
│   │   │   │   ├── widgetAsset.ts  # GET  /widget/jewelry-configurator.js
│   │   │   │   ├── site.ts         # the website's pages, /site/api/v1 (bag checkout), Stripe webhook
│   │   │   │   └── renders.ts      # GET  /renders/* rendered photos, 360° videos, 3D viewer
│   │   │   ├── services/           # bundle resolution, order intake
│   │   │   └── modules/            # dashboard-side features (to come)
│   │   └── test/                   # integration tests (real Postgres)
│   ├── worker/                 # background jobs (one process, or one job per invocation)
│   │   └── src/
│   │       ├── index.ts            # scheduler and `--once <job>` entry point
│   │       └── jobs/
│   │           ├── feedSync.ts     # Nivoda -> DiamondCache, then drops cached searches
│   │           ├── supplierHolds.ts # optional: reserve ordered stones with Nivoda
│   │           ├── cartCleanup.ts  # expires checkout sessions, removes one-off cart products
│   │           ├── cadShop.ts      # library rings in the shop: their 3D and prices
│   │           └── eternityStyles.ts # the eternity builder's styles: the engine's, then the store's own
│   ├── dashboard/              # merchant admin (Next.js App Router)
│   │   ├── src/app/
│   │   │   ├── login/              # sign in with the account's secret key
│   │   │   ├── markup-settings/    # markup by carat tier and stone origin
│   │   │   ├── fulfillment/        # order history, "Fulfill Casting via Platform Foundry"
│   │   │   ├── foundry/            # the Workshop (platform owner only): pieces to make, maker packs, weights
│   │   │   ├── billing/            # subscription status, subscribe, manage
│   │   │   ├── designs/            # design library: upload ring and band .3dm files, duplicate checks
│   │   │   └── api/                # billing (subscribe, portal, webhooks), designs (check, upload, download)
│   │   ├── src/lib/
│   │   │   ├── billing.ts          # Shopify Billing API + Stripe Subscriptions
│   │   │   ├── markup.ts           # matrix <-> MarkupRule rows
│   │   │   ├── fulfillment.ts      # order list, release to the foundry
│   │   │   ├── foundry.ts          # the Workshop: every store's foundry orders, weight check and report
│   │   │   ├── maker.ts            # maker packs: an order's design rebuilt by the engine, sheet and STL
│   │   │   ├── cad.ts              # reads .3dm and STL files: size, metal, stones; ring, band or neither
│   │   │   ├── zip.ts              # unpacks .zip archives of design files (no dependency)
│   │   │   ├── cad-storage.ts      # where design files are kept: a folder or an S3-compatible bucket
│   │   │   ├── designs.ts          # the library: duplicate checks, kinds, listing
│   │   │   ├── shop.ts             # library rings into the shop: suggestions, prices
│   │   │   ├── eternity.ts         # library eternity bands into the eternity builder
│   │   │   └── session.ts          # signed session cookie
│   │   └── test/                   # database-backed tests + browser test
│   ├── ring-lab/               # 3D: ring and band builders, CAD configurator, render studio (see its README)
│   ├── site/                   # the store's own website (Meloré): shop, 3D builders, bag, served by the API
│   │   ├── configurator/ring-builder.html  # engagement ring builder: shape, carat, gem, head, shank, metals
│   │   ├── configurator/band-builder.html  # wedding band pair builder: profile, width, metals, diamonds, engraving
│   │   ├── configurator/eternity-builder.html # eternity bands in the engine's styles and the store's own
│   │   ├── src/eternityCore.mjs    # eternity band .3dm -> one stone's section (a style)
│   │   ├── configurator/engine/            # parametric cuts, heads, shanks and bands; 60 fps stage; prices
│   │   ├── src/convert.mjs         # .3dm -> compressed head/shank meshes, baked occlusion, stone facets
│   │   ├── src/meshData.mjs        # compact mesh format (quantised, meshopt-compressed)
│   │   ├── src/fitCheck.mjs        # which heads fit which shanks
│   │   ├── src/renderMedia.mjs     # render studio: 4 angles + 360° video per metal, shape and colour
│   │   ├── src/renderCatalogue.mjs # headless Chromium: one product image per fitting combination
│   │   ├── viewer/index.html       # three.js viewer: ray-traced stones, photo mode, embed mode
│   │   └── viewer/gallery.html     # render studio page: photos, video and 3D for every choice
│   └── widget/                 # embeddable ring builder (Lit web component)
│       ├── src/
│       │   ├── jewelry-configurator.ts   # <jewelry-configurator>: 3-step wizard in a shadow root
│       │   ├── api.ts                    # typed storefront API client
│       │   └── cart.ts                   # platform detection + native cart push
│       └── test/e2e.mjs                  # browser test on a hostile host page
├── packages/
│   ├── db/                     # Prisma schema, migrations, generated client
│   │   ├── prisma/
│   │   │   ├── schema.prisma
│   │   │   └── migrations/
│   │   └── src/
│   ├── feeds/                  # feed adapters + normaliser
│   │   └── src/
│   │       ├── nivoda/nivodaIngestor.ts     # GraphQL auth, pagination, upsert into DiamondCache
│   │       ├── rapnet/rapnetAdapter.ts      # RapNet JSON / CSV -> NormalizedDiamond
│   │       └── normalizer/                  # shared grading vocabulary + DiamondCache writer
│   ├── platforms/              # storefront connectors: checkout creation, webhook verification
│   │   └── src/{shopify,woocommerce,wix}/ + secretBox.ts (credential encryption)
│   ├── pricing/                # markup engine
│   │   └── src/pricingEngine.ts
│   ├── shared/                 # code used by more than one app
│   │   └── src/
│   │       ├── storefront.ts       # storefront API response types (API and widget both use them)
│   │       └── cache.ts            # Redis / in-memory cache and the inventory epoch
│   └── config/                 # shared tsconfig / lint presets
├── integrations/
│   └── wordpress/
│       ├── jewelry-builder/        # the WordPress / WooCommerce plugin (zip this folder)
│       └── tests/run.php           # plugin smoke test against WordPress stand-ins
├── infra/
│   ├── docker/
│   └── terraform/
├── docs/
│   └── adr/                    # architecture decision records
└── .github/workflows/
```

## Development

```
pnpm install        # also generates the Prisma client
pnpm typecheck
pnpm test           # unit tests; API integration tests are skipped without a database
```

Run the API (see `apps/api/.env.example` for the variables):

```
pnpm --filter @jewelry/db migrate:deploy
pnpm dev:api
```

API integration tests need a disposable, migrated Postgres:

```
DATABASE_URL=$TEST_DATABASE_URL pnpm --filter @jewelry/db migrate:deploy
TEST_DATABASE_URL=postgresql://... TEST_REDIS_URL=redis://... pnpm test
```

## Practice mode

To try everything on your own site before offering it: `pnpm --filter @jewelry/api practice <your site>`
on a database of its own adds a practice store with 51 sample diamonds, a starting markup, keys and
every engagement ring the 3D engine makes: each of its 13 heads on each of its 21 bands, 273 rings
(`apps/api/scripts/practice-rings.ts`; eight keep the names they had before, the others are named
"Head · Band"). They are drawn live (photos, 360° and 3D, with the chosen diamond) and each comes in 14K
white, yellow and rose gold and platinum, and in eight two-tone pairs (the head, which holds the centre
stone, in another metal than the band: a white or platinum head on a yellow or rose band, a yellow or
rose head on a white or platinum band). Prices follow the making price: the engine weighs each ring
(1 ct round, US 6; head and band each in its own metal) at sample metal prices (gold $4,000, platinum
$1,600 an ounce), plus 30%, plus its accent diamonds at $900 a carat. Wedding and eternity bands are not
in the shop; they stay in the band and eternity builders (the eternity builder has the engine's own
styles, see Eternity styles). When the ring builder's designs have changed since the last weighing,
start-up (`--ensure`) weighs all 273 again (about 15 seconds on a laptop, about ten minutes on a server
with a tenth of a processor such as Render's free plan) and writes only what changed, so the shop's
weights, prices and side stones follow on the next deploy. Otherwise it only checks them, in a few seconds:
the database keeps a fingerprint of the designs last weighed (`AppState`: the engine files the weighing
runs, the ring list, the sample prices), and a ring that is missing, or missing a metal, is weighed on its
own. In the Docker image the server answers while this runs (the shop shows the earlier prices until it is
done), and the worker starts after it. The sample diamonds stand in until a
diamond feed brings stones (Nivoda's test account included): while the feed has some, start-up puts the
sample diamonds away. Practice mode refuses to run beside another store, and start-up then carries on
without it. The Docker image (`infra/docker/Dockerfile`) and `render.yaml` start a
practice server with `PRACTICE_SITE` set. Step by step for WordPress:
[docs/practice-wordpress.md](docs/practice-wordpress.md).

## Live server

Real stores use a server of their own, never the practice server: `render.live.yaml` is a second Render
Blueprint with its own database (Basic 256 MB, 5 GB), the API with the worker and the dashboard on paid
Starter plans (they never sleep, so the feed sync keeps going), all in the Virginia region. It has no
practice store (`PRACTICE_SITE` unset); its own address shows the owner's demo shop, Meloré
(`SITE_STORE=melore`, `SITE_DEMO=true`; see the next section). Render generates the secrets
and the Workshop key (`FOUNDRY_KEY`); the Nivoda login and the metal price key are typed in when it is
created, and prices, Stripe and CAD storage on later days (the same value on both services where both
have the setting). Only one server should use a Nivoda login, so it moves off the practice server. Step by
step in plain words: [docs/live-server.md](docs/live-server.md).

## The store's own website

`apps/site` is a complete website for one store (branded Meloré), served by the API at its own address
when `SITE_STORE` names a store or `PRACTICE_SITE` is set: a home page, the shop (the widget edge to edge,
`layout="page"`), the ring builder and band builder on the whole screen, a bag and an order page. The bag
lives in the browser; `POST /site/api/v1/bag/checkout` prices every item again (shop quotes are re-quoted
even when expired, designs are re-priced with the builder engine), records checkout sessions, then sends
the shopper to Stripe Checkout (`STRIPE_SECRET_KEY`; the order is made by the signed webhook
`POST /webhooks/stripe/site`) or, for the practice store without Stripe, places a practice order at once.
A real store without Stripe takes no orders.

A demo shop (`SITE_DEMO=true`) works up to the bag and takes no orders, even on a server whose
`STRIPE_SECRET_KEY` is there for billing; its bag says so. On a server with real stores, start-up then runs
`practice --showcase` (`infra/docker/start.sh`): it makes the `SITE_STORE` store the first time (named
`SITE_BRAND`, no plan to pay, no fee), gives it the practice store's starting markup and its 273 rings,
priced from the day's gold and platinum prices with `MANUFACTURING_MARKUP_PERCENT` and
`ACCENT_DIAMOND_USD_PER_CARAT` (weighed again when those prices or the designs change), and no sample
diamonds: its diamonds come from the feed, like every store's. It prints no keys: the Workshop's Stores page
makes them. Step by step: [docs/melore-site.md](docs/melore-site.md).

## Connecting a store

Checkout and order webhooks need the store's credentials, stored encrypted with
`CREDENTIALS_ENCRYPTION_KEY`. Put them in a JSON file and run:

```
pnpm --filter @jewelry/api set-credentials <tenant-slug> ./secrets.json
```

The command prints the webhook URL to register on the store. `secrets.json` is
`{ "credentials": { ... }, "webhookSecret": "..." }` where:

| Platform | `credentials` | `webhookSecret` | Webhook to register |
|---|---|---|---|
| Shopify | `shopDomain` (`x.myshopify.com`), `accessToken` (Admin API, `write_draft_orders`) | the app's API secret | `orders/paid` |
| WooCommerce | `siteUrl` (https), `consumerKey`, `consumerSecret`, `placeholderProductId` (a hidden "Custom Ring" product) | the secret set on the webhook | Order updated |
| Wix | `apiKey`, `siteId` | the Wix app's public key (PEM) | eCommerce Order Approved |

## Purchase flow

1. `POST /api/v1/bundle` validates and prices a setting + stone and returns a signed quote token.
2. The quote is handed to the store in one of two ways, both recorded as a checkout session:
   - `POST /api/v1/cart-item` (Shopify, WooCommerce) creates a one-off product at the quoted price and
     returns its id; the widget adds it with the store's own cart call.
   - `POST /api/v1/checkout` (any platform) creates the order on the platform and returns the URL where
     the shopper pays.
3. The platform calls `POST /webhooks/:platform/:tenantId` when the order is paid. The order is matched
   to its checkout session and becomes a casting order (job bag); the stone is taken out of stock.
   Orders that arrive underpaid, or for a stone that is no longer available, are created `ON_HOLD`.

For the native cart, Shopify credentials also need `write_products` and `write_publications`. One-off
products are created unlisted and tagged `ring-builder-bundle` (Shopify) or hidden from the catalogue (WooCommerce). The
worker deletes each one an hour after its bundle is ordered, or when its checkout session expires
(7 days).

## Installing on a store

Both routes need the tenant to exist (the Workshop's Stores page adds one) and its platform credentials
stored (see "Connecting a store"),
and the widget built (`pnpm --filter @jewelry/widget build`). The API serves the built script at
`/widget/jewelry-configurator.js`; set `WIDGET_SCRIPT_URL` if you host it on a CDN instead.

### Shopify (App Proxy)

1. In the Shopify app's configuration, add an App proxy: prefix `apps`, a subpath such as
   `ring-builder`, proxy URL `https://<api-host>/shopify/proxy`.
2. Set `SHOPIFY_APP_SECRET` on the API to the app's client secret. (A store-specific secret saved with
   `set-credentials` as `webhookSecret` is accepted too.)
3. The tenant's `platformStoreId` must be the store's `*.myshopify.com` domain.
4. Link to `/apps/ring-builder` from the store's navigation.

The page is returned as Liquid, so Shopify renders it inside the store's theme with no iframe. The
widget calls the API through the same proxy path, so the merchant enters no API key and registers no
domains: Shopify's signature identifies the store.

### WordPress / WooCommerce (plugin)

1. Issue a publishable key and register the site's domain (the Workshop's Stores page does both when it
   adds a store), or: `pnpm --filter @jewelry/api issue-key <tenant-slug> --domain shop.example.com`
2. Zip `integrations/wordpress/jewelry-builder` and upload it under Plugins > Add New, then activate.
3. Under WooCommerce > Jewelry Builder, enter the API address and the publishable key.
4. Put `[jewelry_builder_widget]` on a page. Optional attributes: `go_to_cart="yes"`, `class="..."`.
5. Add the order webhook under WooCommerce > Settings > Advanced > Webhooks (topic "Order updated").

Plugin check without WordPress: `php integrations/wordpress/tests/run.php`.

## Merchant dashboard

```
pnpm --filter @jewelry/dashboard dev      # http://localhost:3100
pnpm --filter @jewelry/dashboard build && pnpm --filter @jewelry/dashboard start
```

See `apps/dashboard/.env.example`. A merchant signs in with their account's secret key, made when the
store is added on the Workshop's Stores page (or `pnpm --filter @jewelry/api issue-key <tenant-slug> --secret`). When it starts, the dashboard notes its
public address in the database (`DASHBOARD_URL`, else the address its host gives it, such as Render's
`RENDER_EXTERNAL_HOSTNAME`; `scripts/note-address.ts`), and the store website's **Merchant** link opens it
unless `MERCHANT_URL` names another web address. Billing's links back to the dashboard (Stripe's return
pages) use the same address, so a dashboard on Render needs no `DASHBOARD_URL` unless it has its own domain.

- **Markup** edits a table of carat tiers by stone origin. Each cell is stored as a pricing rule, so the
  storefront picks the change up within a minute. Until a markup is saved, nothing is for sale. Rules
  created outside this page (by feed, cost band or priority) are left untouched.
- **Orders** lists the rings bought through the store. "Fulfill Casting via Platform Foundry" moves a
  confirmed order into production at the vendor named by `PLATFORM_FOUNDRY_NAME` and starts its first
  production step. Orders on hold show the reason and cannot be sent until that is resolved.
- **Billing** shows the subscription and starts or manages it.
- **Designs** is the store's library of ring and band CAD files (Rhino / MatrixGold `.3dm`). See below.

### The Workshop (the platform owner only)

The platform owner signs in with `FOUNDRY_KEY` (24+ random characters) in the same sign-in box and
lands on the Workshop (`/foundry`), which stores never see. A key that is unset or too short leaves
the Workshop switched off, and the sign-in page says which when a key that is not a store's is typed:

- **Pieces to make**: every order any store sent to the platform's foundry (`PLATFORM_FOUNDRY_NAME`),
  with its store, metal, size, the grams its making price was worked out from and its status.
- **Maker pack** for each piece drawn by the engine (builder designs, and catalogue settings drawn from a
  design, rebuilt with the order's own stone, metal and size): a printable measurement sheet (size,
  band widths and thicknesses, head, prongs, height, every stone by size, grams per part) and the
  engine's exact model as binary STL, metal and stones (`/api/foundry/<order>/metal.stl`,
  `stones.stl`). Library rings offer their own CAD file instead. Made by `apps/ring-lab/configurator/
  engine/maker.mjs` from `BUILDER_DIR`. Stores never get the files, so designs stay with the platform.
- **Weight check**: the model maker's CAD grams and the casting's grams are written down per order
  (`CastingOrder.cadGrams`, `castGrams`, `weighedAt`); the front page shows the average difference from
  the priced grams, overall and by style, to tell whether the making markup needs to rise.
- **Stores** (`/foundry/stores`, `src/lib/stores.ts`): every real store with its shop, plan and fee, and
  **Add a store**: name, kind of shop (Shopify, WooCommerce, Wix or its own website), its address and,
  optionally, its own fee on each sale (blank: `TRANSACTION_FEE_PERCENT`). The store starts on a free
  trial (`TRIALING`) with its web addresses (both spellings, with and without `www.`) and two keys shown
  once: a sign-in key (`sk_live_…`, for its dashboard) and a website key (`pk_live_…`, for its ring
  builder; none for Shopify, which goes through the app proxy). The page then lists the store's next steps,
  with the dashboard's address and the API's (which the API notes in `AppState` when it starts, from
  Render's `RENDER_EXTERNAL_URL`). Each store's page replaces a lost key (the old one stops working) and
  adds web addresses. On the practice server (a database holding the practice store) these pages refuse:
  the practice store's start-up will not run beside a real store.

The engine's grams for every piece, with a making-price calculator, come from
`pnpm --filter @jewelry/ring-lab weights` (see the ring lab's README).

### Design library

The Designs page takes many design files at once: Rhino / MatrixGold `.3dm`, STL, and `.zip` archives
of them (unpacked on upload; other files inside, such as photos, are left out). They can be chosen one by
one, as a whole folder with its sub-folders, or dropped onto the page. The store says whether they are
rings, bands or mixed. Each file is checked before it is kept (`src/lib/designs.ts`):

| Check | How | What happens |
| --- | --- | --- |
| The same file again | SHA-256 of the bytes. The page hashes files in the browser and asks first, so known files are not even sent; the same file twice in one upload is sent once. | Nothing new is saved ("Already in your library"). |
| Not a readable file | rhino3dm or the STL reader cannot open it, or it has no metal | Recorded under Skipped, not kept. |
| Not a ring or band | The metal must be 14.5–40 mm across and open in the middle (a finger hole) | Recorded under Skipped, not kept. |
| The same design re-saved, renamed or copied (same format) | `.3dm`: same stones, same size to 0.25 mm, same stone sizes to 0.1 mm, same metal volume to 1.5%. STL: as below. | Recorded as a duplicate of the kept file, not kept. Another ring size or centre stone is a different design. |
| The same design in the other format | Metal volume to 1%, surface to 3%, and spread across the ring (radius of gyration) to 1.5%: all the same however the file is turned | Kept with the design ("Also as STL"); a `.3dm` becomes the design's main file, since it knows the stones. |
| Ring or band | A ring has a centre stone (3 mm or more, a quarter larger than the rest, or 5 mm and up among at most five stones), a head rising 3 mm or more above the band, or a top at least 2.2 times wider than its back (a signet's face); a band has none | Uploaded as one and read as the other: kept under "Need a look", with "It's a ring" / "It's a band" buttons. |

Shapes are measured in the piece's own principal axes, so an STL saved tilted for 3D printing reads the
same as the upright `.3dm`. MatrixGold's layer names are used when present (metal on "Metal…", stones on
"Gem…"; hidden layers are skipped). Only solids count as metal (no dimensions, curves or flat helper
surfaces); when the Metal layers do not make a ring, every solid outside the Gem layers is tried, since
some designers leave the ring on "Default". An STL has no layers, units or stones: it is taken to be in
millimetres (inches or centimetres when that would make a ring of it), and only its shape tells a ring
from a band. Files saved without render meshes still get sizes and stones, but no finger-hole check and
no metal volume. Deciding what a file is next to the library and saving it run one at a time per store
(a Postgres advisory lock), so two copies uploaded at the same moment cannot both be kept. A name's
trailing format word ("Oval Ring 3DM", "Oval Ring STL") is dropped, and an archive's own top folder is
not repeated in the design's folder.

For big collections (a Google Drive folder synced by Drive for desktop, say), the same checks run from
the command line: `pnpm --filter @jewelry/dashboard designs:import --store <slug> [--kind RING|BAND|AUTO]
<folder>`, with the dashboard's `DATABASE_URL` and CAD storage settings. It takes `.3dm`, STL and `.zip`
files. Without `--kind`, files under a top folder named "Rings" are uploaded as rings and under "Bands" as
bands; sub-folders are kept. `.rar` archives are not read: unpack them first.

Files are kept in CAD storage, never in the database or in API responses: `CAD_STORAGE=disk` (a folder,
`CAD_LIBRARY_DIR`, which needs a disk that survives restarts) or `CAD_STORAGE=s3` with any
S3-compatible private bucket (Cloudflare R2, Backblaze B2, Amazon S3): `CAD_S3_ENDPOINT`,
`CAD_S3_BUCKET`, `CAD_S3_REGION` (default `auto`), `CAD_S3_ACCESS_KEY_ID`, `CAD_S3_SECRET_ACCESS_KEY`.
Render's free plan has no lasting disk, so use a bucket there. Requests are signed in
`cad-storage.ts` (checked against Amazon's published Signature Version 4 example), not tried against a
real bucket.

### From the library to the shop

The Rings tab of the Designs page puts library rings in the ring builder with one press. Each ring that
fits gets a suggestion worked out from its file (`src/lib/shop.ts`), and is ticked unless it looks like
a one-off:

| | From |
| --- | --- |
| Name | The file name, tidied ("OVAL HALO RING 3DM FINALIZE" → "Oval Halo Ring") |
| Style | Its folder (Halo, Solitaire, Three-Stone…), else its name, else its stones |
| Diamond | The centre stone's cut (the stone's block name, else the file name, else its outline) and a carat range: a weight written in the name ("1.5CT") ±15%, else the seat's size by the usual rule of thumb ±20% |
| Metals and price | Its metal volume × each alloy's density (14K, 18K white/yellow/rose, platinum), priced as the metal at the day's price + `MANUFACTURING_MARKUP_PERCENT`, plus accent diamonds at `ACCENT_DIAMOND_USD_PER_CARAT` when set. The store's markup rules then make the shop price. |
| Not ticked | Names with "name", "custom", "championship", "initial"…, and centre stones over 6 ct |

Only rings with a seat for a centre diamond fit: a `.3dm` with its metal on MatrixGold's Metal layers and
saved render meshes. Bands, signets and STL-only designs stay in the library (the shop has no page for
ready-made rings yet); "Need a look" files are settled first. A ring added becomes a shop setting
(`VirtualSetting` with `cadId` = the library file, `design: { cad: { version } }`, see
`packages/shared/src/libraryDesign.ts`) and waits for its 3D: the worker's cad-shop job converts its
`.3dm` with the ring lab's converter (`apps/ring-lab/src/convertCore.mjs`) into CAD storage beside the
file, about 2 seconds a ring, and marks it ready. The API then lists it, with `live.design.cadUrl`
pointing at `/builder/cad/<setting>/<version>/` (the converted files only; never the CAD file or its
id), and the viewer draws its photos, 360° and 3D from it, the customer's diamond in the ring's own seat.
The same job reprices library rings after each metal price update and adds metals whose price arrived
later. "Take out of the shop" switches a setting off (it is never deleted: orders may point at it).

The API and the worker need the same CAD storage settings as the dashboard (`render.yaml` copies them;
`render.live.yaml` asks for them on both). Until they are filled in, the API and the worker run without CAD
storage and say so once in the log (`cadStorageIfSet`); library rings wait for their 3D.

### Eternity styles

The eternity builder makes each style with any stone shape (round, oval, cushion, emerald, princess,
radiant, asscher, pear, marquise, heart, baguette, trillion), any stone size and any ring size.

- **The engine's own styles.** Every store has eleven, made from measurements with no files at all
  (`apps/ring-lab/configurator/engine/eternityStyles.mjs`): **Classic two-prong** (round stones on
  rounded seats, two prongs shared by every two stones), **Shared prong** (cushion stones on tall shared
  prongs over an open gallery), **Three-prong heart** (three prongs to each stone, one at its point and
  two at its top), and eight drawn from a designer's file of round settings: **Basket** (two tall prongs
  between stones, cone seats), **Single prong** (one prong between stones, cup seats), **Bar** (an arched
  bar across the band between stones), **U-prong** (a wire dipping under each stone, rising to a prong
  between stones), **Box** (each stone in an open box held at its corners), **U-cut** (stones sunk into
  the band on small claws, U cuts in its sides), **Bead channel** (stones between raised edges, two beads
  between stones) and **Bezel** (a rim round each stone, rims joined). Each was measured once from a
  designer's band; the numbers in the file are in proportion to the stone, so any shape and size gets
  the same look. For each band the engine makes
  one stone's share of the metal (seats, rails, bridges, prongs) at exactly the chosen stone and ring
  size and hands it to `engine/cadEternity.mjs`, which lays it round the finger. Shoppers see finished
  prongs; the maker pack and the weight use the band as cast (`finished: false`). Overlapping metal (a
  prong through a rail, neighbouring seats meeting) is weighed once, so the grams are the band's real
  weight and the making price follows from them. The classic two-prong in 3.9 mm round stones, US 6 (EU 52),
  14K gold weighs about 3.1 g. The API knows the same list (`BUILT_IN_ETERNITY_STYLES` in
  `apps/api/src/services/eternityStyles.ts`; its test checks the two agree).

A store may also make its own styles from eternity band files in its design library. This is
optional: one file gives a whole style, so a designer never sends a file per shape or size.

- **Adding a style.** On the Bands tab of the Designs page, "Use in the eternity builder" on a band's
  `.3dm` (`src/lib/eternity.ts`). It needs stones all the way round (6 or more) and the `.3dm`: an STL
  does not say which parts are stones. The style is named like a shop ring ("3.9MM RD ETERNITY BAND
  3DM" → "3.9mm Rd Eternity Band") and can be renamed there; that is the name shoppers see.
- **Preparing it.** The worker's eternity-styles job (`apps/worker/src/jobs/eternityStyles.ts`) reads
  the file once with the ring lab's converter (`apps/ring-lab/src/eternityCore.mjs`): it checks that
  the stones are one size, evenly spaced all the way round, with a crown and a pavilion, and keeps one
  stone's section of the band (its metal pieces, prongs and seat) as `eternity.json` and
  `eternity.b64.txt` in CAD storage beside the file. A file that is not a whole, even eternity band
  shows why in plain words ("Could not be used: only 4 stones…"); "Try again" converts it again.
- **Building a band.** `engine/cadEternity.mjs` lays that section round the chosen ring size as often
  as the chosen stones fit (bigger stones or a smaller finger: fewer stones), reshapes each seat and
  its prongs to the chosen shape and size, and bends the metal round the finger. Shoppers see the
  prongs finished (shortened and rounded over the stones). The Workshop's maker pack and the weight
  (and so the making price) use the band as cast: prongs at full length, for the setter to cut. When
  every piece of the file is closed, overlapping metal is weighed once, as for the engine's styles;
  otherwise the pieces' weights are added up.
- **In a store.** The API lists the engine's styles and then a store's ready ones at `GET
  /builder/eternity/styles?key=<publishable key>` (secret keys are refused) and on the store website at
  `/site/api/v1/eternity-styles`, and serves each of the store's styles' two files at
  `/builder/eternity/<style>/<version>/` (never the CAD file or its id). Prices are worked out on the
  server with the same engine (`kind: 'eternity'` in `services/customDesign.ts`): the engine's styles,
  or the store's own from the same files; no other store's style can be bought. The WordPress shortcode is
  `[jewelry_eternity_builder]`; Meloré's page is `/eternity-builder`.
- **Taking a style out** switches it off (orders may point at it). A band file that an eternity band
  on order is made from cannot be removed from the library: the Workshop makes the band from it.

### Billing setup

One plan, billed monthly. The provider follows the store's platform:

| Store | Billed through | To configure |
|---|---|---|
| Shopify | Shopify Billing API (appears on the merchant's Shopify invoice) | `SHOPIFY_APP_SECRET`; subscribe the app to the `app_subscriptions/update` webhook at `<dashboard>/api/billing/shopify/webhook`. Set `SHOPIFY_BILLING_TEST=true` on development stores. |
| WooCommerce, Wix, custom | Stripe Subscriptions | `STRIPE_SECRET_KEY`, `STRIPE_PRICE_ID` (a recurring monthly Price), `STRIPE_WEBHOOK_SECRET`; add a webhook endpoint at `<dashboard>/api/billing/stripe/webhook` for `checkout.session.completed`, `customer.subscription.*`, `invoice.paid` and `invoice.payment_failed`. |

The Shopify price comes from `BILLING_PRICE_USD`; the Stripe price is whatever the Stripe Price says, so
keep the two equal. Webhooks keep `Tenant.subscriptionStatus` current, and the storefront API serves
only tenants that are active or trialing: a failed payment switches the store's ring builder off, and a
successful one switches it back on.

### Fees on sales and made-to-order work

Beyond the monthly plan, the platform charges each store:

- **A fee on every sale made through the ring builder** (required): `TRANSACTION_FEE_PERCENT` of what the
  shopper paid, 3 by default (`Tenant.transactionFeePercent` overrides it per store; the practice store's
  is 0). Order intake (`apps/api/src/services/orderIntake.ts`) records it as a `PlatformCharge` with the
  job bag, in the same transaction, so a repeated webhook never charges twice. Only sales the API sees
  are charged: the store's other sales are not.
- **Made-to-order work** (optional): each order gets a quote when it arrives
  (`CastingOrder.manufacturingQuote`, `apps/api/src/services/manufacturing.ts`): the pure metal in the
  piece (the 3D engine's grams for designs and settings drawn from a design, weighed with the order's
  stone and size, a two-tone ring's head and band each in its own metal; else the variant's
  `metalWeightGrams`; 14K is 58.5% gold, 18K 75%, platinum 95%) at the day's price, plus
  `MANUFACTURING_MARKUP_PERCENT` (30 by default), which covers the work. The price is locked when the
  order arrives. It is charged only when the jeweller sends the order to the platform's foundry
  ("Fulfill Casting via Platform Foundry"), which shows it first. Stones are not included.
- **Metal prices** come from the worker's `metal-prices` job, daily (see below). Without a price from the
  last four days an order gets no quote and the workshop prices it by hand.

The worker's `platform-charges` job bills each charge once (its id is the idempotency key):

| Store | How |
|---|---|
| Shopify | A usage charge (`appUsageRecordCreate`) on the usage line of the store's app subscription, which now has two lines: the monthly price and usage up to `SHOPIFY_USAGE_CAP_USD` (2000 by default) in 30 days. Subscriptions approved before this have no usage line: the Billing page asks the merchant to approve again, and charges wait until then. Usage charges are in USD. |
| WooCommerce, Wix, custom | A Stripe invoice item on the store's customer; Stripe adds pending items to the next subscription invoice. Needs `STRIPE_SECRET_KEY` on the worker. |

A store that cannot be billed yet (not subscribed, usage not approved) is tried again on each run; other
errors are retried, then the charge is marked `FAILED` with the reason. The Billing page lists this
month's charges and their status. Checked against Stripe's and Shopify's published APIs and tested with
stand-ins, not with real accounts.

Tests: `TEST_DATABASE_URL=... pnpm test` covers billing, fees, markup, fulfilment and the design library
(with small `.3dm`, STL and `.zip` files made by `test/cad-fixtures.ts`);
`TEST_DATABASE_URL=... pnpm --filter @jewelry/dashboard test:e2e` drives the built app in a browser.

## Background worker

```
pnpm --filter @jewelry/worker start                 # runs every job on its interval
pnpm --filter @jewelry/worker job feed-sync         # or run one job once and exit
pnpm --filter @jewelry/worker job supplier-holds
pnpm --filter @jewelry/worker job cart-cleanup
pnpm --filter @jewelry/worker job metal-prices
pnpm --filter @jewelry/worker job platform-charges
pnpm --filter @jewelry/worker job cad-shop
pnpm --filter @jewelry/worker job eternity-styles
```

See `apps/worker/.env.example`. Give it the same `REDIS_URL` and `CREDENTIALS_ENCRYPTION_KEY` as the API.
In the Docker image the worker starts beside the API (`infra/docker/start.sh`; `RUN_WORKER=false` turns
that off), so a single Render service runs both. The API starts first; with `PRACTICE_SITE` set, the worker
waits until the practice store's start-up has weighed its rings, so the two never run heavy work together.

- **feed-sync** needs `NIVODA_USERNAME` and `NIVODA_PASSWORD` and is skipped without them. It upserts
  the feed, marks stones that left the feed unavailable (only after a complete run), keeps stones that
  are on a live order on hold whatever the feed says, and drops the API's cached searches. It follows
  Nivoda's *GraphQL API Installation & Setup Guide* (v2.0, April 2026):
  - It waits `NIVODA_REQUEST_GAP_SECONDS` (default 30, as Nivoda asks) between requests. Every
    Nivoda request from the worker counts, holds included. That is about 6,000 stones an hour.
  - It fetches only stones for sale now (`availability: AVAILABLE`, `hide_memo`) within the builder's
    range (`DEFAULT_NIVODA_RANGE`: 0.30–20 ct, D–J, FL–SI2, GIA or IGI, with a photo).
  - A search returns at most 50,000 stones, so a carat range with more is split in two until each part
    fits. The log gives each part's count and how long it will take.
  - A whole run takes days, so it notes how far it got after every page (`AppState`, key
    `feed-sync:nivoda`). A run cut short by a restart, a deploy or a server put to sleep carries on from
    there, under the same run, so its end still withdraws only stones it never saw. A run started more
    than a week ago (or over other filters) starts over.
  - `NIVODA_ENDPOINT` points it at Nivoda's test server
    (`https://intg-customer-staging.nivodaapi.net/api/diamonds`, test account in the guide, §3.1).
  - Steps in plain words: `docs/melore-site.md` (Connect Nivoda's diamonds).
- **supplier-holds** asks Nivoda to hold the centre stone of each newly confirmed order, so it cannot be
  sold elsewhere while the order is processed. It runs only when `NIVODA_AUTO_HOLD=true`. Nivoda holds a
  stone by its current offer id, so the job looks the stone up first (`get_diamond_by_id`). A stone
  that is gone or no longer for sale counts as declined. A hold is a reservation, not a purchase; if
  Nivoda declines, the order is put on hold for review.
- **cart-cleanup** marks unpaid checkout sessions past their expiry as expired and removes one-off
  cart products from stores.
- **metal-prices** saves the day's gold, platinum, palladium and silver prices (USD per troy ounce) from
  `METAL_PRICE_PROVIDER`: `metalpriceapi` or `goldapi` (with `METAL_PRICE_API_KEY`; both written from the
  services' published descriptions, not tried with a real account), or `manual`
  (`METAL_PRICES_USD_PER_OUNCE`). Without the key the job is skipped and says so in the log; the other jobs
  still run. A price outside a plausible range is refused. Daily by default, and a
  price service is asked at most every 20 hours however often the worker starts (a server that sleeps
  when idle starts it many times a day), so a free plan's monthly requests last: `metalpriceapi` takes
  one request a day, `goldapi` four (one per metal).
- **platform-charges** bills fees on sales and made-to-order work (see Billing setup).
- **cad-shop** (every minute) prepares the 3D of rings added to the shop from the design library and
  keeps their prices on the metal price (see From the library to the shop).
- **eternity-styles** (every minute) prepares eternity band files chosen for the eternity builder
  (see Eternity styles).

## Embedding the ring builder

Build once (`pnpm --filter @jewelry/widget build`) and host `apps/widget/dist/jewelry-configurator.js`.
A store then adds:

```html
<script src="https://cdn.example.com/jewelry-configurator.js" defer></script>
<jewelry-configurator api-base="https://api.example.com" api-key="pk_live_..."></jewelry-configurator>
```

The page's hostname must be one of the tenant's registered domains. `api-base` can instead be a store's
own proxy path (for example `/apps/ring-builder` on Shopify), in which case no key is needed. Optional attributes: `platform`
(`shopify`, `woocommerce` or `auto`), `locale`, and `go-to-cart` to redirect to the cart after adding.

"Add to Cart" uses the store's native cart on Shopify (`/cart/add.js`) and WooCommerce
(`?wc-ajax=add_to_cart`), and falls back to a hosted checkout everywhere else or if the native call fails.

The widget renders in a shadow root, so store CSS cannot restyle it. Stores theme it with CSS custom
properties: `--jc-accent`, `--jc-on-accent`, `--jc-highlight` (selected items and fine detail),
`--jc-bg`, `--jc-surface`, `--jc-text`, `--jc-muted`, `--jc-border`, `--jc-radius`, `--jc-font`, and
`--jc-font-display` for headings and prices (a store's own web font works here).

Where a setting or diamond has no photo, the widget draws one: the diamond's cut, and the ring in the
chosen metal with the chosen stone set in it. Real photos always take precedence.

### Ring builder and band builder

`apps/ring-lab/configurator` has two live 3D builders that make every part from measurements, so any
choice fits any other without CAD files (see the ring lab's README):

- **Ring builder** (`ring-builder.html`): 10 centre-stone shapes, carat 0.5–3, 13 gems, 13 heads (halo,
  double halo, 4 and 6 prong, compass, double prong, claw, hidden and secret halos, bezels, tulip, three
  stone), 21 shanks (pavé, tapered, knife edge, bold, cathedral, twist, braided, channel…),
  separate head and shank metals, accent stones and ring size. It shows total carats and grams of metal
  and prices them with a breakdown. Three-stone side stones always touch the centre stone (leant, they push
  in towards it) and lean only as far as they can without meeting the band: the engine works out that
  steepest angle for each design (`specs.sides.maxAngle`, 28° for a 1 ct round with round sides,
  from about 20° to 50° in all) and the angle slider stops there.
- **Band builder** (`band-builder.html`): one band, every option on one scrolling page: profile, width,
  thickness, shape and size; metals (two-tone layouts) and finishes (polished, satin, matte, hammered);
  diamonds; engraving inside, shown in 3D. It opens on a plain polished 4 mm comfort band in 14K yellow
  gold.
- **Eternity builder** (`eternity-builder.html`): the engine's three eternity band styles and any of the
  store's own (see Eternity styles; `?styles=<url>` lists the store's) in any stone shape, stone size
  (and, for long shapes, along or across the band), ring size, metal and stone colour. It shows the number of
  stones, total carats and grams. Prices come from `engine/pricing.mjs` like the other builders.

All three offer US ring sizes in quarter steps (ring builder 3–11, bands 3–13; the shop's widget too).
Bands and eternity bands are made to the size's inside circumference in mm (the engine's `size`, an EU
size to a tenth: `usToEu` / `euToUs` in `engine/materials.mjs`); orders and maker packs show the US size.

Both keep the design in the link (share), work embedded (`?embed`), and hand the design, specs and price
to the store page with a `ring-builder:add-to-cart` / `band-builder:add-to-cart` event (and
`postMessage` when framed; the band builder says which `rings` to buy, the pair or one). Prices come
from a price list in `engine/pricing.mjs`.

In a store:
- **Pages.** The API serves the builders at `/builder/ring-builder.html`, `/builder/band-builder.html`
  and `/builder/eternity-builder.html` (from `BUILDER_DIR`, default `apps/ring-lab/configurator`). The
  WordPress plugin frames them with `[jewelry_ring_builder]`, `[jewelry_band_builder]` and
  `[jewelry_eternity_builder]`.
- **Adding to the cart.** On "Add to cart" the plugin's page script sends the design to
  `POST /api/v1/custom/cart-item` (`{ kind: 'ring' | 'band' | 'eternity', design }`). The API builds and prices the
  design itself with the same engine (`services/customDesign.ts`); the browser's price is never read.
  It records a checkout session and creates a hidden one-off product at that price. The script then
  adds the product to WooCommerce's cart and reports back to the builder.
- **When it's paid.** The order webhook turns each design into a casting order. The order has no
  catalogue setting: `customDesign` holds the design, specs and price lines, and the dashboard lists
  the order by its title.

### Photos, 360° and 3D drawn live

A setting with a `design` (the engine's head, shank, shape and carat; `VirtualSetting.design`) needs no
rendered media. `GET /api/v1/settings` returns `live` (`viewerUrl`, the API's `/builder/viewer.html`, and
the design), and the widget draws everything in the shopper's browser with the ring builder's engine:

- One hidden frame of `viewer.html?studio` per page answers `studio:render` messages with JPEG photos
  (`apps/widget/src/studio.ts`). The widget asks for what is on screen, in order, and keeps the photos.
- **Settings step.** The cards show each setting with the chosen centre stone shape (the "Centre stone"
  bar), 60 at a time ("Show more settings"); only the cards on or near the screen are drawn. A card
  opens the setting's page: photos (lying down, angled, front, side), the 360° and live 3D, its shapes,
  centre stone sizes (0.5 to 5 ct, within the setting's range) and metals, each of which redraws the
  photos, then the setting price and its details. The shape chosen there starts the diamond search, and
  so does a size: stones within about 15% of it. The practice rings take 0.5 to 20 ct stones
  (`MAX_CENTRE_CARAT`); their price is weighed with a 1 ct stone, the making price with the chosen one.
- **Diamonds step.** The carat slider moves in steps (0.05–0.1 ct below 2 ct, 0.25 ct to 4 ct, then
  wider, up to 30 ct), from the setting's smallest to its largest stone. Each diamond opens its own page
  before it is chosen: the supplier's 360° video, its photo, its grading report (the grades as on
  the report, depth and table included, and a link to the lab's own report when the feed gives one) and
  the ring drawn with it. "Choose this diamond" there opens the review.
- **Diamond videos** (`apps/widget/src/stoneVideo.ts`). Video files play in the page, muted, looping,
  so that phones start them by themselves; Nivoda's own MP4s (on `nivoda-inhousemedia` S3) have no file
  ending and count as files (if one will not play, it is shown as a player). Other sites' players are
  framed, sandboxed, with a link to open them in a tab: drawn 500 to 700 px square (Nivoda's players are
  500 × 500 unless asked otherwise; loupe360's are at most 700) and scaled to the frame, so they fit a
  phone. loupe360 links (`…/video/500/500`) get the frame's size and `/autoplay` (loupe360's own route
  `/video/:width/:height/:autoplay`). Its "Stone not Found" page means loupe360's lookup of the stone's
  certificate at Nivoda came back empty; the shop passes Nivoda's links on unchanged.
- **Two-tone metals.** A variant can have a head in another metal than its band
  (`VirtualSettingVariant.headMetal`; null when the ring is all one metal, `metal` is then the band's).
  The setting's page shows these under "Two-tone", each tile split corner to corner by a slender line,
  the head's metal above and the band's below. The order keeps both (`CastingOrder.headMetal`), the cart
  line reads "14K Yellow Gold (14K White Gold head)", and the maker pack builds the head in its metal.
- **Review step.** The same gallery with the chosen diamond's shape and carat, in the chosen metal.
  On the store's own website the bag keeps a small copy of the photo.
- The 360° and 3D frame `viewer.html?embed&design=…&metal=…&shape=…&carat=…` (`&headMetal=…` for a
  two-tone ring, `&pose=flat&rotate=1&still` for the 360°). three.js comes from jsDelivr, as for the builders.
- The shop's card picture and the first photo show the ring lying on its side with its stone level, facing
  the camera from a little above the table, the band curving away behind it, as jewellers photograph rings
  (the 360° shows the ring resting on band and head, turning). Only the 360° turns by itself: the
  3D and every builder stay still until the shopper turns the ring (the builders keep a "Turn
  automatically" switch, off at the start).

The practice store's designs are drawn this way. Every centre stone shape the shop sells is cut by
the engine, the heart included (its two halves are mirror images, so the stone shader follows light
across the middle into the other half); a shape it does not cut would be shown with the design's own.

### Rendered photos, 360° video and 3D

A setting can be rendered with `apps/ring-lab` (see its README), from the jeweller's CAD files or
from a design made from measurements: photos from four angles (angled, front, side, top) and a
360° turntable video on white, for every metal, centre-stone shape and diamond colour, plus a live
3D viewer. Photos, video and 3D all come from the ring builder's engine, so they match the 3D
builders. The API serves a folder of
render collections (`RENDERS_DIR`, at `/renders/`, or from a CDN with `RENDERS_PUBLIC_URL`; with only the
URL set, it reads the manifests from there, kept for five minutes), and a
setting points at its renders with `renderKey` (`"<collection>/<combo>"`).

- A collection holds `media/` (manifest, photos, videos), `viewer.html` with its engine (`engine/*.mjs`)
  and, for CAD rings, `rings.json` and `rings.b64.txt`.
- `GET /api/v1/settings` then returns `renders` (`baseUrl`, `combo`, `viewerUrl`) for the setting, and
  fills variants that have no photos of their own with the rendered ones (platinum and palladium use
  the white-metal renders).
- In the review step the widget shows the photos for the chosen metal and diamond shape, thumbnails
  for the four angles, the 360° video (H.264 MP4, loaded only when opened) and the live 3D view.
  Shapes that were not rendered fall back to the setting's own shape, with a caption saying so.
  If the collection's manifest cannot be loaded (it is tried again the next time the review opens),
  the same thumbnails are made from the variant's own photos, its 360° and the 3D viewer. Settings
  without renders get that gallery too when they have more than one photo or a 360°.
- `/renders/` answers byte-range requests, which Safari needs to play video.

It fires `jc-added-to-cart`, `jc-checkout` and `jc-error` on the element, and
`jewelry-configurator:cart-updated` on `document` so a theme can refresh its cart drawer.

Local demo: `pnpm --filter @jewelry/widget dev`, then open `/?api=http://localhost:4000&key=pk_...` with
the demo origin listed in the API's `CORS_DEV_ORIGINS`. Browser test: `pnpm --filter @jewelry/widget test:e2e`.

## Working with Claude Code

Open this repository in Claude Code. Claude Code reads the root `CLAUDE.md` for project-specific guidance.
