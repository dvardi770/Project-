import { NextResponse, type NextRequest } from 'next/server';
import { prisma } from '@jewelry/db';
import { sameOrigin } from '../../../../lib/billing-http';
import { knownFiles } from '../../../../lib/designs';
import { currentTenant } from '../../../../lib/session';

/**
 * POST /api/designs/check  { hashes: string[] }
 * Which of these files (by SHA-256) the library already has, so the page does not send them again.
 */
export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const tenant = await currentTenant();
  if (!tenant) return NextResponse.json({ error: 'Sign in again.' }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { hashes?: unknown } | null;
  const hashes = Array.isArray(body?.hashes) ? body.hashes.filter((h): h is string => typeof h === 'string') : [];
  return NextResponse.json({ known: await knownFiles(prisma, tenant.id, hashes) });
}
