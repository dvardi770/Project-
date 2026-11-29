import { NextResponse, type NextRequest } from 'next/server';
import { prisma, type CadKind } from '@jewelry/db';
import { sameOrigin } from '../../../../lib/billing-http';
import { cadStorage } from '../../../../lib/cad-storage';
import { addDesign, MAX_FILE_BYTES } from '../../../../lib/designs';
import { currentTenant } from '../../../../lib/session';

/** The CAD reader needs Node, not the edge runtime. */
export const runtime = 'nodejs';

/**
 * POST /api/designs/upload  (multipart: file, folder, kind = RING | BAND | AUTO)
 * Checks one .3dm file and keeps it when it is a new ring or band. See lib/designs.ts.
 */
export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const tenant = await currentTenant();
  if (!tenant) return NextResponse.json({ error: 'Sign in again.' }, { status: 401 });
  const form = await request.formData().catch(() => null);
  const file = form?.get('file');
  if (!form || !(file instanceof File)) return NextResponse.json({ error: 'No file was sent.' }, { status: 400 });
  if (!/\.3dm$/i.test(file.name)) return NextResponse.json({ error: 'Only Rhino .3dm files can be added.' }, { status: 400 });
  if (file.size > MAX_FILE_BYTES) return NextResponse.json({ error: 'This file is larger than 200 MB.' }, { status: 413 });
  const kind = String(form.get('kind') ?? 'AUTO');
  const chosenKind: CadKind | null = kind === 'RING' || kind === 'BAND' ? kind : null;
  try {
    const result = await addDesign({ db: prisma, storage: cadStorage() }, tenant.id, {
      bytes: new Uint8Array(await file.arrayBuffer()),
      fileName: file.name,
      folder: String(form.get('folder') ?? '') || null,
      chosenKind,
    });
    return NextResponse.json(result);
  } catch (err) {
    console.error('[designs]', err);
    return NextResponse.json({ error: 'The file could not be saved. Please try again.' }, { status: 500 });
  }
}
