import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { prisma } from '@jewelry/db';
import { WorkshopShell } from '../../../components/WorkshopShell';
import { foundryName } from '../../../lib/env';
import { foundryOrder } from '../../../lib/foundry';
import { makerSheet, type Sheet } from '../../../lib/maker';
import { requireFoundry } from '../../../lib/session';
import { STATUS, day, grams, money, percent } from '../format';
import { PrintButton } from './PrintButton';
import { WeightForm } from './WeightForm';

export const metadata: Metadata = { title: 'Maker pack' };

function Against({ label, value, priced }: { label: string; value: number | null; priced: number | null }) {
  if (!value) return null;
  return (
    <>
      <dt>{label}</dt>
      <dd>
        {grams(value)}
        {priced ? <span className="muted"> ({percent(((value - priced) / priced) * 100)} against the price)</span> : null}
      </dd>
    </>
  );
}

export default async function MakerPackPage({ params }: { params: Promise<{ id: string }> }) {
  await requireFoundry();
  const { id } = await params;
  const row = await foundryOrder(prisma, foundryName(), id);
  if (!row) notFound();

  let sheet: (Sheet & { grams: number }) | null = null;
  let sheetError = false;
  if (row.engine) {
    try {
      sheet = await makerSheet(row.engine.kind, row.engine.design);
    } catch {
      sheetError = true;
    }
  }
  const file = (name: string) => `/api/foundry/${row.id}/${name}`;
  const hasStones = !!sheet?.sections.some((s) => s.title === 'Stones');

  return (
    <WorkshopShell>
      <p className="no-print small">
        <Link href="/foundry">&larr; Pieces to make</Link>
      </p>
      <h1>
        {row.jobBagNumber}: {sheet?.title ?? row.title}
      </h1>
      <p className="lede">
        For {row.storeName}, ordered {day(row.createdAt)}. <span className={`badge ${STATUS[row.status].tone}`}>{STATUS[row.status].label}</span>
      </p>

      <div className="card">
        <h2>The order</h2>
        <dl className="kv">
          <dt>Metal</dt>
          <dd>{row.metal}</dd>
          <dt>Size</dt>
          <dd>{row.ringSize}</dd>
          {row.engraving ? (
            <>
              <dt>Engraving</dt>
              <dd>&ldquo;{row.engraving}&rdquo;</dd>
            </>
          ) : null}
          <dt>Priced at</dt>
          <dd>
            {row.pricedGrams ? grams(row.pricedGrams) : 'Not priced by weight'}
            {row.makingPrice ? <span className="muted"> (making price {money(row.makingPrice)})</span> : null}
          </dd>
        </dl>
      </div>

      {sheet ? (
        <>
          <div className="card no-print">
            <h2>Files for the model maker</h2>
            <p className="muted small" style={{ marginTop: 0 }}>
              The engine&rsquo;s exact model, in millimetres, as STL: open it in any CAD program. Each part is a closed
              shell of its own; join them before printing the wax. The stones file shows where each stone sits.
            </p>
            <div className="row-actions">
              <a className="btn small" href={file('metal.stl')} download>
                Download the metal (STL)
              </a>
              {hasStones ? (
                <a className="btn ghost small" href={file('stones.stl')} download>
                  Download the stones (STL)
                </a>
              ) : null}
              <PrintButton />
            </div>
          </div>
          {sheet.sections.map((section) => (
            <div className="card sheet" key={section.title}>
              <h2>{section.title}</h2>
              <dl className="kv">
                {section.rows.map(([label, value], k) => (
                  <div key={k} style={{ display: 'contents' }}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </>
      ) : row.cadFile ? (
        <div className="card">
          <h2>Design file</h2>
          <p className="muted small" style={{ marginTop: 0 }}>
            This ring comes from the store&rsquo;s design library: its own CAD file is the model.
          </p>
          <a className="btn small" href={file('cad')} download>
            Download {row.cadFile.name} ({row.cadFile.format === 'STL' ? 'STL' : '.3dm'})
          </a>
        </div>
      ) : (
        <p className="notice warn" role="status">
          {sheetError
            ? 'The engine could not rebuild this design, so there is no maker pack. Make it from the order details.'
            : 'This piece has no engine design or design file: make it from the order details.'}
        </p>
      )}

      <div className="card no-print">
        <h2>Weight check</h2>
        <p className="muted small" style={{ marginTop: 0 }}>
          Write down what your model maker&rsquo;s CAD says the metal weighs, and what the casting weighs before stones go
          in. The Workshop&rsquo;s front page shows how far they are from the priced weight, on average.
        </p>
        {row.cadGrams || row.castGrams ? (
          <dl className="kv" style={{ marginBottom: 16 }}>
            <Against label="CAD" value={row.cadGrams} priced={row.pricedGrams} />
            <Against label="Casting" value={row.castGrams} priced={row.pricedGrams} />
          </dl>
        ) : null}
        <WeightForm orderId={row.id} cadGrams={row.cadGrams} castGrams={row.castGrams} />
      </div>
    </WorkshopShell>
  );
}
