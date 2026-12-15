import type { Metadata } from 'next';
import Link from 'next/link';
import { prisma } from '@jewelry/db';
import { Shell } from '../../components/Shell';
import type { CadFacts } from '../../lib/cad';
import { FORMAT_LABEL, KIND_LABEL, STATUS_LABEL, librarySummary, listDesigns, type LibraryView } from '../../lib/designs';
import { shopPricing } from '../../lib/env';
import { eternityFit, eternityStates, filesOnOrder, type EternityState } from '../../lib/eternity';
import { requireTenant } from '../../lib/session';
import { latestPrices, shopFit, shopStates, suggestedForShop, variantsFor, type ShopState } from '../../lib/shop';
import { removeDesignAction, removeFromShopAction, renameEternityStyleAction, settleKindAction, stopUsingForEternityAction } from './actions';
import { EternityButton } from './EternityButton';
import { ShopBar } from './ShopBar';
import { Uploader } from './Uploader';

export const metadata: Metadata = { title: 'Designs' };

const VIEWS: { view: LibraryView; label: string }[] = [
  { view: 'rings', label: 'Rings' },
  { view: 'bands', label: 'Bands' },
  { view: 'check', label: 'Need a look' },
  { view: 'skipped', label: 'Skipped' },
];

const STYLE_LABEL: Record<string, string> = {
  SOLITAIRE: 'Solitaire', HALO: 'Halo', HIDDEN_HALO: 'Hidden halo', PAVE: 'Pavé', THREE_STONE: 'Three stone', SIDE_STONE: 'Side stones',
  BEZEL: 'Bezel', CHANNEL: 'Channel', VINTAGE: 'Vintage', TENSION: 'Tension', CATHEDRAL: 'Cathedral', OTHER: 'Other',
};

const usd = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

const day = (date: Date) => date.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function mb(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (bytes < 1e5) return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
  return `${(bytes / 1e6).toFixed(bytes >= 1e7 ? 0 : 1)} MB`;
}

function describe(facts: CadFacts | null): string {
  if (!facts) return '';
  const [, mid, big] = facts.sizeMm;
  if (facts.format === 'stl') return `${big.toFixed(1)} × ${mid.toFixed(1)} mm`;
  const stones = facts.stones === 0 ? 'no stones' : facts.stones === 1 ? '1 stone' : `${facts.stones} stones`;
  const centre = facts.stoneSizesMm[0] ? `, largest ${facts.stoneSizesMm[0].toFixed(1)} mm` : '';
  return `${big.toFixed(1)} × ${mid.toFixed(1)} mm, ${stones}${centre}`;
}

export default async function DesignsPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const tenant = await requireTenant();
  const requested = (await searchParams).view;
  const view: LibraryView = VIEWS.some((v) => v.view === requested) ? (requested as LibraryView) : 'rings';
  const [summary, rows] = await Promise.all([librarySummary(prisma, tenant.id), listDesigns(prisma, tenant.id, view)]);
  const count: Record<LibraryView, number> = { rings: summary.rings, bands: summary.bands, check: summary.check, skipped: summary.skipped };

  // The Rings tab: where each ring stands in the shop, and what it would go in as.
  const rings = view === 'rings';
  const [states, suggested, prices] = rings
    ? await Promise.all([shopStates(prisma, tenant.id, rows.map((r) => r.id)), suggestedForShop(prisma, tenant.id), latestPrices(prisma)])
    : [new Map<string, ShopState>(), [] as string[], {}];
  const pricing = rings ? shopPricing() : null;
  // The Bands tab: where each band stands in the eternity builder.
  const bands = view === 'bands';
  const eternity = bands ? await eternityStates(prisma, tenant.id, rows.map((r) => r.id)) : new Map<string, EternityState>();
  // Bands that an eternity band on order is made from stay in the library.
  const onOrder = bands ? await filesOnOrder(prisma, tenant.id, [...eternity.keys()]) : new Set<string>();
  const fits = new Map(rows.map((r) => [r.id, shopFit(r)]));
  const ticked = rows.filter((r) => {
    const fit = fits.get(r.id)!;
    return (states.get(r.id)?.state ?? 'none') === 'none' && fit.ok && !fit.suggestion.oneOff;
  }).length;

  return (
    <Shell tenant={tenant} current="/designs">
      <h1>Designs</h1>
      <p className="lede">
        Your ring and band CAD files (Rhino .3dm and STL). {plural(summary.rings, 'ring')} and {plural(summary.bands, 'band')} in the library
        {summary.otherFormats ? `, ${summary.otherFormats} of them also in a second format` : ''}
        {summary.bytes ? `, ${mb(summary.bytes)}` : ''}.
      </p>

      <Uploader />

      <nav className="tabs" aria-label="Library">
        {VIEWS.map((v) => (
          <Link key={v.view} href={`/designs?view=${v.view}`} aria-current={v.view === view ? 'page' : undefined}>
            {v.label} <span className="count">{count[v.view]}</span>
          </Link>
        ))}
      </nav>

      {rings && rows.length ? <ShopBar ticked={ticked} suggested={suggested.length} priced={!!prices.GOLD} /> : null}
      {bands && rows.length ? (
        <section className="card" aria-labelledby="eternity-builder">
          <h2 id="eternity-builder">Eternity builder</h2>
          <p className="muted small" style={{ marginTop: 0, marginBottom: 0 }}>
            Your eternity builder already has eleven styles (classic two-prong, shared prong, three-prong heart, basket,
            single prong, bar, U-prong, box, U-cut, bead channel and bezel). If you
            want more, an eternity band with one size of stone all the way round can be a style of your own. Shoppers
            then choose any stone shape, stone size, ring size and metal, and the band is made in that style: one file is
            enough for every shape and size. The builder shows finished prongs; the model maker gets the band as cast.
          </p>
        </section>
      ) : null}

      {rows.length === 0 ? (
        <div className="card">
          <p className="muted" style={{ margin: 0 }}>
            {view === 'check'
              ? 'Nothing needs a look.'
              : view === 'skipped'
                ? 'No files were skipped.'
                : `No ${view} yet. Add files above.`}
          </p>
        </div>
      ) : (
        <div className="card table-wrap" style={{ padding: 0 }}>
          <table>
            <thead>
              <tr>
                <th scope="col">Design</th>
                <th scope="col">What it is</th>
                <th scope="col">{view === 'skipped' ? 'Why it was skipped' : rings ? 'In the shop' : bands ? 'Eternity builder' : 'Status'}</th>
                <th scope="col">Action</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>
                    <span className="order-main">
                      <strong>{r.name}</strong>
                      {r.folder ? <span className="muted small">{r.folder}</span> : null}
                      <span className="muted small">
                        {FORMAT_LABEL[r.format]} · added {day(r.createdAt)} · {mb(r.sizeBytes)}
                      </span>
                      {r.duplicates.map((d) => (
                        <span key={d.id} className="small">
                          Also as {FORMAT_LABEL[d.format]}:{' '}
                          <a href={`/api/designs/${d.id}/file`} aria-label={`Download ${r.name} as ${FORMAT_LABEL[d.format]}`}>
                            download
                          </a>
                        </span>
                      ))}
                    </span>
                  </td>
                  <td>
                    <span className="order-main">
                      <strong>{KIND_LABEL[r.kind]}</strong>
                      <span className="small">{describe(r.facts as unknown as CadFacts | null)}</span>
                    </span>
                  </td>
                  {rings ? (
                    <td>
                      <ShopCell
                        id={r.id}
                        name={r.name}
                        state={states.get(r.id) ?? { state: 'none' }}
                        fit={fits.get(r.id)!}
                        prices={prices}
                        pricing={pricing!}
                      />
                    </td>
                  ) : bands ? (
                    <td>
                      <EternityCell id={r.id} name={r.name} state={eternity.get(r.id) ?? { state: 'none' }} fit={eternityFit(r)} />
                    </td>
                  ) : (
                  <td>
                    <span className="order-main">
                      <span className={`badge ${r.status === 'READY' ? 'ok' : r.status === 'CHECK_KIND' ? 'warn' : ''}`}>{STATUS_LABEL[r.status]}</span>
                      <span className="muted small">
                        {r.status === 'DUPLICATE'
                          ? r.duplicateOf
                            ? `Same as “${r.duplicateOf.name}”${r.duplicateOf.folder ? ` in ${r.duplicateOf.folder}` : ''}`
                            : 'The other file was removed'
                          : r.status === 'CHECK_KIND'
                            ? `Uploaded as ${r.chosenKind === 'RING' ? 'a ring' : 'a band'}, but reads as ${r.kind === 'RING' ? 'a ring' : 'a band'}: ${r.kindReason}`
                            : r.kindReason}
                      </span>
                    </span>
                  </td>
                  )}
                  <td>
                    <div className="row-actions">
                      {r.status === 'CHECK_KIND' ? (
                        <>
                          <form action={settleKindAction}>
                            <input type="hidden" name="id" value={r.id} />
                            <button type="submit" name="kind" value="RING" className="btn small">
                              It’s a ring
                            </button>
                          </form>
                          <form action={settleKindAction}>
                            <input type="hidden" name="id" value={r.id} />
                            <button type="submit" name="kind" value="BAND" className="btn small">
                              It’s a band
                            </button>
                          </form>
                        </>
                      ) : null}
                      {r.storageKey ? (
                        <a className="btn small ghost" href={`/api/designs/${r.id}/file`}>
                          Download
                        </a>
                      ) : null}
                      {onOrder.has(r.id) ? (
                        <span className="muted small" title="The workshop makes the bands ordered in its eternity style from this file.">
                          Kept: eternity bands on order
                        </span>
                      ) : (
                        <form action={removeDesignAction}>
                          <input type="hidden" name="id" value={r.id} />
                          <button type="submit" className="linklike" aria-label={`Remove ${r.name}`}>
                            Remove
                          </button>
                        </form>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows.length >= 300 ? <p className="muted small">Showing the 300 most recent.</p> : null}
    </Shell>
  );
}

/** A ring's place in the shop: in it, on its way, or what it would go in as (with a tick box). */
function ShopCell({
  id, name, state, fit, prices, pricing,
}: {
  id: string;
  name: string;
  state: ShopState;
  fit: ReturnType<typeof shopFit>;
  prices: Awaited<ReturnType<typeof latestPrices>>;
  pricing: ReturnType<typeof shopPricing>;
}) {
  if (state.state === 'listed' || state.state === 'preparing' || state.state === 'failed') {
    return (
      <span className="order-main">
        {state.state === 'listed' ? (
          <span className="badge ok">In the shop</span>
        ) : state.state === 'preparing' ? (
          <span className="badge info">Preparing its 3D…</span>
        ) : (
          <span className="badge danger">Its 3D could not be made</span>
        )}
        {state.state === 'failed' ? <span className="muted small">{state.error}</span> : null}
        <form action={removeFromShopAction}>
          <input type="hidden" name="id" value={id} />
          <button type="submit" className="linklike small" aria-label={`Take ${name} out of the shop`}>
            Take out of the shop
          </button>
        </form>
      </span>
    );
  }
  if (!fit.ok) return <span className="muted small">Not for the ring builder: {fit.reason}</span>;
  const s = fit.suggestion;
  const from = variantsFor(s, prices, pricing).find((v) => v.metal === 'WHITE_GOLD_14K');
  const shape = s.shape.charAt(0) + s.shape.slice(1).toLowerCase();
  return (
    <label className="shop-pick">
      <input type="checkbox" name="id" value={id} form="shop-form" defaultChecked={state.state === 'none' && !s.oneOff} aria-label={`Add ${name} to the shop`} />
      <span className="order-main">
        <strong>{s.name}</strong>
        <span className="small">
          {STYLE_LABEL[s.style]} · {shape} {s.caratMin.toFixed(2)}–{s.caratMax.toFixed(2)} ct
        </span>
        <span className="muted small">
          {s.grams.WHITE_GOLD_14K.toFixed(1)} g in 14K{from ? `, ${usd(from.cost)} to make` : ''}
          {state.state === 'removed' ? ' · taken out of the shop' : ''}
        </span>
        {s.oneOff ? <span className="hold-note">Looks like a one-off: {s.oneOff}</span> : null}
      </span>
    </label>
  );
}

/** A band's place in the eternity builder: a style there, on its way, or a button to make it one. */
function EternityCell({ id, name, state, fit }: { id: string; name: string; state: EternityState; fit: ReturnType<typeof eternityFit> }) {
  if (state.state === 'none') {
    return fit.ok ? <EternityButton id={id} name={name} label="Use in the eternity builder" /> : <span className="muted small">Not for the eternity builder: {fit.reason}</span>;
  }
  if (state.state === 'off') {
    return (
      <span className="order-main">
        <span className="muted small">“{state.name}” was taken out of the eternity builder.</span>
        <EternityButton id={id} name={name} label="Use it again" />
      </span>
    );
  }
  return (
    <span className="order-main">
      {state.state === 'ready' ? (
        <span className="badge ok">In the eternity builder</span>
      ) : state.state === 'preparing' ? (
        <span className="badge info">Preparing…</span>
      ) : (
        <span className="badge danger">Could not be used</span>
      )}
      {state.state === 'failed' ? <span className="muted small">{state.error}</span> : null}
      <form action={renameEternityStyleAction} className="row-actions">
        <input type="hidden" name="style" value={state.id} />
        <input name="name" defaultValue={state.name} maxLength={80} className="small" aria-label={`Name shoppers see for ${name}`} />
        <button type="submit" className="linklike small">Rename</button>
      </form>
      {state.state === 'failed' ? <EternityButton id={id} name={name} label="Try again" /> : null}
      <form action={stopUsingForEternityAction}>
        <input type="hidden" name="style" value={state.id} />
        <button type="submit" className="linklike small" aria-label={`Take ${name} out of the eternity builder`}>
          Take out of the eternity builder
        </button>
      </form>
    </span>
  );
}
