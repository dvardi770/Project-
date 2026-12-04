import { redirect } from 'next/navigation';
import { currentTenant, isFoundry } from '../lib/session';

export default async function Home() {
  redirect((await currentTenant()) ? '/fulfillment' : (await isFoundry()) ? '/foundry' : '/login');
}
