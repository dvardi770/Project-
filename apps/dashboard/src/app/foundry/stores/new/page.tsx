import type { Metadata } from 'next';
import Link from 'next/link';
import { prisma } from '@jewelry/db';
import { WorkshopShell } from '../../../../components/WorkshopShell';
import { defaultFeePercent } from '../../../../lib/env';
import { requireFoundry } from '../../../../lib/session';
import { PRACTICE_REFUSAL, isPracticeServer, knownAddresses } from '../../../../lib/stores';
import { requestOrigin } from '../origin';
import { AddStoreForm } from './AddStoreForm';

export const metadata: Metadata = { title: 'Add a store' };

export default async function AddStorePage() {
  await requireFoundry();
  const practice = await isPracticeServer(prisma);
  const addresses = await knownAddresses(prisma, process.env, await requestOrigin());

  return (
    <WorkshopShell current="stores">
      <p className="small">
        <Link href="/foundry/stores">&larr; Stores</Link>
      </p>
      <h1>Add a store</h1>
      <p className="lede">
        A jewellery store that puts your ring builders, designs and diamonds in front of its shoppers. It gets its own
        dashboard, where it sets its prices and sends you pieces to make.
      </p>
      {practice ? <p className="notice warn">{PRACTICE_REFUSAL}</p> : <AddStoreForm addresses={addresses} defaultFee={defaultFeePercent()} />}
    </WorkshopShell>
  );
}
