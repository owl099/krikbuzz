import type { ReactNode } from 'react';
import type { LiveMatchView } from '../lib/useLiveMatch.js';
import { useIsLaptop } from '../lib/useIsLaptop.js';
import type { KeyboardSpace } from '../lib/useKeyboard.js';
import { BottomNav } from './BottomNav.js';
import { CompactMatchHeader } from './CompactMatchHeader.js';
import { LAPTOP_PANEL, LaptopPage } from './LaptopPage.js';
import { ScoreBar } from './ScoreBar.js';
import { ShortScorecard } from './ShortScorecard.js';
import { ErrorState, LoadingState } from './states.js';

/**
 * Frame shared by every match screen but Live: header, scrolling body (or
 * loading/error in its place), and tabs. On a laptop the short scorecard sits
 * beside the body, unless the page fills the width by itself (`wide`). While a phone's `keyboard` is open, the page fits the space above it:
 * a short header and no tabs.
 */
export function MatchPage({ title, live, wide = false, keyboard = null, children }: { title: string; live: LiveMatchView; wide?: boolean; keyboard?: KeyboardSpace | null; children: ReactNode }) {
  const isLaptop = useIsLaptop();
  const body = (
    <>
      {live.status === 'loading' && <LoadingState />}
      {live.status === 'error' && <ErrorState message={live.errorMessage ?? 'Could not load the match.'} />}
      {live.status === 'ready' && children}
    </>
  );

  if (isLaptop) {
    const beside = !wide && live.status === 'ready';
    return (
      <LaptopPage scoreBar={<ScoreBar live={live} />}>
        <h1 className="m-0 flex-none font-khand text-[30px] font-bold leading-none">{title}</h1>
        <div className={`grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)] gap-4 ${beside ? 'grid-cols-[minmax(0,1fr)_300px]' : ''}`}>
          <div className={`${LAPTOP_PANEL} flex min-h-0 flex-col overflow-hidden`}>{body}</div>
          {beside && <ShortScorecard live={live} />}
        </div>
      </LaptopPage>
    );
  }

  return (
    <div
      className={`flex h-full flex-col overflow-hidden bg-white font-mukta text-[15px] leading-[1.4] text-ink ${keyboard ? 'fixed left-[env(safe-area-inset-left)] right-[env(safe-area-inset-right)] pt-[env(safe-area-inset-top)]' : ''}`}
      style={keyboard ?? undefined}
    >
      <CompactMatchHeader title={title} live={live} short={keyboard !== null} />
      {body}
      {!keyboard && <BottomNav />}
    </div>
  );
}
