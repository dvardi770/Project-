import type { PrismaClient } from '@jewelry/db';
import { DASHBOARD_ADDRESS_KEY, dashboardAddressFrom } from '@jewelry/shared/dashboard-address';

/** Writes where this dashboard is into the database for the website's Merchant link; returns it (null: unknown). */
export async function noteDashboardAddress(db: PrismaClient, env: Record<string, string | undefined>): Promise<string | null> {
  const url = dashboardAddressFrom(env);
  if (!url) return null;
  const value = { url };
  await db.appState.upsert({ where: { key: DASHBOARD_ADDRESS_KEY }, create: { key: DASHBOARD_ADDRESS_KEY, value }, update: { value } });
  return url;
}
