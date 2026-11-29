import { NextResponse, type NextRequest } from 'next/server';
import { prisma } from '@jewelry/db';
import { cadStorage } from '../../../../../lib/cad-storage';
import { currentTenant } from '../../../../../lib/session';

/** GET /api/designs/:id/file — the store's own CAD file (.3dm or STL), as uploaded. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const tenant = await currentTenant();
  if (!tenant) return NextResponse.json({ error: 'Sign in again.' }, { status: 401 });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const row = await prisma.cadFile.findFirst({ where: { id, tenantId: tenant.id }, select: { name: true, storageKey: true, format: true } });
  if (!row?.storageKey) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const bytes = await cadStorage().get(row.storageKey);
  return new NextResponse(bytes as BodyInit, {
    headers: {
      'content-type': 'application/octet-stream',
      'content-disposition': `attachment; filename="${row.name.replace(/[^\w .()-]/g, '_')}.${row.format === 'STL' ? 'stl' : '3dm'}"`,
      'cache-control': 'private, no-store',
    },
  });
}
