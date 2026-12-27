import type { ReactNode } from 'react';
import { TopBar } from './TopBar.js';

/** Every page's frame on a laptop: the top bar, usually the score under it, and the page below in up to 1280px. */
export function LaptopPage({ scoreBar, guestLink, children }: { scoreBar?: ReactNode; guestLink?: boolean; children: ReactNode }) {
  return (
    <div className="flex h-full flex-col bg-soft font-mukta text-[15px] leading-[1.4] text-ink">
      <header className="relative z-10 flex-none">
        <TopBar guestLink={guestLink} />
        {scoreBar}
      </header>
      <div className="mx-auto flex min-h-0 w-full max-w-[1280px] flex-1 flex-col gap-3 px-6 py-4">{children}</div>
    </div>
  );
}

export const LAPTOP_PANEL = 'rounded-panel border border-line bg-white';
