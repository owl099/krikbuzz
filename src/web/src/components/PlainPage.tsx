import type { ReactNode } from 'react';
import { useIsLaptop } from '../lib/useIsLaptop.js';
import { LaptopPage } from './LaptopPage.js';

/** A page with little on it, such as a message. On a laptop it still has the top bar. */
export function PlainPage({ children }: { children: ReactNode }) {
  if (useIsLaptop()) return <LaptopPage>{children}</LaptopPage>;
  return <div className="flex h-full flex-col bg-white">{children}</div>;
}
