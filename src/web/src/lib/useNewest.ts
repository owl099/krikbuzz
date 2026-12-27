import { useCallback, useLayoutEffect, useRef, useState } from 'react';

const NEAR_BOTTOM_PX = 80;

/** Keeps a list at its newest line, also when the list itself gets shorter or taller, unless the fan has scrolled up to read. */
export function useNewest(...changes: unknown[]) {
  const [list, setList] = useState<HTMLElement | null>(null);
  const following = useRef(true);

  const follow = useCallback(() => {
    if (list && following.current) list.scrollTop = list.scrollHeight;
  }, [list]);

  useLayoutEffect(follow, [follow, ...changes]);
  useLayoutEffect(() => {
    if (!list) return;
    let height = list.clientHeight;
    const onScroll = () => {
      // The browser nudges the list when its size changes. That isn't the fan scrolling.
      if (list.clientHeight !== height) return;
      following.current = list.scrollHeight - list.scrollTop - list.clientHeight < NEAR_BOTTOM_PX;
    };
    const sizes = new ResizeObserver(() => {
      height = list.clientHeight;
      follow();
    });
    list.addEventListener('scroll', onScroll);
    sizes.observe(list);
    return () => {
      list.removeEventListener('scroll', onScroll);
      sizes.disconnect();
    };
  }, [list, follow]);

  /** After sending: back to the newest, wherever the fan was. */
  const goToNewest = useCallback(() => {
    following.current = true;
    follow();
  }, [follow]);

  return { listRef: setList, goToNewest };
}
