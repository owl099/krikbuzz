import { useSyncExternalStore } from 'react';

/** The same width as Tailwind's `lg:`. Used where a laptop shows different things, not just the same ones arranged differently. */
const laptop = window.matchMedia('(min-width: 1024px)');

function subscribe(onChange: () => void) {
  laptop.addEventListener('change', onChange);
  return () => laptop.removeEventListener('change', onChange);
}

export function useIsLaptop(): boolean {
  return useSyncExternalStore(subscribe, () => laptop.matches);
}
