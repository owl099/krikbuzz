import { useEffect, useState } from 'react';
import { useIsLaptop } from './useIsLaptop.js';

/** The part of the screen left above a phone's keyboard, in px from the top of the page. */
export interface KeyboardSpace {
  top: number;
  height: number;
}

/** A browser's own bars come and go by less than this; a keyboard takes more. */
const KEYBOARD_PX = 120;
/** Too short for the usual header and tabs while typing, however it got that way (a phone on its side, say). */
const SHORT_PX = 480;
/** A tap on a button leaves the typing box before the keyboard goes. Until then nothing may move under the finger. */
const CLOSING_MS = 300;

function isTyping(): boolean {
  const el = document.activeElement;
  return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;
}

/**
 * Null unless a phone's keyboard is open. Android Chrome shrinks the page
 * itself, once the viewport tag asks for it. Safari (and older browsers) lay
 * the keyboard over the page, and only `visualViewport` tells what's left.
 * The tag is changed only while Chat or Ask is open: the login page is too
 * tall to be squeezed.
 */
export function useKeyboard(): KeyboardSpace | null {
  const isLaptop = useIsLaptop();
  const [space, setSpace] = useState<KeyboardSpace | null>(null);

  useEffect(() => {
    if (isLaptop) return;
    const tag = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
    const usual = tag?.content;
    if (tag) tag.content = `${usual}, interactive-widget=resizes-content`;

    const viewport = window.visualViewport;
    let open = false;
    let width = window.innerWidth;
    let tallest = 0;
    let closing: ReturnType<typeof setTimeout> | undefined;

    function close() {
      clearTimeout(closing);
      closing = undefined;
      if (open) setSpace(null);
      open = false;
    }
    function measure() {
      const height = viewport?.height ?? window.innerHeight;
      const top = viewport?.offsetTop ?? 0;
      if (window.innerWidth !== width) {
        width = window.innerWidth;
        tallest = 0;
      }
      const zoomedIn = (viewport?.scale ?? 1) > 1.01; // a smaller view, but no keyboard
      if (!zoomedIn) tallest = Math.max(tallest, height, window.innerHeight);
      const short = !zoomedIn && (height < SHORT_PX || tallest - height > KEYBOARD_PX);
      if (!short) return close();
      if (isTyping()) {
        clearTimeout(closing);
        closing = undefined;
        open = true;
      } else if (open) closing ??= setTimeout(close, CLOSING_MS);
      if (open) setSpace((old) => (old?.top === top && old.height === height ? old : { top, height }));
    }
    // Focus is still moving during `focusout`.
    const left = () => setTimeout(measure);

    measure();
    window.addEventListener('resize', measure);
    viewport?.addEventListener('resize', measure);
    viewport?.addEventListener('scroll', measure);
    document.addEventListener('focusin', measure);
    document.addEventListener('focusout', left);
    return () => {
      close();
      if (tag && usual !== undefined) tag.content = usual;
      window.removeEventListener('resize', measure);
      viewport?.removeEventListener('resize', measure);
      viewport?.removeEventListener('scroll', measure);
      document.removeEventListener('focusin', measure);
      document.removeEventListener('focusout', left);
    };
  }, [isLaptop]);

  return space;
}

/** For the send button: pressing it must not take the focus, or the keyboard would close after every message. */
export const keepKeyboard = (event: { preventDefault: () => void }) => event.preventDefault();
