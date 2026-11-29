import type { Metadata } from 'next';
import { prisma, type ChargeStatus, type SubscriptionStatus } from '@jewelry/db';
import { Shell } from '../../components/Shell';
import { providerFor } from '../../lib/billing';
import { billingConfig } from '../../lib/env';
import { requireTenant } from '../../lib/session';

export const metadata: Metadata = { title: 'Billing' };

const STATUS: Record<SubscriptionStatus, { label: string; tone: string; help: string }> = {
  TRIALING: { label: 'Trial', tone: 'info', help: 'Your ring builder is live while the trial lasts.' },
  ACTIVE: { label: 'Active', tone: 'ok', help: 'Your ring builder is live.' },
  PAST_DUE: { label: 'Payment overdue', tone: 'warn', help: 'The last payment failed, so the ring builder is switched off until it goes through.' },
  PAUSED: { label: 'Paused', tone: 'warn', help: 'The ring builder is switched off while the subscription is paused.' },
  CANCELED: { label: 'Cancelled', tone: 'danger', help: 'The ring builder is switched off. Subscribe to turn it back on.' },
};

const MESSAGES: Record<string, { tone: string; text: string }> = {
  success: { tone: 'ok', text: 'Thank you. Your subscription is being activated; this page updates within a minute.' },
  canceled: { tone: 'warn', text: 'Checkout was cancelled. Nothing was charged.' },
  approved: { tone: 'ok', text: 'Your subscription is active.' },
  declined: { tone: 'warn', text: 'The charge was not approved in Shopify. Nothing was charged.' },
};

const day = (date: Date) => date.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });

const CHARGE_STATUS: Record<ChargeStatus, { label: string; tone: string }> = {
  PENDING: { label: 'To be billed', tone: 'info' },
  BILLED: { label: 'Billed', tone: 'ok' },
  FAILED: { label: 'Could not bill', tone: 'danger' },
};

const money = (amount: { toString(): string }, currency: string) =>
  Number(amount.toString()).toLocaleString('en-US', { style: 'currency', currency });

export default async function BillingPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const tenant = await requireTenant();
  const params = await searchParams;
  const config = billingConfig();
  const provider = providerFor(tenant.platformType);
  const status = STATUS[tenant.subscriptionStatus];
  const message = MESSAGES[String(params.checkout ?? '')];
  const error = typeof params.error === 'string' ? params.error.slice(0, 300) : null;
  const subscribed = !!tenant.billingSubscriptionId && tenant.subscriptionStatus !== 'CANCELED';
  const feePercent = tenant.transactionFeePercent?.toNumber() ?? config.feePercent;
  // This month's charges beyond the subscription: fees on sales, and rings made by us.
  const monthStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));
  const charges = await prisma.platformCharge.findMany({
    where: { tenantId: tenant.id, createdAt: { gte: monthStart } },
    orderBy: { createdAt: 'desc' },
    take: 200,
  });
  const totals = new Map<string, number>();
  for (const c of charges) totals.set(c.currency, (totals.get(c.currency) ?? 0) + c.amount.toNumber());
  // A Shopify subscription made before usage billing existed has nothing to charge fees to.
  const needsUsageApproval = provider === 'SHOPIFY' && subscribed && !tenant.shopifyUsageLineItemId;

  return (
    <Shell tenant={tenant} current="/billing">
      <h1>Billing</h1>
      <p className="lede">
        {config.planName}: ${config.priceUsd} per month
        {feePercent > 0 ? `, plus ${feePercent}% of each sale made through the ring builder` : ''}, billed{' '}
        {provider === 'SHOPIFY' ? 'on your Shopify invoice' : 'to your card through Stripe'}. Rings you send to us to make
        are added to the same bill.
      </p>
      {needsUsageApproval ? (
        <p className="notice warn" role="status">
          Your subscription was approved before fees on sales were added. Subscribe again below to approve them in
          Shopify (up to ${config.usageCapUsd} a month); until then they wait here.
        </p>
      ) : null}

      {message ? (
        <p className={`notice ${message.tone}`} role="status">
          {message.text}
        </p>
      ) : null}
      {error ? (
        <p className="notice error" role="alert">
          {error}
        </p>
      ) : null}

      <div className="card">
        <dl className="kv">
          <dt>Status</dt>
          <dd>
            <span className={`badge ${status.tone}`}>{status.label}</span>
          </dd>
          {tenant.subscriptionStatus === 'TRIALING' && tenant.trialEndsAt ? (
            <>
              <dt>Trial ends</dt>
              <dd>{day(tenant.trialEndsAt)}</dd>
            </>
          ) : null}
          {subscribed && tenant.currentPeriodEndsAt ? (
            <>
              <dt>Next payment</dt>
              <dd>{day(tenant.currentPeriodEndsAt)}</dd>
            </>
          ) : null}
          <dt>Billed through</dt>
          <dd>{provider === 'SHOPIFY' ? 'Shopify' : 'Stripe'}</dd>
        </dl>
        <p className="muted" style={{ margin: '16px 0 0' }}>
          {status.help}
        </p>

        <div className="row-actions">
          {!subscribed || needsUsageApproval ? (
            <form method="post" action="/api/billing/subscribe">
              <button type="submit" className="btn">
                Subscribe for ${config.priceUsd} a month
              </button>
            </form>
          ) : provider === 'STRIPE' ? (
            <form method="post" action="/api/billing/portal">
              <button type="submit" className="btn ghost">
                Manage card, invoices or cancel
              </button>
            </form>
          ) : (
            <span className="muted small">To change or cancel, open your Shopify admin and go to Settings, then Apps.</span>
          )}
        </div>
      </div>

      <div className="card">
        <h2>This month&rsquo;s fees and made-to-order work</h2>
        {charges.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            Nothing yet this month. Each sale through the ring builder adds {feePercent}% here, and each ring you send to us
            to make adds its making price.
          </p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">For</th>
                  <th scope="col" className="num">
                    Amount
                  </th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {charges.map((c) => (
                  <tr key={c.id}>
                    <td>{day(c.createdAt)}</td>
                    <td>
                      <span className="order-main">
                        <strong>{c.kind === 'TRANSACTION_FEE' ? `${c.ratePercent.toNumber()}% of a sale` : 'Made to order'}</strong>
                        <span className="muted small">{c.description}</span>
                      </span>
                    </td>
                    <td className="num">{money(c.amount, c.currency)}</td>
                    <td>
                      <span className={`badge ${CHARGE_STATUS[c.status].tone}`}>{CHARGE_STATUS[c.status].label}</span>
                      {c.status !== 'BILLED' && c.lastError ? <div className="muted small">{c.lastError}</div> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="small" style={{ margin: '12px 0 0' }}>
              Total this month: <strong>{[...totals].map(([cur, sum]) => money(sum.toFixed(2), cur)).join(' + ')}</strong>
            </p>
          </div>
        )}
      </div>
    </Shell>
  );
}
