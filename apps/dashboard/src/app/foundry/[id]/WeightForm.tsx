'use client';

import { useActionState } from 'react';
import { recordWeightsAction, type WeightState } from './actions';

export function WeightForm({ orderId, cadGrams, castGrams }: { orderId: string; cadGrams: number | null; castGrams: number | null }) {
  const [state, action, pending] = useActionState<WeightState, FormData>(recordWeightsAction, {});
  return (
    <form action={action} className="weights">
      <input type="hidden" name="orderId" value={orderId} />
      <label className="field">
        <span>Model maker&rsquo;s CAD (grams of this metal)</span>
        <input name="cadGrams" inputMode="decimal" defaultValue={cadGrams?.toFixed(2) ?? ''} placeholder="e.g. 3.42" />
      </label>
      <label className="field">
        <span>Finished casting (grams)</span>
        <input name="castGrams" inputMode="decimal" defaultValue={castGrams?.toFixed(2) ?? ''} placeholder="e.g. 3.60" />
      </label>
      <div className="row-actions">
        <button type="submit" className="btn small" disabled={pending}>
          {pending ? 'Saving…' : 'Save weights'}
        </button>
        {state.ok ? (
          <span className="small" role="status">
            {state.ok}
          </span>
        ) : null}
      </div>
      {state.error ? (
        <p className="hold-note" role="alert">
          {state.error}
        </p>
      ) : null}
    </form>
  );
}
