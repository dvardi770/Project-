# The Meloré website

The server now has its own website, so you don't need WordPress. It has four parts:

- **Shop**: choose a ring setting and a certified diamond. Each setting has its own page with photos
  from four angles, a 360° view and live 3D, which change as you pick the stone shape and metal. Each
  diamond has its own page too: its 360° video, its photo, its grading certificate and your ring drawn
  with it, before you choose it. The review shows the ring with the diamond you chose, in its shape and size.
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
**STRIPE_WEBHOOK_SECRET** empty for now.

The **Merchant** link finds the dashboard by itself: the dashboard notes its address when it starts.
Sign in there with the dashboard key from the server's log (`To sign in to the dashboard: sk_live_…`,
printed the first time the practice store was set up).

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

## Connect Nivoda's diamonds (later)

The shop can show real diamonds from Nivoda. The server downloads them in the background and keeps
its own copy, so the shop stays fast. Your Nivoda login never goes anywhere else.

1. **Try it with Nivoda's test account first (about 5 minutes).** Nivoda's *API Installation &
   Setup Guide* (section 3.1) gives a public test account for their test server. In Render, under
   **ring-builder-api → Environment**, set:
   - `NIVODA_ENDPOINT` to `https://intg-customer-staging.nivodaapi.net/api/diamonds`;
   - `NIVODA_USERNAME` and `NIVODA_PASSWORD` to the guide's **Test Account Email** and **Test
     Account Password**.

   Save. In **Logs** you should see lines starting with `[nivoda]` that say how many stones were
   found, and Nivoda's test diamonds take the place of the sample diamonds in the shop. If a line says the prices "do not look like cents",
   tell your developer.
2. **Ask Nivoda to switch on the real API.** Email tech@nivoda.com (or your account manager) with
   your company name, your site's address, and that testing on their test server is done. Nivoda
   changes your account; it is not automatic.
3. **Put in your own login.** Once Nivoda says yes, go back to **ring-builder-api → Environment**:
   remove `NIVODA_ENDPOINT` (the real server is the default) and set `NIVODA_USERNAME` and
   `NIVODA_PASSWORD` to your Nivoda login. Never send them by email or chat. Render keeps them
   hidden. Turn on two-step sign-in for your Render account, since anyone in it can read them.

**How long the download takes.** Nivoda asks for 30 seconds between requests, with 50 stones in
each, so the server reads about 6,000 stones an hour. It reads only stones a ring builder sells:

- natural and lab-grown, every shape;
- 0.30 to 20 carats, colour D to J, clarity down to SI2;
- graded by GIA or IGI;
- for sale now, with a photo.

When a download finishes, it starts again 6 hours later. The log says how many stones each part has
and about how long it will take. If the server restarts part-way (an update, or the free plan's server
going to sleep), the download carries on where it stopped when the server is back, instead of starting
over. The free plan's server sleeps when nobody visits, which pauses the download, so the real feed
needs a paid plan that keeps the server awake.

Stones that are sold or put on hold disappear from the shop after the next full download. Holding a
customer's stone with Nivoda straight after an order is off until you set `NIVODA_AUTO_HOLD` to `true`.

## Settings

| Setting | What it does |
| --- | --- |
| `SITE_STORE` | Which store the site sells for (its slug). Not needed on a practice server. |
| `SITE_BRAND` | The name in page titles (default `Meloré`). The logo is `apps/site/assets/melore-logo.png`. |
| `SITE_DEMO` | `true` for a demo shop: everything works up to the bag, and no order is taken or paid. The live server shows Meloré this way ([live-server.md](live-server.md)). |
| `MERCHANT_URL` | Only to send the Merchant link somewhere other than the dashboard, which it finds by itself. |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Card payments. |
| `SHIP_TO_COUNTRIES` | Countries Stripe asks a shipping address for (default `US`). |
| `NIVODA_USERNAME`, `NIVODA_PASSWORD` | Your Nivoda login, for the diamond feed. |
| `NIVODA_ENDPOINT` | Nivoda's test server while testing; leave it out for the real one. |
| `NIVODA_REQUEST_GAP_SECONDS` | Seconds between requests to Nivoda (default 30, as Nivoda asks). |
| `NIVODA_AUTO_HOLD` | `true` holds each ordered stone with Nivoda. Off by default. |

Stripe was checked against Stripe's published API and tested with a stand-in for Stripe, not a
real Stripe account. The Nivoda feed follows Nivoda's API Installation & Setup Guide and was tested
with a stand-in for Nivoda, not Nivoda's own servers.
