'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { prisma } from '@jewelry/db';
import { cadStorage } from '../../lib/cad-storage';
import { removeDesign, settleKind } from '../../lib/designs';
import { EternityError, renameEternityStyle, stopUsingForEternity, useForEternity } from '../../lib/eternity';
import { shopPricing } from '../../lib/env';
import { addToShop, removeFromShop, ShopError, suggestedForShop } from '../../lib/shop';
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

export interface ShopActionState {
  ok?: string;
  error?: string;
}

/**
 * Adds the ticked rings to the shop, or (with all=1) every suggested ring in the library that is not
 * there yet. Their 3D is prepared in the background; they appear in the shop when it is ready.
 */
export async function addToShopAction(_previous: ShopActionState, formData: FormData): Promise<ShopActionState> {
  const tenant = await requireTenant();
  const ids = formData.get('all') === '1'
    ? await suggestedForShop(prisma, tenant.id)
    : formData.getAll('id').map(String).filter((v) => Id.safeParse(v).success);
  if (!ids.length) return { error: 'No rings were ticked.' };
  try {
    const r = await addToShop(prisma, tenant.id, ids, shopPricing());
    revalidatePath('/designs');
    const parts = [
      r.added.length ? `${r.added.length === 1 ? '1 ring' : `${r.added.length} rings`} added to the shop. Each appears there once its 3D is ready (about a minute for the first, then a few seconds each).` : '',
      r.alreadyListed ? `${r.alreadyListed} already in the shop.` : '',
      r.skipped.length ? `${r.skipped.length} could not go in: ${r.skipped.slice(0, 3).map((s) => `${s.name} (${s.reason})`).join('; ')}${r.skipped.length > 3 ? '…' : ''}` : '',
    ].filter(Boolean);
    return r.added.length || r.alreadyListed ? { ok: parts.join(' ') } : { error: parts.join(' ') || 'Nothing was added.' };
  } catch (err) {
    if (err instanceof ShopError) return { error: err.message };
    throw err;
  }
}

/** Takes one ring out of the shop. */
export async function removeFromShopAction(formData: FormData): Promise<void> {
  const tenant = await requireTenant();
  const id = Id.safeParse(formData.get('id'));
  if (!id.success) return;
  await removeFromShop(prisma, tenant.id, [id.data]);
  revalidatePath('/designs');
}

export interface EternityActionState {
  ok?: string;
  error?: string;
}

/**
 * Makes a band an eternity builder style (or switches it back on, or tries it again). Its 3D is
 * prepared in the background; the builder lists it when that is done.
 */
export async function useForEternityAction(_previous: EternityActionState, formData: FormData): Promise<EternityActionState> {
  const tenant = await requireTenant();
  const id = Id.safeParse(formData.get('id'));
  if (!id.success) return { error: 'No band was chosen.' };
  try {
    const name = await useForEternity(prisma, tenant.id, id.data);
    revalidatePath('/designs');
    return { ok: `“${name}” goes in the eternity builder once it is prepared (usually within a few minutes).` };
  } catch (err) {
    if (err instanceof EternityError) return { error: err.message };
    throw err;
  }
}

/** Takes a style out of the eternity builder. */
export async function stopUsingForEternityAction(formData: FormData): Promise<void> {
  const tenant = await requireTenant();
  const id = Id.safeParse(formData.get('style'));
  if (!id.success) return;
  await stopUsingForEternity(prisma, tenant.id, id.data);
  revalidatePath('/designs');
}

/** Renames a style. */
export async function renameEternityStyleAction(formData: FormData): Promise<void> {
  const tenant = await requireTenant();
  const id = Id.safeParse(formData.get('style'));
  const name = formData.get('name');
  if (!id.success || typeof name !== 'string') return;
  await renameEternityStyle(prisma, tenant.id, id.data, name);
  revalidatePath('/designs');
}

