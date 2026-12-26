import type { ReactNode } from 'react';
import type { LiveMatchView } from '../lib/useLiveMatch.js';
import { BottomNav } from './BottomNav.js';
import { CompactMatchHeader } from './CompactMatchHeader.js';
import { ErrorState, LoadingState } from './states.js';

/** Frame shared by Predict and Scorecard: header, scrolling body (or loading/error in its place), tabs. */
export function MatchPage({ title, live, children }: { title: string; live: LiveMatchView; children: ReactNode }) {
  return (
    <div className="mx-auto flex h-full max-w-[390px] lg:max-w-[960px] flex-col overflow-hidden bg-white font-mukta text-[15px] leading-[1.4] text-ink">
      <CompactMatchHeader title={title} live={live} />
      {live.status === 'loading' && <LoadingState />}
      {live.status === 'error' && <ErrorState message={live.errorMessage ?? 'Could not load the match.'} />}
      {live.status === 'ready' && children}
      <BottomNav />
    </div>
  );
}
