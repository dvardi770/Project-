import type { PlatformType } from '@jewelry/db';

export interface Addresses {
  /** This dashboard's public address. */
  dashboard: string;
  /** The ring builders server's public address, as it noted when it started; null when unknown. */
  api: string | null;
}

const API_PLACEHOLDER = 'https://(your ring builders server)';

/** The embed code for a store's own website. */
export function embedCode(api: string | null, websiteKey: string): string {
  const base = api ?? API_PLACEHOLDER;
  return `<script src="${base}/widget/jewelry-configurator.js" defer></script>\n<jewelry-configurator api-base="${base}" api-key="${websiteKey}"></jewelry-configurator>`;
}

/** What happens after a store is added, in order, for the platform owner to go through with the store. */
export function NextSteps({ platform, websiteKey, addresses }: { platform: PlatformType; websiteKey: string | null; addresses: Addresses }) {
  const api = addresses.api ?? API_PLACEHOLDER;
  return (
    <ol className="steps">
      <li>
        <strong>Give them the sign-in key</strong> in person, by phone, or with your password manager&rsquo;s sharing. Not by
        plain email or text message: anyone who has it can open their dashboard.
      </li>
      <li>
        <strong>They sign in</strong> at <a href={addresses.dashboard}>{addresses.dashboard}</a> with that key, open{' '}
        <em>Markup</em> and save their prices. Until they do, nothing is for sale in their ring builder.
      </li>
      {platform === 'WOOCOMMERCE' && websiteKey ? (
        <li>
          <strong>Put the ring builder on their website:</strong> in WordPress they add the Jewelry Builder plugin, then under
          WooCommerce &rarr; Jewelry Builder type the server address <code>{api}</code> and the website key, and put{' '}
          <code>[jewelry_builder_widget]</code> on a page.
        </li>
      ) : null}
      {platform === 'CUSTOM' && websiteKey ? (
        <li>
          <strong>Put the ring builder on their website:</strong> their web designer pastes this where it should appear:
          <pre className="code">{embedCode(addresses.api, websiteKey)}</pre>
        </li>
      ) : null}
      {platform === 'WIX' ? (
        <li>
          <strong>Put the ring builder on their Wix site</strong> with the website key. Claude helps with this when you get there.
        </li>
      ) : null}
      {platform === 'SHOPIFY' ? (
        <li>
          <strong>Shopify stores need no website key:</strong> the ring builder reaches their shop through your Shopify app.
          Claude helps set that app up when you get there.
        </li>
      ) : null}
      <li>
        <strong>To take orders,</strong> their shop also needs connecting, so paid orders come to you. Claude sets that up with
        you.
      </li>
      <li>
        <strong>Free trial:</strong> their ring builder works now. It stays free until they subscribe on their Billing page.
      </li>
    </ol>
  );
}
