'use client';

import Link from 'next/link';
import { useActionState, useState } from 'react';
import type { PlatformType } from '@jewelry/db';
import { ADDRESS_HINT, PLATFORMS, PLATFORM_LABEL } from '../../../../lib/stores-shared';
import { addStoreAction, type AddStoreState } from '../actions';
import { KeyBox } from '../KeyBox';
import { NextSteps, type Addresses } from '../NextSteps';

export function AddStoreForm({ addresses, defaultFee }: { addresses: Addresses; defaultFee: number }) {
  const [state, action, pending] = useActionState<AddStoreState, FormData>(addStoreAction, {});
  const [platform, setPlatform] = useState<PlatformType>('WOOCOMMERCE');

  if (state.added) {
    const { store, signInKey, websiteKey } = state.added;
    return (
      <>
        <div className="notice ok" role="status">
          <strong>{store.name}</strong> is added. Copy the {websiteKey ? 'two keys' : 'key'} below now: {websiteKey ? 'they are' : 'it is'}{' '}
          shown only this once. A lost key is replaced on the store&rsquo;s page, not shown again.
        </div>
        <div className="card">
          <h2>Their keys</h2>
          <KeyBox label="Sign-in key (for their dashboard)" value={signInKey} />
          {websiteKey ? (
            <KeyBox
              label="Website key (for their ring builder)"
              value={websiteKey}
              help={`Works only on ${store.hosts.join(' and ')}. Safe to put in their web pages.`}
            />
          ) : null}
        </div>
        <div className="card">
          <h2>What happens next</h2>
          <NextSteps platform={store.platform} websiteKey={websiteKey} addresses={addresses} />
        </div>
        <div className="row-actions">
          <Link className="btn" href={`/foundry/stores/${store.id}`}>
            Open {store.name}
          </Link>
          <a className="btn ghost" href="/foundry/stores/new">
            Add another store
          </a>
        </div>
      </>
    );
  }

  const hint = ADDRESS_HINT[platform];
  return (
    <form action={action} className="card">
      <div className="grid2">
        <label className="field">
          <span>Store name</span>
          <input name="name" required maxLength={80} placeholder="e.g. Smith Jewelers" autoComplete="off" defaultValue={state.values?.name} />
        </label>
        <label className="field">
          <span>Where their shop runs</span>
          <select name="platform" value={platform} onChange={(e) => setPlatform(e.target.value as PlatformType)}>
            {PLATFORMS.map((p) => (
              <option key={p} value={p}>
                {PLATFORM_LABEL[p]}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>{hint.label}</span>
          <input
            name="address"
            required
            placeholder={`e.g. ${hint.example}`}
            autoComplete="off"
            spellCheck={false}
            defaultValue={state.values?.address}
          />
        </label>
        <label className="field">
          <span>Fee on each sale (%)</span>
          <input
            name="fee"
            inputMode="decimal"
            placeholder={`Leave empty for your usual ${defaultFee}%`}
            autoComplete="off"
            defaultValue={state.values?.fee}
          />
        </label>
      </div>
      <p className="muted small">
        They start on a free trial: their ring builder works at once, and stays free until they subscribe on their Billing page.
        {platform === 'SHOPIFY' ? ' Shopify stores get only a sign-in key: their ring builder goes through your Shopify app.' : ' They get a sign-in key for their dashboard and a website key for their ring builder.'}
      </p>
      {state.error ? (
        <p className="notice error" role="alert">
          {state.error}
        </p>
      ) : null}
      <div className="row-actions">
        <button type="submit" className="btn" disabled={pending}>
          {pending ? 'Adding…' : 'Add the store'}
        </button>
        <Link href="/foundry/stores" className="muted small">
          Cancel
        </Link>
      </div>
    </form>
  );
}
