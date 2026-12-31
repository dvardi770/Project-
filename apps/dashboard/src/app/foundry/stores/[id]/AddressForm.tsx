'use client';

import { useActionState } from 'react';
import { addAddressAction, type AddressState } from '../actions';

export function AddressForm({ storeId }: { storeId: string }) {
  const [state, action, pending] = useActionState<AddressState, FormData>(addAddressAction, {});
  return (
    <form action={action} className="row-actions">
      <input type="hidden" name="storeId" value={storeId} />
      <label className="field">
        <span>Another web address</span>
        <input
          name="address"
          required
          placeholder="e.g. shop.smithjewelers.com"
          autoComplete="off"
          spellCheck={false}
          defaultValue={state.typed}
        />
      </label>
      <button type="submit" className="btn small" disabled={pending} style={{ alignSelf: 'end' }}>
        {pending ? 'Adding…' : 'Add it'}
      </button>
      {state.ok ? (
        <span className="small" role="status" style={{ alignSelf: 'end' }}>
          {state.ok}
        </span>
      ) : null}
      {state.error ? (
        <p className="hold-note" role="alert" style={{ flexBasis: '100%' }}>
          {state.error}
        </p>
      ) : null}
    </form>
  );
}
