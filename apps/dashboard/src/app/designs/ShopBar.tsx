'use client';

/**
 * The Rings tab's shop bar: adds the ticked rings (the checkboxes in the table belong to this form)
 * or every suggested ring in the library, in one press.
 */
import { useActionState } from 'react';
import { addToShopAction, type ShopActionState } from './actions';

export function ShopBar({ ticked, suggested, priced }: { ticked: number; suggested: number; priced: boolean }) {
  const [state, action, pending] = useActionState<ShopActionState, FormData>(addToShopAction, {});
  return (
    <section className="card shop-bar" aria-labelledby="to-the-shop">
      <h2 id="to-the-shop">To the shop</h2>
      <p className="muted small" style={{ marginTop: 0 }}>
        Rings with a seat for a centre diamond can go in your ring builder. Each comes with a name, style, diamond and
        price worked out from its file; likely one-offs (names, custom pieces) are not ticked. Their photos, 360° and 3D
        are made from the CAD file.
      </p>
      {!priced ? (
        <p className="notice warn" role="status">
          There is no gold price from the last few days yet, so rings cannot be priced. Set up daily metal prices first.
        </p>
      ) : null}
      <form id="shop-form" action={action} className="row-actions">
        <button type="submit" className="btn" disabled={pending || !priced || ticked === 0}>
          {pending ? 'Adding…' : `Add the ticked rings to the shop${ticked ? ` (${ticked} on this page)` : ''}`}
        </button>
        <button type="submit" name="all" value="1" className="btn ghost" disabled={pending || !priced || suggested === 0}>
          Add all {suggested} suggested rings
        </button>
      </form>
      {state.ok ? (
        <p className="notice ok" role="status">
          {state.ok}
        </p>
      ) : null}
      {state.error ? (
        <p className="notice error" role="alert">
          {state.error}
        </p>
      ) : null}
    </section>
  );
}
