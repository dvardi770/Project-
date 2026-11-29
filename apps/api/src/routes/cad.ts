/**
 * GET /builder/cad/:settingId/:version/:file — the 3D of a ring added to the shop from the design
 * library: the files the worker converted from its CAD file (rings.json, rings.b64.txt), which the
 * viewer (/builder/viewer.html) draws. Only for settings in the shop whose 3D is ready; the version
 * in the path changes whenever the 3D is made again, so a file can be cached for good.
 *
 * The converted mesh is what any 3D view hands the browser anyway. The CAD file itself, its id
 * and the store's library are never served here.
 */
import type { FastifyInstance } from 'fastify';
import { convertedKey, CONVERTED_FILES, type ConvertedFile } from '@jewelry/shared/cad-storage';
import { isCadDesign } from '@jewelry/shared/library-design';
import type { AppDeps } from '../common/context';

export const CAD_PATH = '/builder/cad';

export async function cadRoutes(app: FastifyInstance, deps: AppDeps): Promise<void> {
  app.get(`${CAD_PATH}/:settingId/:version/:file`, async (request, reply) => {
    const { settingId, version, file } = request.params as { settingId: string; version: string; file: string };
    const notFound = () => reply.status(404).type('text/plain').send('Not found.');
    if (!/^[0-9a-f-]{36}$/.test(settingId) || !/^\d+$/.test(version)) return notFound();
    // The viewer also asks for fit.json (head and shank fit, for rings built from parts): a library
    // ring is one piece, so there is nothing to fit.
    if (file === 'fit.json') return reply.headers({ 'cache-control': 'public, max-age=31536000, immutable', 'access-control-allow-origin': '*' }).type('application/json').send('{}');
    if (!CONVERTED_FILES.includes(file as ConvertedFile)) return notFound();
    if (!deps.cadStorage) return notFound();
    const setting = await deps.db.virtualSetting.findFirst({ where: { id: settingId, isActive: true }, select: { tenantId: true, cadId: true, design: true } });
    if (!setting?.tenantId || !isCadDesign(setting.design) || String(setting.design.cad.version) !== version) return notFound();
    const cadFile = await deps.db.cadFile.findFirst({ where: { id: setting.cadId, tenantId: setting.tenantId }, select: { sha256: true } });
    if (!cadFile) return notFound();
    let bytes: Uint8Array;
    try {
      bytes = await deps.cadStorage.get(convertedKey(setting.tenantId, cadFile.sha256, file as ConvertedFile));
    } catch (err) {
      request.log.warn({ err }, 'converted CAD file missing');
      return notFound();
    }
    return reply
      .headers({
        'cache-control': 'public, max-age=31536000, immutable',
        'x-content-type-options': 'nosniff',
        'cross-origin-resource-policy': 'cross-origin',
        'access-control-allow-origin': '*',
      })
      .type(file.endsWith('.json') ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8')
      .send(Buffer.from(bytes));
  });
}
