import type { LiveMatchView } from '../lib/useLiveMatch.js';
import { pluralize } from '../lib/format.js';
import { BallChip } from './BallChip.js';

/** The over being bowled. Six balls fit on one line at 320px; a longer over wraps, so its latest ball is always in view. */
export function ThisOver({ thisOver }: { thisOver: NonNullable<LiveMatchView['thisOver']> }) {
  return (
    <section aria-label="This over" className="flex flex-none items-center gap-2.5 px-side-5 py-2.5">
      <div className="flex-none whitespace-nowrap font-semibold leading-[1.25]">
        Over {thisOver.overDisplay}
        <span className="block text-[14px] text-muted">{pluralize(thisOver.runs, 'run')}</span>
      </div>
      <div className="flex min-w-0 flex-1 flex-wrap gap-1">
        {thisOver.balls.map((ball) => (
          <BallChip key={ball.seq} ball={ball} small />
        ))}
      </div>
    </section>
  );
}
