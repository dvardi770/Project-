import { NextResponse, type NextRequest } from 'next/server';
import { prisma, type CadKind } from '@jewelry/db';
import { sameOrigin } from '../../../../lib/billing-http';
import { cadStorage } from '../../../../lib/cad-storage';
import { addFiles, ARCHIVE_FILE, DESIGN_FILE, MAX_FILE_BYTES } from '../../../../lib/designs';
import { currentTenant } from '../../../../lib/session';

/** The CAD reader needs Node, not the edge runtime. */
export const runtime = 'nodejs';

/**
 * POST /api/designs/upload  (multipart: file, folder, kind = RING | BAND | AUTO)
 * Checks one .3dm or STL file, or each one in a .zip, and keeps the new rings and bands.
 * Answers { results: [...], ignored } (ignored: other files in a .zip). See lib/designs.ts.
 */
export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const tenant = await currentTenant();
  if (!tenant) return NextResponse.json({ error: 'Sign in again.' }, { status: 401 });
  const form = await request.formData().catch(() => null);
  const file = form?.get('file');
  if (!form || !(file instanceof File)) return NextResponse.json({ error: 'No file was sent.' }, { status: 400 });
  if (!DESIGN_FILE.test(file.name) && !ARCHIVE_FILE.test(file.name)) {
    return NextResponse.json({ error: 'Only .3dm, STL and .zip files can be added.' }, { status: 400 });
  }
  if (file.size > MAX_FILE_BYTES) return NextResponse.json({ error: 'This file is larger than 200 MB.' }, { status: 413 });
  const kind = String(form.get('kind') ?? 'AUTO');
  const chosenKind: CadKind | null = kind === 'RING' || kind === 'BAND' ? kind : null;
  try {
    const added = await addFiles({ db: prisma, storage: cadStorage() }, tenant.id, {
      bytes: new Uint8Array(await file.arrayBuffer()),
      fileName: file.name,
      folder: String(form.get('folder') ?? '') || null,
      chosenKind,
    });
    // A .zip that could not be unpacked: nothing in it was added.
    if (added.error) return NextResponse.json({ error: added.error }, { status: 422 });
    return NextResponse.json({ results: added.results, ignored: added.ignored });
  } catch (err) {
    console.error('[designs]', err);
    return NextResponse.json({ error: 'The file could not be saved. Please try again.' }, { status: 500 });
  }
}
