/**
 * Notes the dashboard's public address in the database when it starts, so the store's website can
 * link to it (its Merchant link): DASHBOARD_URL, or the address the host gives this server
 * (Render: RENDER_EXTERNAL_HOSTNAME). Run by infra/docker/start.sh; never stops the dashboard.
 *
 *   DATABASE_URL=… pnpm --filter @jewelry/dashboard note-address
 */
import { PrismaClient } from '@jewelry/db';
import { noteDashboardAddress } from '../src/lib/address';

const db = new PrismaClient();
try {
  const url = await noteDashboardAddress(db, process.env);
  console.log(url ? `[dashboard] address noted for the website's Merchant link: ${url}` : '[dashboard] no public address known (set DASHBOARD_URL)');
} catch (err) {
  console.error('[dashboard] could not note its address:', err instanceof Error ? err.message : err);
} finally {
  await db.$disconnect();
}
