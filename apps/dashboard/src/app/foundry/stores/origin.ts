import { headers } from 'next/headers';

/** The address this page was opened at, for when the dashboard does not know its public one. */
export async function requestOrigin(): Promise<string> {
  const h = await headers();
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? 'localhost';
  const proto = h.get('x-forwarded-proto')?.split(',')[0]?.trim() ?? (host.startsWith('localhost') ? 'http' : 'https');
  return `${proto}://${host}`;
}
