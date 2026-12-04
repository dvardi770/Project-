import Link from 'next/link';
import type { ReactNode } from 'react';
import { signOutAction } from '../app/login/actions';

/** Page frame for the Workshop: the platform owner's foundry pages, across every store. */
export function WorkshopShell({ children }: { children: ReactNode }) {
  return (
    <>
      <header className="topbar">
        <Link href="/foundry" className="brand">
          Workshop
        </Link>
        <nav aria-label="Main">
          <Link href="/foundry" aria-current="page">
            Pieces to make
          </Link>
        </nav>
        <div className="who">
          <span>Platform foundry</span>
          <form action={signOutAction}>
            <button type="submit" className="linklike">
              Sign out
            </button>
          </form>
        </div>
      </header>
      <main>{children}</main>
    </>
  );
}
