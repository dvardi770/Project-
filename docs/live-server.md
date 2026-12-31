# The live server, for real stores

The practice server (`render.yaml`) runs Meloré, the practice shop. Real stores use a second server of
their own: `render.live.yaml`. It has its own database, so practice orders and bills never sit beside a
real store's, and it is on Render's paid plans, so it never falls asleep and the diamond download keeps
going. It has no practice store: each real store shows the builders on its own site. Its own address shows
Meloré as your demo shop for stores you talk to (see "Meloré, your demo shop" below).

| On Render | What it is | Plan |
|---|---|---|
| `ring-builder-live-api` | The ring builders, the diamond feed and the background jobs (metal prices, billing) | Starter |
| `ring-builder-live-dashboard` | The stores' dashboard and your Workshop | Starter |
| `ring-builder-live-db` | The database, with 5 GB of storage (it can grow later, never shrink) | Basic 256 MB |

Render may add a few letters to each name to keep it apart from others in your account (yours ends in
`-e48s`, such as `ring-builder-live-api-e48s`).

All three are in Render's Virginia region, the closest to New York. Render shows the monthly price of each
before you confirm; at the time of writing that was about $7 for each server and about $6 for the database,
plus storage.

## Before you start

- Your Nivoda email and password. You type them straight into Render: never into a chat, an email or a file.
- Your metal price key. It is on the practice server: Render → `ring-builder-api` → Environment →
  `METAL_PRICE_API_KEY`. The same key works for both servers.

## Create it (about 30 minutes, most of it waiting)

1. In Render, press **New**, then **Blueprint**.
2. Choose this repository and the `main` branch.
3. Name it, for example "Live server". Where Render asks for the Blueprint file's path (it shows
   `render.yaml`), type `render.live.yaml`.
4. Render lists the three things above and asks for the settings it cannot make up. Under
   `ring-builder-live-api`, fill in:
   - `NIVODA_USERNAME` and `NIVODA_PASSWORD`: your Nivoda email and password.
   - `METAL_PRICE_API_KEY`: the key from the practice server.

   Leave every other box empty. They are filled in on later days: prices, Stripe, design storage.
5. Press the button to create it (**Deploy Blueprint**). Render asks for a card for the paid plans.
6. Wait until both services say **Live**: the first build takes about 10 to 15 minutes.

## Check it worked

- Open `ring-builder-live-api`'s address with `/healthz` at the end. It shows `{"status":"ok"}`.
- Open `ring-builder-live-dashboard`'s address. It shows the sign-in page.
- In `ring-builder-live-api` → **Logs**, lines starting `[feed-sync]` show Nivoda's diamonds coming in.
  The first full download takes a few days, about 6,000 stones an hour.
- Your Workshop key: `ring-builder-live-dashboard` → **Environment** → `FOUNDRY_KEY`. Render made it up.
  Copy it into your password manager and sign in to the dashboard with it: the Workshop opens.

## Then move Nivoda off the practice server

Nivoda asks for 30 seconds between requests from one account, so only one server should use your login.
On the practice server, `ring-builder-api` → **Environment**: delete `NIVODA_USERNAME` and
`NIVODA_PASSWORD` and save. Meloré keeps the diamonds it already has; they just stop being updated.

## Add a store

In the Workshop, open **Stores**, then **Add a store**. Write the store's name, choose where their shop
runs (Shopify, WooCommerce, Wix or their own website), and type their web address (for Shopify, the one
ending in `.myshopify.com`). Leave the fee empty for your usual fee, or write a different one for this
store. The page then shows two keys, once only:

- the **sign-in key**, for their dashboard. Give it to them in person, by phone or with your password
  manager's sharing, never by plain email;
- the **website key**, for the ring builder on their website (Shopify stores get none: theirs goes through
  your Shopify app).

Below the keys it lists what happens next. A lost key is never shown again: on the store's page, make a
new one, and the old one stops working. The practice server's Workshop refuses to add stores, because
Meloré cannot run beside a real store.

## Meloré, your demo shop

The API's own address (`ring-builder-live-api`'s, such as `https://ring-builder-live-api-e48s.onrender.com`)
shows Meloré: the home page, the shop and the three builders, with the same rings as the practice shop.
Here they are priced the real way: the metal at the day's price plus your making markup, accent diamonds
at your price a carat, then Meloré's markup on top (diamonds +50/40/30 % natural and +100/90/80 % lab-grown
by size, rings +100 %). Its diamonds are Nivoda's, the same list every store sees, so they appear once the
feed brings them in.

Shoppers can do everything except buy: the bag says it is a demo shop, and no order is taken or paid,
even though this server holds your Stripe key for billing. Meloré is set up by itself when the server
starts. It shows in the Workshop's Stores list; to sign in to its dashboard (to show a store the merchant
side), open it there and make a sign-in key. To stop showing it, delete `SITE_STORE` from
`render.live.yaml`.

## Later days

Each setting below goes on both services where it says so, with the same value on each.

| Day's task | Setting | Where |
|---|---|---|
| Your prices | `TRANSACTION_FEE_PERCENT`, `MANUFACTURING_MARKUP_PERCENT`, `ACCENT_DIAMOND_USD_PER_CARAT` | both |
| | `BILLING_PRICE_USD` (Shopify stores' monthly price; keep it equal to the Stripe Price) | dashboard |
| Stripe | `STRIPE_SECRET_KEY` | both |
| | `STRIPE_PRICE_ID`, `STRIPE_WEBHOOK_SECRET` (webhook at the dashboard's address + `/api/billing/stripe/webhook`; events in the README's Billing setup) | dashboard |
| Design storage | `CAD_S3_ENDPOINT`, `CAD_S3_BUCKET`, `CAD_S3_ACCESS_KEY_ID`, `CAD_S3_SECRET_ACCESS_KEY` | both |

Until design storage is set up, uploads in the dashboard's Designs page fail and the API's log says once
that design files are switched off; everything else works.

The dashboard finds its own address by itself (Render gives it), for Billing and Stripe's return links.
To use your own web address later, add it in Render and set `DASHBOARD_URL` on the dashboard.
