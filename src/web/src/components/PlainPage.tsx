import type { ReactNode } from 'react';
import { useIsLaptop } from '../lib/useIsLaptop.js';
import { HeaderPill } from './HeaderPill.js';
import { LaptopPage } from './LaptopPage.js';

/** A page with little on it, such as a message. On a laptop it still has the top bar. */
export function PlainPage({ children }: { children: ReactNode }) {
  if (useIsLaptop()) return <LaptopPage>{children}</LaptopPage>;
  return (
    <div className="mx-auto flex h-full w-full max-w-[390px] flex-col bg-white font-mukta">
      <header className="relative z-10 flex flex-none items-center justify-between px-5 py-3 text-white" style={{ background: 'linear-gradient(120deg, #052630 0%, #0F5C69 85%)' }}>
        <p className="m-0 font-khand text-[22px] font-bold leading-none">Krikbuzz Live</p>
        <HeaderPill />
      </header>
      {children}
    </div>
  );
}
