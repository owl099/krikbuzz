import type { ReactNode } from 'react';
import type { LiveMatchView } from '../lib/useLiveMatch.js';
import { connectionLabel } from '../lib/connectionLabel.js';
import { pluralize } from '../lib/format.js';
import { CricketBall } from './CricketBall.js';

/** Laptops only: the score on one line, under the top bar on every page. `isTitle` on Live, where it's the page's own heading. */
export function ScoreBar({ live, isTitle = false, children }: { live: LiveMatchView; isTitle?: boolean; children?: ReactNode }) {
  const Title = isTitle ? 'h1' : 'p';
  const { scorecard, firstInningsScorecard, chaseStatus } = live;
  return (
    <section aria-label="Score" className="relative text-white" style={{ background: 'linear-gradient(120deg, #052630 0%, #0F5C69 85%)' }}>
      <CricketBall size={190} className="-right-[70px] -top-[56px]" />
      <div className="relative mx-auto flex h-[68px] max-w-[1280px] items-center gap-5 px-6">
        {scorecard && (
          <>
            <Title className="m-0 max-w-[210px] text-[16px] font-semibold leading-[1.25]">
              {live.innings === 2 && live.target !== null ? `${live.battingTeamName} chasing ${live.target}` : `${live.battingTeamName} batting`}
            </Title>
            <div className="flex items-baseline gap-2.5 whitespace-nowrap font-khand [font-variant-numeric:tabular-nums]">
              <span className="text-[46px] font-bold leading-none">
                {scorecard.runs}/{scorecard.wickets}
              </span>
              <span className="text-[22px] font-semibold leading-none">{scorecard.oversDisplay} ov</span>
            </div>
            <div className="min-w-0 flex-1 text-[15px] leading-[1.35]">
              {chaseStatus && (
                <p className="m-0 font-semibold text-champagne">
                  {chaseStatus.runsNeeded} needed off {pluralize(chaseStatus.ballsRemaining, 'ball')}
                </p>
              )}
              <p className="m-0 flex flex-wrap gap-x-4">
                <span>Run rate {scorecard.runRate.toFixed(2)}</span>
                {firstInningsScorecard && (
                  <span>
                    {live.bowlingTeamName} {firstInningsScorecard.runs}/{firstInningsScorecard.wickets}
                  </span>
                )}
              </p>
            </div>
            <span className="flex flex-none items-center gap-1.5 rounded-full bg-peacock-deep px-3 py-1 text-[14px] font-semibold" role="status">
              <span className="h-2 w-2 rounded-full bg-champagne" aria-hidden="true" />
              {connectionLabel(live.connection)}
            </span>
            {children}
          </>
        )}
      </div>
    </section>
  );
}
