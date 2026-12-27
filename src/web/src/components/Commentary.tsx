import { useState } from 'react';
import type { BallMessage } from '../../../shared/types.js';
import type { LiveMatchView } from '../lib/useLiveMatch.js';
import { BallLog } from './BallLog.js';
import { ThisOver } from './ThisOver.js';

const FILTERS = {
  All: { shows: () => true, none: 'Waiting for the first ball…' },
  Wickets: { shows: (b: BallMessage) => b.isWicket, none: 'No wickets yet in this innings.' },
  Boundaries: { shows: (b: BallMessage) => b.batterRuns === 4 || b.batterRuns === 6, none: 'No fours or sixes yet in this innings.' },
};
type Filter = keyof typeof FILTERS;

/** Laptops only: the ball-by-ball log with its filters. */
export function Commentary({ balls }: { balls: BallMessage[] }) {
  const [filter, setFilter] = useState<Filter>('All');
  const { shows, none } = FILTERS[filter];
  const shown = balls.filter(shows);
  return (
    <section aria-label="Commentary" className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-none flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-line px-5 py-2">
        <h2 className="m-0 font-khand text-[23px] font-bold leading-[1.1]">Commentary</h2>
        <div role="group" aria-label="Show" className="flex gap-1">
          {(Object.keys(FILTERS) as Filter[]).map((name) => (
            <button
              key={name}
              type="button"
              aria-pressed={filter === name}
              onClick={() => setFilter(name)}
              className={`h-9 rounded-full border-0 px-3.5 font-mukta text-[14px] font-semibold ${filter === name ? 'bg-ink text-white' : 'bg-soft text-ink hover:bg-chip'}`}
            >
              {name}
            </button>
          ))}
        </div>
      </div>
      {shown.length === 0 && <p className="m-0 px-5 py-6 text-center text-muted">{none}</p>}
      <BallLog balls={shown} />
    </section>
  );
}

/** What's happening now, to fill a laptop column: the over being bowled, then every ball. */
export function OverAndCommentary({ live }: { live: LiveMatchView }) {
  return (
    <>
      {live.thisOver && <ThisOver thisOver={live.thisOver} />}
      <Commentary balls={live.currentInningsBalls} />
    </>
  );
}
