import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { prisma } from '@jewelry/db';
import { WorkshopShell } from '../../../../components/WorkshopShell';
import { defaultFeePercent } from '../../../../lib/env';
import { requireFoundry } from '../../../../lib/session';
import { KEY_LABEL, STATUS_LABEL, knownAddresses, storeById } from '../../../../lib/stores';
import { PLATFORM_LABEL } from '../../../../lib/stores-shared';
import { day } from '../../format';
import { NextSteps } from '../NextSteps';
import { requestOrigin } from '../origin';
import { AddressForm } from './AddressForm';
import { NewKeyForm } from './NewKeyForm';

export const metadata: Metadata = { title: 'Store' };

export default async function StorePage({ params }: { params: Promise<{ id: string }> }) {
  await requireFoundry();
  const id = z.uuid().safeParse((await params).id);
  const store = id.success ? await storeById(prisma, id.data) : null;
  if (!store) notFound();
  const addresses = await knownAddresses(prisma, process.env, await requestOrigin());
  const shopify = store.platform === 'SHOPIFY';
  const websiteKey = store.keys.find((k) => k.type === 'PUBLISHABLE' && !k.revokedAt);

  return (
    <WorkshopShell current="stores">
      <p className="small">
        <Link href="/foundry/stores">&larr; Stores</Link>
      </p>
      <div className="page-head">
        <h1>{store.name}</h1>
        <span className={`badge ${STATUS_LABEL[store.status].tone}`}>{STATUS_LABEL[store.status].label}</span>
      </div>

      <div className="card">
        <h2>Their shop</h2>
        <dl className="kv">
          <dt>Where it runs</dt>
          <dd>{PLATFORM_LABEL[store.platform]}</dd>
          {shopify ? (
            <>
              <dt>Shopify address</dt>
              <dd>{store.address}</dd>
            </>
          ) : (
            <>
              <dt>Web addresses</dt>
              <dd>{store.hosts.length ? store.hosts.join(', ') : 'None yet: their website key works nowhere until one is added'}</dd>
            </>
          )}
          <dt>Fee on each sale</dt>
          <dd>{store.feePercent === null ? `${defaultFeePercent()}% (your usual fee)` : `${store.feePercent}%`}</dd>
          <dt>Added</dt>
          <dd>{day(store.createdAt)}</dd>
          <dt>Orders</dt>
          <dd>{store.orders}</dd>
        </dl>
        {shopify ? null : (
          <>
            <p className="muted small">Their website key works only on these addresses. Add any other address their shop uses.</p>
            <AddressForm storeId={store.id} />
          </>
        )}
      </div>

      <div className="card">
        <h2>Keys</h2>
        <p className="muted small" style={{ marginTop: 0 }}>
          Keys are shown only once, when they are made, so only their first letters are here. If the store loses one, make a
          new one: the old one stops working.
        </p>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">Key</th>
                <th scope="col">Begins with</th>
                <th scope="col">Made</th>
                <th scope="col">Works</th>
              </tr>
            </thead>
            <tbody>
              {store.keys.map((k) => (
                <tr key={k.id}>
                  <td>{KEY_LABEL[k.type]}</td>
                  <td>
                    <code>{k.prefix}&hellip;</code>
                  </td>
                  <td>{day(k.createdAt)}</td>
                  <td>{k.revokedAt ? <span className="muted">Stopped {day(k.revokedAt)}</span> : <span className="badge ok">Yes</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="row-actions">
          <NewKeyForm
            storeId={store.id}
            kind="SECRET"
            label={KEY_LABEL.SECRET}
            warning={`Make a new sign-in key for ${store.name}? Their old sign-in key stops working.`}
          />
          {shopify ? null : (
            <NewKeyForm
              storeId={store.id}
              kind="PUBLISHABLE"
              label={KEY_LABEL.PUBLISHABLE}
              warning={`Make a new website key for ${store.name}? Their ring builder stops working until the new key is on their website.`}
            />
          )}
        </div>
      </div>

      <div className="card">
        <h2>Getting them started</h2>
        <NextSteps platform={store.platform} websiteKey={websiteKey ? `${websiteKey.prefix}…` : null} addresses={addresses} />
      </div>
    </WorkshopShell>
  );
}
