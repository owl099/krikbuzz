import type { LiveMatchView } from '../lib/useLiveMatch.js';
import { shortTeamName } from '../lib/format.js';
import { CricketBall } from './CricketBall.js';
import { HeaderPill } from './HeaderPill.js';

const BACKGROUND = { background: 'linear-gradient(120deg, #052630 0%, #0F5C69 85%)' };

/** The header on every match screen but Live: a title and one line of score. `short`, while typing, puts both on one line. */
export function CompactMatchHeader({ title, live, short = false }: { title: string; live: LiveMatchView; short?: boolean }) {
  const lost = live.connection === 'reconnecting' || live.connection === 'polling';
  const lostText = live.connection === 'polling' ? 'Updating every few seconds' : 'Reconnecting';
  if (short) {
    return (
      <header className="flex-none px-side-4 py-1.5 text-white" style={BACKGROUND}>
        <div className="flex items-baseline justify-between gap-2">
          <h1 className="m-0 whitespace-nowrap font-khand text-[22px] font-bold leading-[1.2]">{title}</h1>
          {live.scorecard && live.battingTeamName && (
            <p className="m-0 min-w-0 truncate font-semibold">
              {shortTeamName(live.battingTeamName)} {live.scorecard.runs}/{live.scorecard.wickets}{' '}
              <span className="font-normal">{live.chaseStatus ? `${live.chaseStatus.runsNeeded} off ${live.chaseStatus.ballsRemaining}` : `in ${live.scorecard.oversDisplay} ov`}</span>
            </p>
          )}
        </div>
        {lost && (
          <p role="status" className="m-0 text-[14px] leading-tight">
            {lostText}
          </p>
        )}
      </header>
    );
  }
  return (
    <header
      className="relative z-10 flex-none px-side-5 pb-3.5 pt-4 text-white"
      style={BACKGROUND}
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
      {lost && (
        <p role="status" className="relative m-0 text-[14px]">
          {lostText}
        </p>
      )}
    </header>
  );
}
