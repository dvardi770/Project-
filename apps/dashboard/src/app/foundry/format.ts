import type { CastingOrderStatus } from '@jewelry/db';

export const STATUS: Record<CastingOrderStatus, { label: string; tone: string }> = {
  PENDING: { label: 'Awaiting payment', tone: '' },
  CONFIRMED: { label: 'Not sent yet', tone: 'info' },
  IN_PRODUCTION: { label: 'In production', tone: 'ok' },
  ON_HOLD: { label: 'On hold', tone: 'warn' },
  QC_FAILED: { label: 'Failed quality check', tone: 'danger' },
  READY_TO_SHIP: { label: 'Ready to ship', tone: 'ok' },
  SHIPPED: { label: 'Shipped', tone: 'ok' },
  DELIVERED: { label: 'Delivered', tone: '' },
  CANCELED: { label: 'Cancelled', tone: '' },
};

export const money = (amount: string) => Number(amount).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
export const day = (date: Date) => date.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
export const grams = (g: number) => `${g.toFixed(2)} g`;
export const percent = (p: number) => `${p > 0 ? '+' : p < 0 ? '−' : ''}${Math.abs(p).toFixed(1)}%`;
