/**
 * The Workshop's store pages: the platform owner adds a jewellery store, with its web addresses and its
 * two keys (the sign-in key for its dashboard, and the website key its ring builder uses), and later
 * replaces a lost key or adds a web address. Keys are shown once, when they are made; only their hashes
 * are kept (`@jewelry/shared/api-key`).
 *
 * A new store starts on a free trial (TRIALING: its ring builder works) until it subscribes on its
 * Billing page, and sells nothing until it saves its markup. Real stores never go on the practice
 * server: the practice store's start-up refuses to run beside one, so these pages refuse there.
 */
import { Prisma, type ApiKeyType, type PlatformType, type PrismaClient, type SubscriptionStatus } from '@jewelry/db';
import { newApiKey } from '@jewelry/shared/api-key';
import { API_ADDRESS_KEY, dashboardAddressFrom, publicAddress } from '@jewelry/shared/dashboard-address';
import { PRACTICE_SLUG, hostOf, siteHosts, slugFor, type NewStore } from './stores-shared';

export const KEY_LABEL: Record<ApiKeyType, string> = { SECRET: 'Sign-in key', PUBLISHABLE: 'Website key' };

/** The store's plan, and whether its ring builder works (free trial and subscribed: yes). */
export const STATUS_LABEL: Record<SubscriptionStatus, { label: string; tone: string }> = {
  TRIALING: { label: 'Free trial', tone: 'info' },
  ACTIVE: { label: 'Subscribed', tone: 'ok' },
  PAST_DUE: { label: 'Payment late', tone: 'warn' },
  PAUSED: { label: 'Paused', tone: 'danger' },
  CANCELED: { label: 'Cancelled', tone: 'danger' },
};

export const PRACTICE_REFUSAL =
  'This is the practice server: it holds the practice store, Meloré. Real stores go on your real server, ' +
  'in its own Workshop. The practice shop cannot run beside a real store.';

/** Whether this database is the practice server's. */
export async function isPracticeServer(db: PrismaClient): Promise<boolean> {
  return (await db.tenant.count({ where: { slug: PRACTICE_SLUG } })) > 0;
}

export type Result<T> = ({ ok: true } & T) | { ok: false; error: string };

export interface AddedStore {
  store: { id: string; name: string; platform: PlatformType; hosts: string[] };
  signInKey: string;
  /** Null for Shopify stores: their ring builder goes through the Shopify app, with no key. */
  websiteKey: string | null;
}

async function freeSlug(db: PrismaClient, name: string): Promise<string> {
  const base = slugFor(name);
  const taken = new Set(
    (await db.tenant.findMany({ where: { slug: { startsWith: base } }, select: { slug: true } })).map((t) => t.slug),
  );
  taken.add(PRACTICE_SLUG);
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

/** Web addresses among `hosts` that already belong to a store, with that store's name. */
async function takenHosts(db: PrismaClient, hosts: string[], exceptTenantId?: string) {
  if (!hosts.length) return null;
  const found = await db.tenantDomain.findFirst({
    where: { hostname: { in: hosts }, ...(exceptTenantId ? { tenantId: { not: exceptTenantId } } : {}) },
    include: { tenant: { select: { name: true } } },
  });
  return found ? `${found.hostname} already belongs to ${found.tenant.name}.` : null;
}

const isUniqueClash = (err: unknown) => err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';

/** Adds a store with its web addresses and keys. */
export async function addStore(db: PrismaClient, store: NewStore): Promise<Result<AddedStore>> {
  if (await isPracticeServer(db)) return { ok: false, error: PRACTICE_REFUSAL };

  const clash = await takenHosts(db, store.hosts);
  if (clash) return { ok: false, error: clash };
  if (store.storeId) {
    const same = await db.tenant.findFirst({ where: { platformType: store.platform, platformStoreId: store.storeId }, select: { name: true } });
    if (same) return { ok: false, error: `That shop is already added, as ${same.name}.` };
  }

  const signIn = newApiKey('SECRET');
  const website = store.platform === 'SHOPIFY' ? null : newApiKey('PUBLISHABLE');
  try {
    const tenant = await db.tenant.create({
      data: {
        name: store.name,
        slug: await freeSlug(db, store.name),
        platformType: store.platform,
        platformStoreId: store.storeId,
        subscriptionStatus: 'TRIALING',
        transactionFeePercent: store.feePercent === null ? null : new Prisma.Decimal(store.feePercent),
        domains: { create: store.hosts.map((hostname, i) => ({ hostname, isPrimary: i === 0 })) },
        apiKeys: {
          create: [
            { type: 'SECRET' as const, label: KEY_LABEL.SECRET, prefix: signIn.prefix, keyHash: signIn.keyHash },
            ...(website ? [{ type: 'PUBLISHABLE' as const, label: KEY_LABEL.PUBLISHABLE, prefix: website.prefix, keyHash: website.keyHash }] : []),
          ],
        },
      },
    });
    return {
      ok: true,
      store: { id: tenant.id, name: tenant.name, platform: tenant.platformType, hosts: store.hosts },
      signInKey: signIn.key,
      websiteKey: website?.key ?? null,
    };
  } catch (err) {
    // Two presses at once, or the same address added meanwhile.
    if (isUniqueClash(err)) return { ok: false, error: 'That shop or web address was just added. Look at the list of stores.' };
    throw err;
  }
}

/** Makes a new key of this kind for a store; its old keys of that kind stop working. */
export async function replaceKey(db: PrismaClient, tenantId: string, kind: ApiKeyType): Promise<Result<{ key: string }>> {
  const tenant = await db.tenant.findFirst({ where: { id: tenantId, deletedAt: null } });
  if (!tenant || tenant.slug === PRACTICE_SLUG) return { ok: false, error: 'Store not found.' };
  if (kind === 'PUBLISHABLE' && tenant.platformType === 'SHOPIFY') {
    return { ok: false, error: 'Shopify stores need no website key: their ring builder goes through the Shopify app.' };
  }
  const made = newApiKey(kind);
  await db.$transaction([
    db.apiKey.updateMany({ where: { tenantId, type: kind, revokedAt: null }, data: { revokedAt: new Date() } }),
    db.apiKey.create({ data: { tenantId, type: kind, label: KEY_LABEL[kind], prefix: made.prefix, keyHash: made.keyHash } }),
  ]);
  return { ok: true, key: made.key };
}

/** Adds a web address (and its www spelling) that the store's website key works from. */
export async function addAddress(db: PrismaClient, tenantId: string, typed: string): Promise<Result<{ added: string[] }>> {
  const tenant = await db.tenant.findFirst({ where: { id: tenantId, deletedAt: null }, include: { domains: true } });
  if (!tenant || tenant.slug === PRACTICE_SLUG) return { ok: false, error: 'Store not found.' };
  if (tenant.platformType === 'SHOPIFY') return { ok: false, error: 'Shopify stores need no web addresses here: the Shopify app finds them.' };
  const host = hostOf(typed);
  if (!host) return { ok: false, error: 'Write a web address, like smithjewelers.com.' };
  const hosts = siteHosts(host).filter((h) => !tenant.domains.some((d) => d.hostname === h));
  if (!hosts.length) return { ok: false, error: 'That address is already on the list.' };
  const clash = await takenHosts(db, hosts, tenantId);
  if (clash) return { ok: false, error: clash };
  try {
    await db.tenantDomain.createMany({ data: hosts.map((hostname) => ({ tenantId, hostname })) });
  } catch (err) {
    if (isUniqueClash(err)) return { ok: false, error: 'That address was just added to a store.' };
    throw err;
  }
  return { ok: true, added: hosts };
}

export interface KeyRow {
  id: string;
  type: ApiKeyType;
  prefix: string;
  createdAt: Date;
  revokedAt: Date | null;
}

export interface StoreRow {
  id: string;
  name: string;
  platform: PlatformType;
  /** The myshopify domain, or the first web address. */
  address: string | null;
  hosts: string[];
  status: SubscriptionStatus;
  /** Null: the platform's usual fee. */
  feePercent: number | null;
  createdAt: Date;
  orders: number;
  keys: KeyRow[];
}

const STORE_SELECT = {
  id: true,
  name: true,
  slug: true,
  platformType: true,
  platformStoreId: true,
  subscriptionStatus: true,
  transactionFeePercent: true,
  createdAt: true,
  domains: { select: { hostname: true, isPrimary: true }, orderBy: [{ isPrimary: 'desc' }, { hostname: 'asc' }] },
  apiKeys: { select: { id: true, type: true, prefix: true, createdAt: true, revokedAt: true }, orderBy: { createdAt: 'desc' } },
  _count: { select: { castingOrders: true } },
} satisfies Prisma.TenantSelect;

type Selected = Prisma.TenantGetPayload<{ select: typeof STORE_SELECT }>;

function toRow(t: Selected): StoreRow {
  const hosts = t.domains.map((d) => d.hostname);
  return {
    id: t.id,
    name: t.name,
    platform: t.platformType,
    address: t.platformType === 'SHOPIFY' ? t.platformStoreId : (hosts[0] ?? t.platformStoreId?.replace(/^https?:\/\//, '') ?? null),
    hosts,
    status: t.subscriptionStatus,
    feePercent: t.transactionFeePercent === null ? null : Number(t.transactionFeePercent),
    createdAt: t.createdAt,
    orders: t._count.castingOrders,
    keys: t.apiKeys,
  };
}

/** Every real store, newest first (the practice store is left out). */
export async function listStores(db: PrismaClient): Promise<StoreRow[]> {
  const rows = await db.tenant.findMany({
    where: { deletedAt: null, slug: { not: PRACTICE_SLUG } },
    select: STORE_SELECT,
    orderBy: { createdAt: 'desc' },
  });
  return rows.map(toRow);
}

export async function storeById(db: PrismaClient, id: string): Promise<StoreRow | null> {
  const t = await db.tenant.findFirst({ where: { id, deletedAt: null, slug: { not: PRACTICE_SLUG } }, select: STORE_SELECT });
  return t ? toRow(t) : null;
}

/** Where the store signs in, and where its ring builder comes from (null when the server has not said). */
export async function knownAddresses(db: PrismaClient, env: Record<string, string | undefined>, requestOrigin: string) {
  const noted = await db.appState.findUnique({ where: { key: API_ADDRESS_KEY } });
  const api = publicAddress((noted?.value as { url?: string } | null)?.url);
  return { dashboard: dashboardAddressFrom(env) ?? requestOrigin, api };
}
