'use client';

/** "Use in the eternity builder" on a band (or "Use it again" / "Try again"), with what happened. */
import { useActionState } from 'react';
import { useForEternityAction, type EternityActionState } from './actions';

export function EternityButton({ id, name, label }: { id: string; name: string; label: string }) {
  const [state, action, pending] = useActionState<EternityActionState, FormData>(useForEternityAction, {});
  return (
    <form action={action} className="order-main">
      <input type="hidden" name="id" value={id} />
      <button type="submit" className="btn small" style={{ justifySelf: 'start' }} disabled={pending} aria-label={`${label}: ${name}`}>
        {pending ? 'Adding…' : label}
      </button>
      {state.ok ? <span className="small" role="status">{state.ok}</span> : null}
      {state.error ? <span className="small hold-note" role="alert">{state.error}</span> : null}
    </form>
  );
}
