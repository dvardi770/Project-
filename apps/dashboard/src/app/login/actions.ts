'use server';

import { redirect } from 'next/navigation';
import { FOUNDRY_KEY_MIN, foundryKeyState } from '../../lib/env';
import { signIn, signInFoundry, signOut } from '../../lib/session';

export interface LoginState {
  error?: string;
}

export async function signInAction(_previous: LoginState, formData: FormData): Promise<LoginState> {
  const key = String(formData.get('key') ?? '');
  // The platform owner's foundry key opens the Workshop.
  if (await signInFoundry(key)) redirect('/foundry');
  if (await signIn(key)) redirect('/fulfillment');
  // A key that is not a store's (sk_…) was meant for the Workshop: when the Workshop is switched
  // off, say why, so the owner can fix it. Nothing is open then, so this gives nothing away.
  if (!key.trim().startsWith('sk_')) {
    const state = foundryKeyState();
    if (state === 'too-short') {
      return {
        error: `The Workshop key set on this dashboard (FOUNDRY_KEY) is shorter than ${FOUNDRY_KEY_MIN} characters, so the Workshop is switched off. Set a longer one; the dashboard restarts with it.`,
      };
    }
    if (state === 'unset') {
      return {
        error: 'That key was not recognised. Store keys start with sk_. The Workshop key works once FOUNDRY_KEY is set on this dashboard (not the API) and the dashboard has restarted.',
      };
    }
    return { error: 'That key was not recognised.' };
  }
  // One message for every store key that fails: it must not reveal whether a key exists.
  return { error: 'That key was not recognised. Use your secret key, which starts with sk_.' };
}

export async function signOutAction(): Promise<void> {
  await signOut();
  redirect('/login');
}
