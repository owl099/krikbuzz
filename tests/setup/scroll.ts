import type { CDPSession, Locator, Page } from 'playwright';

/**
 * Scrolls as a hand does, wheel or finger, starting in the middle of the
 * screen. Playwright's own scrolling also moves content that nobody can.
 */
export async function scrollDown(page: Page, how: 'wheel' | 'finger', by: number, cdp?: CDPSession) {
  const { width, height } = page.viewportSize()!;
  const [x, y] = [width / 2, height / 2];
  if (how === 'wheel') {
    await page.mouse.move(x, y);
    await page.mouse.wheel(0, by);
  } else {
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', dy?: number) => cdp!.send('Input.dispatchTouchEvent', { type, touchPoints: dy === undefined ? [] : [{ x, y: y - dy }] });
    await touch('touchStart', 0);
    for (let step = 1; step <= 5; step++) await touch('touchMove', (by * step) / 5);
    await page.waitForTimeout(60); // held still, so it doesn't glide on
    await touch('touchEnd');
  }
  await page.waitForTimeout(150);
}

/** Whether all of it is on the screen with nothing over it, so that a tap there lands on it. Never scrolls. */
export function canTap(target: Locator): Promise<boolean> {
  return target.evaluate((el) => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.top < 0 || r.left < 0 || r.bottom > window.innerHeight || r.right > window.innerWidth) return false;
    return [r.top + 3, r.top + r.height / 2, r.bottom - 3].every((y) => {
      const hit = document.elementFromPoint(r.left + r.width / 2, y);
      return hit !== null && (el === hit || el.contains(hit));
    });
  });
}
