'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { prisma } from '@jewelry/db';
import { isFoundry } from '../../../lib/session';
import { addAddress, addStore, replaceKey, type AddedStore } from '../../../lib/stores';
import { parseNewStore } from '../../../lib/stores-shared';

const AGAIN = 'Sign in to the Workshop again.';

export interface AddStoreState {
  error?: string;
  /** What was typed, kept in the form when something needs changing. */
  values?: { name: string; address: string; fee: string };
  /** The new store and its keys, shown once on the page and never again. */
  added?: AddedStore;
}

export async function addStoreAction(_previous: AddStoreState, formData: FormData): Promise<AddStoreState> {
  if (!(await isFoundry())) return { error: AGAIN };
  const values = { name: String(formData.get('name') ?? ''), address: String(formData.get('address') ?? ''), fee: String(formData.get('fee') ?? '') };
  const parsed = parseNewStore({ ...values, platform: formData.get('platform') });
  if (!parsed.ok) return { error: parsed.error, values };
  const result = await addStore(prisma, parsed.store);
  if (!result.ok) return { error: result.error, values };
  revalidatePath('/foundry/stores');
  return { added: { store: result.store, signInKey: result.signInKey, websiteKey: result.websiteKey } };
}

export interface KeyState {
  error?: string;
  /** The new key, shown once. */
  key?: string;
}

export async function replaceKeyAction(_previous: KeyState, formData: FormData): Promise<KeyState> {
  if (!(await isFoundry())) return { error: AGAIN };
  const tenantId = z.uuid().safeParse(formData.get('storeId'));
  const kind = z.enum(['SECRET', 'PUBLISHABLE']).safeParse(formData.get('kind'));
  if (!tenantId.success || !kind.success) return { error: 'Store not found.' };
  const result = await replaceKey(prisma, tenantId.data, kind.data);
  if (!result.ok) return { error: result.error };
  revalidatePath(`/foundry/stores/${tenantId.data}`);
  return { key: result.key };
}

export interface AddressState {
  error?: string;
  ok?: string;
  /** What was typed, kept when it needs changing. */
  typed?: string;
}

export async function addAddressAction(_previous: AddressState, formData: FormData): Promise<AddressState> {
  if (!(await isFoundry())) return { error: AGAIN };
  const tenantId = z.uuid().safeParse(formData.get('storeId'));
  if (!tenantId.success) return { error: 'Store not found.' };
  const typed = String(formData.get('address') ?? '');
  const result = await addAddress(prisma, tenantId.data, typed);
  if (!result.ok) return { error: result.error, typed };
  revalidatePath(`/foundry/stores/${tenantId.data}`);
  revalidatePath('/foundry/stores');
  return { ok: `Added ${result.added.join(' and ')}.` };
}
