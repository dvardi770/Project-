import type { Metadata } from 'next';
import Link from 'next/link';
import { prisma } from '@jewelry/db';
import { WorkshopShell } from '../../components/WorkshopShell';
import { foundryName } from '../../lib/env';
import { listFoundryOrders, weightReport, type WeightLine } from '../../lib/foundry';
import { stageLabel } from '../../lib/fulfillment';
import { requireFoundry } from '../../lib/session';
import { STATUS, day, grams, money, percent } from './format';

export const metadata: Metadata = { title: 'Workshop' };

function Diff({ value }: { value: WeightLine['cad'] }) {
  if (!value) return <span className="muted">&mdash;</span>;
  return (
    <>
      <strong className={Math.abs(value.percent) > 5 ? 'warn-text' : undefined}>{percent(value.percent)}</strong>
      <span className="muted small"> ({value.count})</span>
    </>
  );
}

export default async function WorkshopPage() {
  await requireFoundry();
  const rows = await listFoundryOrders(prisma, foundryName());
  const report = weightReport(rows);
  const toMake = rows.filter((r) => r.status === 'IN_PRODUCTION').length;

  return (
    <WorkshopShell>
      <h1>Pieces to make</h1>
      <p className="lede">
        Every piece a store has sent to your foundry, from all stores. Open one for its maker pack: the exact model and its
        measurements for your model maker.{rows.length ? ` ${toMake} in production.` : ''}
      </p>

      <div className="card">
        <h2>Weight check</h2>
        {report.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            When you write down what a model and its casting weigh, this shows how far they are from the weight each piece
            was priced at, so you know whether your making price needs a higher markup.
          </p>
        ) : (
          <>
            <p className="muted small" style={{ marginTop: 0 }}>
              Average difference from the grams each piece was priced at. Plus means the real piece is heavier than its
              price assumed. In brackets: how many pieces.
            </p>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Pieces</th>
                    <th scope="col" className="num">
                      Model maker&rsquo;s CAD
                    </th>
                    <th scope="col" className="num">
                      Casting
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {report.map((line) => (
                    <tr key={line.label}>
                      <td>{line.label === 'All pieces' ? <strong>All pieces</strong> : line.label}</td>
                      <td className="num">
                        <Diff value={line.cad} />
                      </td>
                      <td className="num">
                        <Diff value={line.cast} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {rows.length === 0 ? (
        <div className="card">
          <h2>Nothing to make yet</h2>
          <p className="muted" style={{ margin: 0 }}>
            When a store presses &ldquo;Fulfill Casting via Platform Foundry&rdquo; on a paid order, the piece appears here.
          </p>
        </div>
      ) : (
        <div className="card table-wrap" style={{ padding: 0 }}>
          <table>
            <thead>
              <tr>
                <th scope="col">Job bag</th>
                <th scope="col">Piece</th>
                <th scope="col" className="num">
                  Priced at
                </th>
                <th scope="col" className="num">
                  Weighed
                </th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>
                    <span className="order-main">
                      <Link href={`/foundry/${r.id}`}>
                        <strong>{r.jobBagNumber}</strong>
                      </Link>
                      <span className="muted small">{day(r.createdAt)}</span>
                      <span className="muted small">{r.storeName}</span>
                    </span>
                  </td>
                  <td>
                    <span className="order-main">
                      <strong>{r.title}</strong>
                      <span className="small">
                        {r.metal}, size {r.ringSize}
                      </span>
                      <span className="small">
                        <Link href={`/foundry/${r.id}`}>
                          {r.engine ? 'Maker pack' : r.cadFile ? 'Design file' : 'Details'} &rarr;
                        </Link>
                      </span>
                    </span>
                  </td>
                  <td className="num">
                    {r.pricedGrams ? <strong>{grams(r.pricedGrams)}</strong> : <span className="muted">&mdash;</span>}
                    {r.makingPrice ? <div className="muted small">{money(r.makingPrice)}</div> : null}
                  </td>
                  <td className="num">
                    {r.cadGrams ? <div className="small">CAD {grams(r.cadGrams)}</div> : null}
                    {r.castGrams ? <div className="small">Cast {grams(r.castGrams)}</div> : null}
                    {!r.cadGrams && !r.castGrams ? <span className="muted small">Not yet</span> : null}
                  </td>
                  <td>
                    <span className={`badge ${STATUS[r.status].tone}`}>{STATUS[r.status].label}</span>
                    {r.status === 'IN_PRODUCTION' && r.currentStage ? <div className="small" style={{ marginTop: 6 }}>{stageLabel(r.currentStage)}</div> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </WorkshopShell>
  );
}
