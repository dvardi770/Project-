import type { Metadata } from 'next';
import Link from 'next/link';
import { prisma } from '@jewelry/db';
import { WorkshopShell } from '../../../components/WorkshopShell';
import { defaultFeePercent } from '../../../lib/env';
import { requireFoundry } from '../../../lib/session';
import { PRACTICE_REFUSAL, STATUS_LABEL, isPracticeServer, listStores } from '../../../lib/stores';
import { PLATFORM_LABEL } from '../../../lib/stores-shared';
import { day } from '../format';

export const metadata: Metadata = { title: 'Stores' };

export default async function StoresPage() {
  await requireFoundry();
  const [stores, practice] = await Promise.all([listStores(prisma), isPracticeServer(prisma)]);
  const usualFee = defaultFeePercent();

  return (
    <WorkshopShell current="stores">
      <div className="page-head">
        <h1>Stores</h1>
        {practice ? null : (
          <Link href="/foundry/stores/new" className="btn">
            Add a store
          </Link>
        )}
      </div>
      <p className="lede">
        The jewellery stores that use your ring builders. Each signs in to its own dashboard with its sign-in key, sets its own
        prices, and sends you pieces to make.
      </p>
      {practice ? <p className="notice warn">{PRACTICE_REFUSAL}</p> : null}

      {stores.length === 0 ? (
        <div className="card">
          <h2>No stores yet</h2>
          <p className="muted" style={{ margin: 0 }}>
            {practice ? 'The practice store is not listed here.' : 'Press “Add a store” for your first one. It takes a minute.'}
          </p>
        </div>
      ) : (
        <div className="card table-wrap" style={{ padding: 0 }}>
          <table>
            <thead>
              <tr>
                <th scope="col">Store</th>
                <th scope="col">Shop</th>
                <th scope="col">Plan</th>
                <th scope="col" className="num">
                  Fee on sales
                </th>
                <th scope="col" className="num">
                  Orders
                </th>
              </tr>
            </thead>
            <tbody>
              {stores.map((s) => (
                <tr key={s.id}>
                  <td>
                    <span className="order-main">
                      <Link href={`/foundry/stores/${s.id}`}>
                        <strong>{s.name}</strong>
                      </Link>
                      <span className="muted small">Added {day(s.createdAt)}</span>
                    </span>
                  </td>
                  <td>
                    <span className="order-main">
                      <span>{PLATFORM_LABEL[s.platform]}</span>
                      <span className="muted small">{s.address ?? '—'}</span>
                    </span>
                  </td>
                  <td>
                    <span className={`badge ${STATUS_LABEL[s.status].tone}`}>{STATUS_LABEL[s.status].label}</span>
                  </td>
                  <td className="num">{s.feePercent === null ? `${usualFee}%` : <strong>{s.feePercent}%</strong>}</td>
                  <td className="num">{s.orders}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </WorkshopShell>
  );
}
