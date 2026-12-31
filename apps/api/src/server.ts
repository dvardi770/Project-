import { cadStorageIfSet, type CadStorage } from '@jewelry/shared/cad-storage';
import { API_ADDRESS_KEY, apiAddressFrom } from '@jewelry/shared/dashboard-address';
import { pathToFileURL } from 'node:url';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyInstance } from 'fastify';
import { Redis } from 'ioredis';
import { prisma, type PrismaClient } from '@jewelry/db';
import { MemoryCache, RedisCache, type Cache } from './common/cache';
import type { AppDeps } from './common/context';
import { HttpError, registerErrorHandler } from './common/errors';
import { createMarkupMatrixLoader } from './common/markupMatrix';
import { hashApiKey, hostnameOf, registerTenantAuth } from './common/tenantAuth';
import { loadConfig, type AppConfig } from './config/env';
import { cartRoutes } from './routes/cart';
import { customRoutes } from './routes/custom';
import { builderRoutes } from './routes/builder';
import { cadRoutes } from './routes/cad';
import { eternityRoutes } from './routes/eternity';
import { siteRoutes } from './routes/site';
import { diamondRoutes } from './routes/diamonds';
import { settingRoutes } from './routes/settings';
import { shopifyProxyRoutes } from './routes/shopifyProxy';
import { webhookRoutes } from './routes/webhooks';
import { widgetAssetRoutes } from './routes/widgetAsset';
import { renderRoutes } from './routes/renders';

export interface BuildServerOptions {
  config: AppConfig;
  db: PrismaClient;
  cache: Cache;
  /** Shared counter store for rate limits. Without it limits are per process. */
  rateLimitRedis?: Redis;
  /** HTTP client for calls to storefront platforms; replaceable in tests. */
  fetch?: typeof fetch;
  /** The design library's storage (CAD_STORAGE); defaults to the one the environment configures. */
  cadStorage?: CadStorage | null;
  logger?: boolean;
}

export async function buildServer(options: BuildServerOptions): Promise<FastifyInstance> {
  const { config, db, cache } = options;
  const deps: AppDeps = {
    config, db, cache, markupMatrix: createMarkupMatrixLoader(db), fetch: options.fetch,
    cadStorage: options.cadStorage !== undefined ? options.cadStorage : cadStorageIfSet(),
  };

  const app = Fastify({
    logger: options.logger ?? config.nodeEnv !== 'test',
    trustProxy: true, // behind a load balancer
    bodyLimit: 64 * 1024,
  });
  registerErrorHandler(app);

  // The widget runs on merchants' storefronts, so every browser call is
  // cross-origin. An origin is allowed when its hostname is a registered
  // tenant domain; which tenant it belongs to is checked again, against the
  // API key, in registerTenantAuth.
  const isKnownOrigin = async (origin: string): Promise<boolean> => {
    if (config.corsDevOrigins.includes(origin)) return true;
    const hostname = hostnameOf(origin);
    if (!hostname) return false;
    const key = `cors:host:${hostname}`;
    const cached = await cache.get<boolean>(key);
    if (cached !== null) return cached;
    const known = (await db.tenantDomain.count({ where: { hostname } })) > 0;
    await cache.set(key, known, 60);
    return known;
  };

  await app.register(cors, {
    origin: (origin, callback) => {
      if (!origin) return callback(null, false); // server-to-server: no CORS headers needed
      isKnownOrigin(origin).then(
        (known) => callback(null, known),
        (err: Error) => callback(err, false),
      );
    },
    methods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: ['content-type', 'x-api-key', 'authorization'],
    exposedHeaders: ['x-cache'],
    maxAge: 600,
  });

  app.get('/healthz', async () => ({ status: 'ok' }));

  await app.register(
    async (api) => {
      // Runs before auth (see registerTenantAuth), so guessing API keys is throttled too.
      await api.register(rateLimit, {
        max: config.rateLimitPerMinute,
        timeWindow: '1 minute',
        redis: options.rateLimitRedis,
        nameSpace: 'ratelimit:',
        skipOnError: true, // a Redis outage must not take the storefront down
        keyGenerator: (request) => {
          const key = request.headers['x-api-key'] ?? request.headers.authorization ?? '';
          return `${hashApiKey(String(key)).slice(0, 16)}:${request.ip}`;
        },
        errorResponseBuilder: (_request, context) =>
          new HttpError(429, 'rate_limited', `Too many requests. Retry in ${context.after}.`),
      });
      registerTenantAuth(api, deps);
      await api.register(diamondRoutes, deps);
      await api.register(settingRoutes, deps);
      await api.register(cartRoutes, deps);
      await api.register(customRoutes, deps);
    },
    { prefix: '/api/v1' },
  );

  await app.register(widgetAssetRoutes, deps);
  await app.register(builderRoutes, deps);
  await app.register(cadRoutes, deps);
  await app.register(eternityRoutes, deps);
  await app.register(siteRoutes, deps);
  await app.register(renderRoutes, deps);
  await app.register(shopifyProxyRoutes, deps);
  await app.register(webhookRoutes, deps);

  app.addHook('onClose', async () => {
    await cache.close();
    options.rateLimitRedis?.disconnect();
  });

  return app;
}

async function main(): Promise<void> {
  const config = loadConfig();
  const cache = config.redisUrl
    ? new RedisCache(config.redisUrl, (err) => console.warn(`[redis] ${err.message}`))
    : new MemoryCache();
  const rateLimitRedis = config.redisUrl
    ? new Redis(config.redisUrl, { maxRetriesPerRequest: 1, connectTimeout: 2000 })
    : undefined;
  rateLimitRedis?.on('error', (err) => console.warn(`[redis] ${err.message}`));
  const app = await buildServer({ config, db: prisma, cache, rateLimitRedis });

  const shutdown = async (signal: string) => {
    app.log.info(`${signal} received, shutting down`);
    await app.close();
    await prisma.$disconnect();
    process.exit(0);
  };
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
  process.once('SIGINT', () => void shutdown('SIGINT'));

  await app.listen({ host: config.host, port: config.port });

  // Tells the Workshop's "Add a store" page where the ring builders come from; never stops the server.
  const address = apiAddressFrom(process.env);
  if (address) {
    const value = { url: address };
    await prisma.appState
      .upsert({ where: { key: API_ADDRESS_KEY }, create: { key: API_ADDRESS_KEY, value }, update: { value } })
      .catch((err: Error) => app.log.warn(`could not note this server's address: ${err.message}`));
  }
}

const isEntryPoint = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isEntryPoint) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
