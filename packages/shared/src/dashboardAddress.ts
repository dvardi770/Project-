/**
 * The merchant dashboard's public address, shared through the database so the store's website can
 * link to it without being told: the dashboard notes it when it starts (DASHBOARD_URL, or the public
 * address its host gives it, such as Render's RENDER_EXTERNAL_HOSTNAME), and the website's Merchant
 * link reads it.
 */
export const DASHBOARD_ADDRESS_KEY = 'dashboard:address';

/**
 * A web address a shopper's browser can open, https:// added when missing; null for anything else.
 * A bare name with no dot, such as the internal name `ring-builder-dashboard-ab12` that Render hands
 * to other servers, only reaches the host's own machines, so it is not an address here.
 */
export function publicAddress(raw: string | null | undefined): string | null {
  const v = raw?.trim();
  if (!v) return null;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(v) ? v : `https://${v}`);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (!url.hostname.includes('.') && url.hostname !== 'localhost') return null;
  return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
}

/** Where the dashboard says it is: its own setting first, then the address its host gives it. */
export function dashboardAddressFrom(env: Record<string, string | undefined>): string | null {
  return publicAddress(env.DASHBOARD_URL) ?? publicAddress(env.RENDER_EXTERNAL_URL) ?? publicAddress(env.RENDER_EXTERNAL_HOSTNAME);
}
