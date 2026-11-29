'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { prisma } from '@jewelry/db';
import { cadStorage } from '../../lib/cad-storage';
import { removeDesign, settleKind } from '../../lib/designs';
import { requireTenant } from '../../lib/session';

const Id = z.uuid();

/** "It's a ring" / "It's a band" on a file the reader was unsure of. */
export async function settleKindAction(formData: FormData): Promise<void> {
  const tenant = await requireTenant();
  const id = Id.safeParse(formData.get('id'));
  const kind = formData.get('kind');
  if (!id.success || (kind !== 'RING' && kind !== 'BAND')) return;
  await settleKind(prisma, tenant.id, id.data, kind);
  revalidatePath('/designs');
}

/** Takes a file out of the library; a skipped file's record goes too, so it can be uploaded again. */
export async function removeDesignAction(formData: FormData): Promise<void> {
  const tenant = await requireTenant();
  const id = Id.safeParse(formData.get('id'));
  if (!id.success) return;
  await removeDesign({ db: prisma, storage: cadStorage() }, tenant.id, id.data);
  revalidatePath('/designs');
}
