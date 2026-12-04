'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { prisma } from '@jewelry/db';
import { foundryName } from '../../../lib/env';
import { recordWeights } from '../../../lib/foundry';
import { isFoundry } from '../../../lib/session';

export interface WeightState {
  ok?: string;
  error?: string;
}

const gramsField = (value: FormDataEntryValue | null): number | null | undefined => {
  const text = String(value ?? '').trim().replace(',', '.');
  if (!text) return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : undefined;
};

export async function recordWeightsAction(_previous: WeightState, formData: FormData): Promise<WeightState> {
  if (!(await isFoundry())) return { error: 'Sign in to the Workshop again.' };
  const orderId = z.uuid().safeParse(formData.get('orderId'));
  if (!orderId.success) return { error: 'Order not found.' };
  const cadGrams = gramsField(formData.get('cadGrams'));
  const castGrams = gramsField(formData.get('castGrams'));
  if (cadGrams === undefined || castGrams === undefined) return { error: 'Write the weights in grams, like 3.42.' };

  const result = await recordWeights(prisma, foundryName(), orderId.data, { cadGrams, castGrams });
  if (!result.ok) return { error: result.message };
  revalidatePath('/foundry');
  revalidatePath(`/foundry/${orderId.data}`);
  return { ok: 'Saved.' };
}
