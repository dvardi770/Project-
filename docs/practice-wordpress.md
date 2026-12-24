# Practise on your own WordPress site

> **No WordPress needed any more:** the server now has its own website (Meloré) with the shop and both
> 3D builders. See [melore-site.md](melore-site.md). Steps 1 and 2 below still set up the server.

Practice mode runs the whole ring builder on your WordPress site with sample rings and sample
diamonds, so you can try it as a customer and as a jeweller before offering it to anyone:

- **273 engagement rings**: every head of the 3D ring builder (halo, prongs, bezel, three stone and
  more) on every band. Each comes in white, yellow and rose gold and platinum, and in two-tone (the
  head in another metal than the band), with photos, a 360° video and live 3D in any stone shape and size.
- **51 sample diamonds**: natural and lab-grown, in ten shapes (heart included), from 0.5 to 3 ct.
- **A starting markup** that you change in the dashboard.
- **Real orders through WooCommerce**, paid with "Cash on delivery", so no money moves.

Nothing in practice mode is a real stone. Certificates read `PRACTICE-…`, and the sample
diamonds never reach a supplier.

You need three things:
- your WordPress site, with WooCommerce for "Add to cart";
- a server for the ring builder (the steps below use Render.com);
- this repository on GitHub.

The ring photos, 360° views and 3D are drawn by the 3D engine in each visitor's browser, in
every metal and with the diamond they choose, so there are no photos to host anywhere.

## 1. Start the server (Render.com)

1. Sign in at render.com with GitHub, then choose **New → Blueprint** and pick this repository.
   Render reads `render.yaml`. It creates a database, the server (`ring-builder-api`) and the
   dashboard (`ring-builder-dashboard`).
2. It asks for a few values:
   - **PRACTICE_SITE**: your WordPress address, e.g. `https://my-shop.com`.
   - **DASHBOARD_URL**: the dashboard's address. Render shows it as
     `https://ring-builder-dashboard.onrender.com` or similar. You can fill it in once that service exists.
   - **The four WooCommerce values**: leave them empty for now (step 3).
3. Wait for the first deploy, then open **ring-builder-api → Logs**. The server answers within a minute or two,
   then weighs the practice rings, which takes about ten minutes on the free plan. After that you'll find:

   ```
   Practice store ready for https://my-shop.com …
     Order webhook address for WooCommerce: <this server>/webhooks/woocommerce/1a2b3c…
   Keys (shown once, keep them somewhere safe):
     For the WordPress plugin:   pk_live_…
     To sign in to the dashboard: sk_live_…
   ```

   Copy both keys and the webhook address.

4. Note the server's address at the top of its page, e.g. `https://ring-builder-api.onrender.com`.

**Good to know about Render's free plan:**
- A free server goes to sleep when nobody uses it. The first visit after a pause can take about a minute.
  It weighs the practice rings again only after an update that changed the ring designs, so pages are
  slower for about ten minutes after such an update. A Nivoda download carries on where it stopped when
  the server wakes again.
- Free databases are temporary. Check Render's current terms. To practise for longer, choose a paid database.

## 2. Show the ring builder on WordPress

1. If WooCommerce isn't installed: **Plugins → Add New → WooCommerce → Install → Activate**.
   For practice, turn on **WooCommerce → Settings → Payments → Cash on delivery**.
2. **Plugins → Add New → Upload Plugin**, choose `jewelry-builder.zip`, then **Activate**.
3. **WooCommerce → Jewelry Builder**:
   - API address: the server address from step 1 (no slash at the end);
   - Publishable key: the `pk_live_…` key.
4. **Pages → Add New**, for example "Design your ring". Add a Shortcode block with
   `[jewelry_builder_widget]` and publish.
5. Open the page. You should see the eight rings with photos, then the diamonds, then the review
   with photos, 360° and 3D of the ring with the diamond you chose, and the price.

### The 3D ring, wedding band and eternity builders

Make more pages the same way, one with each shortcode:

- `[jewelry_ring_builder]`: design an engagement ring in 3D (shape, carat, head, side stones, band, metals).
- `[jewelry_band_builder]`: design wedding bands, one or a pair, with stones and engraving.
- `[jewelry_eternity_builder]`: eternity bands in any stone shape, stone size and ring size. It comes
  with eleven styles ready (classic two-prong, shared prong, three-prong heart, basket, single prong,
  bar, U-prong, box, U-cut, bead channel and bezel), with no files to upload.
  If you want, you can add your own styles too: in the dashboard's **Designs** page, upload an eternity
  band's `.3dm`, open the **Bands** tab and press **Use in the eternity builder**. A minute later the
  style is in the builder (or the page says why the file could not be used).

They come from your server, so nothing is hosted anywhere else. Their prices come from the builders'
price list (metal per gram, stones per carat, making and setting). Your server works each price out
again before anything goes into the cart, so a shopper can't change it. Optional: `height="760px"`
sets the builder's height on the page; the default is most of the screen.

## 3. Turn on "Add to cart" and orders

1. **A hidden product for custom rings.** In WordPress go to **Products → Add New**. Name it "Custom Ring",
   give it a regular price (any, e.g. 1), set **Catalog visibility: Hidden** and publish.
   The number after `post=` in the address bar is its ID.
2. **API keys.** Go to **WooCommerce → Settings → Advanced → REST API → Add key**. Choose a description and
   Permissions **Read/Write**, then **Generate API key**. Copy the Consumer key (`ck_…`) and the
   Consumer secret (`cs_…`).
3. **Webhook.** Go to **WooCommerce → Settings → Advanced → Webhooks → Add webhook** and fill in:
   - Status **Active**;
   - Topic **Order updated**;
   - Delivery URL: the webhook address from step 1, with your server's address in place of
     `<this server>`;
   - Secret: make up a long password and write it down.

   Save.
4. **Hand the values to the server.** On Render, in **ring-builder-api → Environment**, fill in:
   - `PRACTICE_WOO_KEY`: the `ck_…` key;
   - `PRACTICE_WOO_SECRET`: the `cs_…` secret;
   - `PRACTICE_WOO_PRODUCT_ID`: the product's ID;
   - `PRACTICE_WEBHOOK_SECRET`: the webhook secret.

   Save. The server restarts and the log says "WooCommerce: connected".

## 4. Practise

- **As a customer.** Design a ring on your page, "Add to cart", and check out with Cash on delivery.
  Rings and bands made in the 3D builders go in the cart the same way, one line per ring.
  WooCommerce marks the order "Processing". That counts as paid, and the order appears in the dashboard.
- **As the jeweller.** Open the dashboard address and sign in with the `sk_live_…` key:
  - **Markup** changes your prices. The site shows them within a minute.
  - **Orders** lists the rings bought. You can send one to casting.

To start over, run `practice --reset` (see below) or let Render delete the database.

## Practise on your own computer instead

If you're comfortable with a terminal, you can run everything locally. Start with
Node 20, pnpm and PostgreSQL:

```
pnpm install
DATABASE_URL=postgresql://…/practice pnpm --filter @jewelry/db migrate:deploy
DATABASE_URL=… pnpm --filter @jewelry/api practice https://my-shop.com      # prints the keys
pnpm --filter @jewelry/widget build
DATABASE_URL=… BUNDLE_SIGNING_SECRET=… CREDENTIALS_ENCRYPTION_KEY=… pnpm dev:api
```

Your WordPress site has to reach the server over https, so a computer at home needs a tunnel
(for example Cloudflare Tunnel or ngrok). The Docker image (`infra/docker/Dockerfile`) runs the
same way anywhere Docker runs.

Other commands:

| Command | What it does |
|---|---|
| `practice <site> --new-keys` | issues fresh keys (the old ones keep working) |
| `practice --reset` | removes the practice store and its sample diamonds |

Practice mode refuses to run on a database that holds a real store. Its sample diamonds would
show in every store, so it needs a database of its own. Diamonds from a diamond feed are fine
(Nivoda's test account, say): while the feed has stones, the sample diamonds are put away. If
practice mode cannot run, the server still starts, without it.

## When you're ready for real customers

Start a separate server with its own database, so practice data never mixes with real data. Then:
- connect your Nivoda account (diamonds and prices become real);
- set up billing in the dashboard.

Real stores are added with `issue-key` and `set-credentials`; see the main README.
