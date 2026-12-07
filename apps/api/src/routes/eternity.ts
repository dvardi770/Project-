/**
 * The eternity builder's styles (services/eternityStyles):
 *
 *   GET /builder/eternity/styles?key=<publishable key>   the store's styles, for
 *       /builder/eternity-builder.html?styles=… (the WordPress plugin's [jewelry_eternity_builder])
 *   GET /builder/eternity/:styleId/:version/:file        a style's files (eternity.json,
 *       eternity.b64.txt), which the builder makes the band from
 *
 * The list is what the builder shows any shopper, so it is read with the store's publishable key
 * from anywhere (the builder runs in a frame on this server). Secret keys are refused here: they
 * never belong in an address.
 */
import type { FastifyInstance } from 'fastify';
import { convertedKey, ETERNITY_FILES } from '@jewelry/shared/cad-storage';
import type { AppDeps } from '../common/context';
import { assertSubscribed, hashApiKey } from '../common/tenantAuth';
import { unauthorized } from '../common/errors';
import { ETERNITY_PATH, eternityStyleList } from '../services/eternityStyles';

export async function eternityRoutes(app: FastifyInstance, deps: AppDeps): Promise<void> {
  const { db } = deps;

  app.get(`${ETERNITY_PATH}/styles`, async (request, reply) => {
    const { key } = request.query as { key?: string };
    reply.headers({ 'cache-control': 'no-cache', 'access-control-allow-origin': '*' });
    if (typeof key !== 'string' || !key) throw unauthorized('Missing key: add ?key= with the store’s publishable key.');
    const apiKey = await db.apiKey.findUnique({ where: { keyHash: hashApiKey(key.trim()) }, include: { tenant: true } });
    if (!apiKey || apiKey.type !== 'PUBLISHABLE' || apiKey.revokedAt || (apiKey.expiresAt && apiKey.expiresAt <= new Date()) || apiKey.tenant.deletedAt) {
      throw unauthorized('Invalid key.');
    }
    assertSubscribed(apiKey.tenant);
    return eternityStyleList(db, apiKey.tenantId);
  });

  app.get(`${ETERNITY_PATH}/:styleId/:version/:file`, async (request, reply) => {
    const { styleId, version, file } = request.params as { styleId: string; version: string; file: string };
    const notFound = () => reply.status(404).type('text/plain').send('Not found.');
    const wanted = ETERNITY_FILES.find((f) => f === file);
    if (!wanted || !/^[0-9a-f-]{36}$/.test(styleId) || !/^\d+$/.test(version) || !deps.cadStorage) return notFound();
    const style = await db.eternityStyle.findFirst({
      where: { id: styleId, isActive: true, readyAt: { not: null } },
      select: { tenantId: true, readyAt: true, cad: { select: { sha256: true } } },
    });
    if (!style || String(style.readyAt!.getTime()) !== version) return notFound();
    let bytes: Uint8Array;
    try {
      bytes = await deps.cadStorage.get(convertedKey(style.tenantId, style.cad.sha256, wanted));
    } catch (err) {
      request.log.warn({ err }, 'eternity style file missing');
      return notFound();
    }
    return reply
      .headers({
        'cache-control': 'public, max-age=31536000, immutable',
        'x-content-type-options': 'nosniff',
        'cross-origin-resource-policy': 'cross-origin',
        'access-control-allow-origin': '*',
      })
      .type(wanted.endsWith('.json') ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8')
      .send(Buffer.from(bytes));
  });
}
