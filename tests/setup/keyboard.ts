import type { Page } from 'playwright';

export const PHONE_HEIGHT = 844;

/** Safari's way: the page keeps its size, and only `visualViewport` says what the keyboard has left. Android's is a shorter page. */
export function fakeSafariKeyboard() {
  const seen = { height: 0, offsetTop: 0 };
  const viewport = window.visualViewport!;
  Object.defineProperty(viewport, 'height', { get: () => seen.height || window.innerHeight });
  Object.defineProperty(viewport, 'offsetTop', { get: () => seen.offsetTop });
  (window as any).keyboardLeaves = (height: number, offsetTop: number) => {
    Object.assign(seen, { height, offsetTop });
    viewport.dispatchEvent(new Event('resize'));
  };
}

/** Leaves `height` px above the keyboard, or closes it with null. Returns where that space starts. */
export async function keyboardLeaves(page: Page, phone: 'Android' | 'iPhone', height: number | null): Promise<number> {
  if (phone === 'Android') {
    await page.setViewportSize({ width: page.viewportSize()!.width, height: height ?? PHONE_HEIGHT });
    return 0;
  }
  const top = height === null ? 0 : 90; // Safari also slides the page up to show the box
  await page.evaluate(([h, t]) => (window as any).keyboardLeaves(h, t), [height ?? 0, top] as const);
  return top;
}
