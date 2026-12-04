import { NextResponse, type NextRequest } from 'next/server';
import { prisma } from '@jewelry/db';
import { cadStorage } from '../../../../../lib/cad-storage';
import { foundryName } from '../../../../../lib/env';
import { foundryCadFile, foundryOrder } from '../../../../../lib/foundry';
import { makerStl } from '../../../../../lib/maker';
import { isFoundry } from '../../../../../lib/session';

const attachment = (name: string) => `attachment; filename="${name.replace(/[^\w .()-]/g, '_')}"`;

/**
 * GET /api/foundry/:id/:file — a maker-pack file for a piece sent to the platform's foundry:
 * metal.stl or stones.stl (the engine's model), or cad (a library ring's own file). Workshop only.
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string; file: string }> }) {
  if (!(await isFoundry())) return NextResponse.json({ error: 'Sign in again.' }, { status: 401 });
  const { id, file } = await params;
  const row = await foundryOrder(prisma, foundryName(), id);
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  if (file === 'cad') {
    const cad = await foundryCadFile(prisma, row);
    if (!cad) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    const bytes = await cadStorage().get(cad.storageKey);
    return new NextResponse(bytes as BodyInit, {
      headers: {
        'content-type': 'application/octet-stream',
        'content-disposition': attachment(`${row.jobBagNumber} ${cad.name}.${cad.format === 'STL' ? 'stl' : '3dm'}`),
        'cache-control': 'private, no-store',
      },
    });
  }

  const part = file === 'metal.stl' ? 'metal' : file === 'stones.stl' ? 'stones' : null;
  if (!part || !row.engine) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  let bytes: Uint8Array;
  try {
    bytes = await makerStl(row.engine.kind, row.engine.design, part, row.jobBagNumber);
  } catch {
    return NextResponse.json({ error: 'The engine could not rebuild this design.' }, { status: 422 });
  }
  if (part === 'stones' && bytes.length <= 84) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return new NextResponse(bytes as BodyInit, {
    headers: {
      'content-type': 'model/stl',
      'content-disposition': attachment(`${row.jobBagNumber} ${part}.stl`),
      'cache-control': 'private, no-store',
    },
  });
}
