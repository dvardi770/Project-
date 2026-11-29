# The Meloré website

The server now has its own website, so you don't need WordPress. It has four parts:

- **Shop**: choose a ring setting and a certified diamond. Each setting has its own page with photos
  from four angles, a 360° view and live 3D, which change as you pick the stone shape and metal. The
  review shows the ring with the diamond you chose, in its shape and size.
- **Design a ring**: the 3D ring builder, on the whole screen.
- **Wedding bands**: the 3D band builder, one ring or a matching pair, on the whole screen.
- **Merchant**: a link to your dashboard, where orders arrive as job bags.

Customers fill one bag from all three, then check out once. Every price is worked out again on the
server at checkout, so nobody can change a price in their browser.

The website lives in `apps/site`, and the server shows it at its own address
(`apps/api/src/routes/site.ts`). The ring photos, 360° and 3D are drawn by the 3D engine in each
visitor's browser, so there are no photos to host anywhere.

## See it

If you set up the practice server with `render.yaml` (docs/practice-wordpress.md, step 1), there
is nothing new to set up:

1. Wait for Render to deploy the new version. It does this by itself after a merge.
2. Open the server's address, e.g. `https://ring-builder-api.onrender.com`. The Meloré home page
   opens.
3. Design something, add it to the bag, and choose **Place practice order**. The order page shows
   your pieces. In the dashboard (**Merchant**), each piece is a job bag under Orders.

While the store is a practice store and Stripe isn't set up, orders are practice orders: no payment
is taken, and the site says so.

If Render asks for new values when it syncs the Blueprint, leave **STRIPE_SECRET_KEY** and
**STRIPE_WEBHOOK_SECRET** empty for now. **MERCHANT_URL** fills itself in from the dashboard's
address.

## Use your own address instead of WordPress

Your domain (say `my-shop.com`) points at your WordPress host today. To show Meloré there instead:

1. In Render, open **ring-builder-api → Settings → Custom Domains** and add `my-shop.com` and
   `www.my-shop.com`.
2. Render shows the DNS records to create. At the company where you bought the domain, replace the
   records that point at your WordPress host with Render's.
3. Once Render shows the domain as verified, `https://my-shop.com` opens Meloré. Render sets up the
   secure padlock (https) itself.

Keep your WordPress site until the new address works. Then cancel the WordPress hosting if you
don't need it for anything else.

On Render's free plan the server sleeps when nobody visits. The first visit after a pause can take
about a minute. A paid plan keeps it awake, which a public shop needs.

## Take real card payments (later)

The site takes cards with Stripe Checkout, Stripe's own payment page. Do this only once you sell
real rings with real diamonds. A practice store sells sample stones.

1. In Stripe: **Developers → API keys**. Copy the **Secret key** (`sk_live_…`).
2. In Stripe: **Developers → Webhooks → Add endpoint**:
   - Endpoint URL: your site's address followed by `/webhooks/stripe/site`.
   - Events: `checkout.session.completed` and `checkout.session.async_payment_succeeded`.

   Then copy its **Signing secret** (`whsec_…`).
3. In Render, under **ring-builder-api → Environment**, set **STRIPE_SECRET_KEY** and
   **STRIPE_WEBHOOK_SECRET**. Set **SHIP_TO_COUNTRIES** (e.g. `US,CA`) if you ship beyond the US.

Customers then pay on Stripe's page. The order is made when Stripe confirms the payment.

## Settings

| Setting | What it does |
| --- | --- |
| `SITE_STORE` | Which store the site sells for (its slug). Not needed on a practice server. |
| `SITE_BRAND` | The name in page titles (default `Meloré`). The logo is `apps/site/assets/melore-logo.png`. |
| `MERCHANT_URL` | Where the Merchant link goes (the dashboard). |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Card payments. |
| `SHIP_TO_COUNTRIES` | Countries Stripe asks a shipping address for (default `US`). |

Stripe was checked against Stripe's published API and tested with a stand-in for Stripe, not a
real Stripe account.
