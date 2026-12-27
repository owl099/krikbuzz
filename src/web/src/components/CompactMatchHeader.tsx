import type { LiveMatchView } from '../lib/useLiveMatch.js';
import { shortTeamName } from '../lib/format.js';
import { CricketBall } from './CricketBall.js';
import { HeaderPill } from './HeaderPill.js';

/** The short header on Predict and Scorecard: a title and one line of score. */
export function CompactMatchHeader({ title, live }: { title: string; live: LiveMatchView }) {
  return (
    <header
      className="relative z-10 flex-none px-5 pb-3.5 pt-4 text-white"
      style={{ background: 'linear-gradient(120deg, #052630 0%, #0F5C69 85%)' }}
    >
      <CricketBall size={190} className="-right-[76px] -top-[50px]" />

      <div className="relative z-10 flex flex-wrap items-center justify-between gap-x-2">
        <h1 className="m-0 font-khand text-[32px] font-bold leading-[1.1]">{title}</h1>
        <HeaderPill />
      </div>
      <p className="relative m-0 mt-1 min-h-[22px] text-[16px] font-semibold">
        {live.scorecard && live.battingTeamName && (
          <>
            {shortTeamName(live.battingTeamName)} {live.scorecard.runs}/{live.scorecard.wickets}{' '}
            <span className="font-normal">in {live.scorecard.oversDisplay} ov</span>
            {live.chaseStatus && (
              <span className="ml-2.5">
                {live.chaseStatus.runsNeeded} off {live.chaseStatus.ballsRemaining}
              </span>
            )}
          </>
        )}
      </p>
      {(live.connection === 'reconnecting' || live.connection === 'polling') && (
        <p role="status" className="relative m-0 text-[14px]">
          {live.connection === 'polling' ? 'Updating every few seconds' : 'Reconnecting'}
        </p>
      )}
    </header>
  );
}
