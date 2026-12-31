/**
 * The parts of the Workshop's store pages that both the browser form and the server use: what kind of
 * shop a store has, and reading the "Add a store" form. Nothing here touches the database, so it is
 * safe in client components.
 */
import type { PlatformType } from '@jewelry/db';

export const PLATFORMS = ['SHOPIFY', 'WOOCOMMERCE', 'WIX', 'CUSTOM'] as const satisfies readonly PlatformType[];

export const PLATFORM_LABEL: Record<PlatformType, string> = {
  SHOPIFY: 'Shopify',
  WOOCOMMERCE: 'WooCommerce (WordPress)',
  WIX: 'Wix',
  CUSTOM: 'Their own website',
};

/** What the address box asks for, by kind of shop. */
export const ADDRESS_HINT: Record<PlatformType, { label: string; example: string }> = {
  SHOPIFY: { label: 'Their Shopify address (ends in .myshopify.com)', example: 'smith-jewelers.myshopify.com' },
  WOOCOMMERCE: { label: 'Their website address', example: 'smithjewelers.com' },
  WIX: { label: 'Their website address', example: 'smithjewelers.com' },
  CUSTOM: { label: 'Their website address', example: 'smithjewelers.com' },
};

/** The practice store's short name (Meloré). A database that holds it is the practice server's. */
export const PRACTICE_SLUG = 'practice';

export interface NewStore {
  name: string;
  platform: PlatformType;
  /** Tenant.platformStoreId: the myshopify domain, or the website's https address (null for Wix: its instance id comes later). */
  storeId: string | null;
  /** Web addresses its website key works from (none for Shopify, which goes through the Shopify app). */
  hosts: string[];
  /** Fee on each ring-builder sale in percent; null: the platform's default. */
  feePercent: number | null;
}

const HOSTNAME = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

/** The hostname in what was typed ("https://www.Shop.com/rings" → "www.shop.com"), or null. */
export function hostOf(typed: string): string | null {
  const v = typed.trim().toLowerCase();
  if (!v) return null;
  let host: string;
  try {
    host = new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(v) ? v : `https://${v}`).hostname;
  } catch {
    return null;
  }
  return HOSTNAME.test(host) ? host : null;
}

/** A website and its other spelling: shop.com and www.shop.com both, as shoppers type either. */
export function siteHosts(host: string): string[] {
  if (host.startsWith('www.')) return [host.slice(4), host];
  return host.split('.').length === 2 ? [host, `www.${host}`] : [host];
}

/** Reads the "Add a store" form. Errors are written for the platform owner, in plain words. */
export function parseNewStore(form: { name?: unknown; platform?: unknown; address?: unknown; fee?: unknown }):
  | { ok: true; store: NewStore }
  | { ok: false; error: string } {
  const name = String(form.name ?? '').trim().replace(/\s+/g, ' ');
  if (name.length < 2) return { ok: false, error: 'Write the store’s name.' };
  if (name.length > 80) return { ok: false, error: 'The store’s name is too long (80 letters at most).' };

  const platform = String(form.platform ?? '') as PlatformType;
  if (!(PLATFORMS as readonly string[]).includes(platform)) return { ok: false, error: 'Choose where their shop runs.' };

  const typed = String(form.address ?? '').trim();
  let storeId: string | null;
  let hosts: string[];
  if (platform === 'SHOPIFY') {
    const host = hostOf(/^[a-z0-9][a-z0-9-]*$/i.test(typed) ? `${typed}.myshopify.com` : typed);
    if (!host || !/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(host)) {
      return {
        ok: false,
        error: 'Write their Shopify address, the one that ends in .myshopify.com. They find it in Shopify, under Settings → Domains.',
      };
    }
    storeId = host;
    hosts = [];
  } else {
    const host = hostOf(typed);
    if (!host) return { ok: false, error: 'Write their website address, like smithjewelers.com.' };
    hosts = siteHosts(host);
    storeId = platform === 'WIX' ? null : `https://${host}`;
  }

  const feeText = String(form.fee ?? '').trim().replace(',', '.').replace(/%$/, '').trim();
  let feePercent: number | null = null;
  if (feeText) {
    const fee = Number(feeText);
    if (!/^\d+(\.\d{1,2})?$/.test(feeText) || fee > 100) {
      return { ok: false, error: 'Write the fee as a percentage, like 3 or 2.5, or leave it empty for your usual fee.' };
    }
    feePercent = fee;
  }

  return { ok: true, store: { name, platform, storeId, hosts, feePercent } };
}

/** A short name for the store's records ("Smith & Sons Jewelers" → "smith-sons-jewelers"). */
export function slugFor(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/, '');
  return slug || 'store';
}
