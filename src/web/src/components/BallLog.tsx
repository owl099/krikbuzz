import type { BallMessage } from '../../../shared/types.js';
import { ballNumber } from '../../../shared/ballNumber.js';
import { describeBall } from '../../../shared/describeBall.js';
import { BallChip } from './BallChip.js';

export function BallLog({ balls }: { balls: BallMessage[] }) {
  const mostRecentFirst = [...balls].sort((a, b) => b.seq - a.seq);

  return (
    <section aria-label="Ball by ball" role="log" className="min-h-[180px] flex-1 overflow-y-auto px-side-5">
      {mostRecentFirst.map((ball) => (
        <article key={ball.seq} className="grid grid-cols-[36px_36px_minmax(0,1fr)] gap-2.5 border-b border-line py-2.5">
          <span className="font-khand text-[19px] font-semibold leading-[34px] text-ink">
            {ballNumber(ball)}
          </span>
          <BallChip ball={ball} />
          <p className="m-0 font-mukta text-[15px] text-ink">{describeBall(ball)}</p>
        </article>
      ))}
    </section>
  );
}
