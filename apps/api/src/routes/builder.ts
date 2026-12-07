/**
 * GET /builder/ring-builder.html, /builder/band-builder.html and their engine (/builder/engine/*.mjs):
 * the 3D builders, served by the API so a store can show them in a frame (the WordPress plugin's
 * [jewelry_ring_builder] and [jewelry_band_builder]) without hosting them anywhere else.
 * GET /builder/eternity-builder.html: eternity bands from the store's own styles (routes/eternity.ts).
 * GET /builder/viewer.html: one setting in live 3D, and the photo studio that draws the shop's
 * photos (Setting.live).
 * Only these files are served; nothing else in the folder.
 */
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AppDeps } from '../common/context';

const PAGES = new Set(['ring-builder.html', 'band-builder.html', 'eternity-builder.html', 'viewer.html']);
/** The 3D engine's viewer and photo studio, which the shop frames for settings drawn live. */
export const VIEWER_PATH = '/builder/viewer.html';

export async function builderRoutes(app: FastifyInstance, deps: AppDeps): Promise<void> {
  const dir = deps.config.builderDir;
  let engineFiles: Set<string> | null = null;
  const engine = async () => (engineFiles ??= new Set((await readdir(join(dir, 'engine')).catch(() => [])).filter((f) => f.endsWith('.mjs'))));

  // Browsers check for a newer copy on every visit (no-cache with an ETag: unchanged files come back
  // as a short 304), so a deploy reaches everyone at once: the pages and their engine modules can
  // never mix versions or keep showing an earlier look.
  const headers = { 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'cross-origin' };
  const send = (request: FastifyRequest, reply: FastifyReply, type: string, body: string | Buffer, extra: Record<string, string> = {}) => {
    const etag = `"${createHash('sha1').update(body).digest('hex')}"`;
    reply.headers({ ...headers, ...extra, etag });
    if (request.headers['if-none-match'] === etag) return reply.status(304).send();
    return reply.type(type).send(body);
  };

  app.get('/builder/:page', async (request, reply) => {
    const { page } = request.params as { page: string };
    if (!PAGES.has(page)) return reply.status(404).type('text/plain').send('Not found.');
    let body: string;
    try {
      body = await readFile(join(dir, page), 'utf8');
    } catch {
      return reply.status(404).type('text/plain').send('The builders are not installed on this server.');
    }
    // The pages are written as fragments (the artifact host wraps them); make a whole document.
    if (!/^\s*<!doctype/i.test(body)) {
      // Always light: browsers that darken pages on their own leave a page marked "only light" alone.
      body = `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n<meta name="color-scheme" content="only light">\n</head>\n<body>\n${body}\n</body>\n</html>\n`;
    }
    return send(request, reply, 'text/html; charset=utf-8', body);
  });

  app.get('/builder/engine/:file', async (request, reply) => {
    const { file } = request.params as { file: string };
    if (!(await engine()).has(file)) return reply.status(404).type('text/plain').send('Not found.');
    return send(request, reply, 'text/javascript; charset=utf-8', await readFile(join(dir, 'engine', file)), { 'access-control-allow-origin': '*' });
  });
}
