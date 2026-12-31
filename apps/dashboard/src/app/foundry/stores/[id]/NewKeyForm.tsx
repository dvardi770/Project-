'use client';

import { useActionState } from 'react';
import { replaceKeyAction, type KeyState } from '../actions';
import { KeyBox } from '../KeyBox';

/** Makes a new key of one kind; the old one stops working. The new key is shown once. */
export function NewKeyForm({ storeId, kind, label, warning }: { storeId: string; kind: 'SECRET' | 'PUBLISHABLE'; label: string; warning: string }) {
  const [state, action, pending] = useActionState<KeyState, FormData>(replaceKeyAction, {});
  if (state.key) {
    return (
      <div className="notice ok" role="status">
        <p style={{ marginTop: 0 }}>New {label.toLowerCase()} made. Copy it now: it is shown only this once. The old one no longer works.</p>
        <KeyBox label={label} value={state.key} />
      </div>
    );
  }
  return (
    <form
      action={action}
      onSubmit={(e) => {
        if (!window.confirm(warning)) e.preventDefault();
      }}
    >
      <input type="hidden" name="storeId" value={storeId} />
      <input type="hidden" name="kind" value={kind} />
      <button type="submit" className="btn small ghost" disabled={pending}>
        {pending ? 'Making…' : `Make a new ${label.toLowerCase()}`}
      </button>
      {state.error ? (
        <p className="hold-note" role="alert">
          {state.error}
        </p>
      ) : null}
    </form>
  );
}
