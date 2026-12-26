import type { LiveMatchView } from '../lib/useLiveMatch.js';
import { shortTeamName } from '../lib/format.js';

/** The short header on Predict and Scorecard: a title and one line of score. */
export function CompactMatchHeader({ title, live }: { title: string; live: LiveMatchView }) {
  return (
    <header
      className="relative flex-none overflow-hidden px-5 pb-3.5 pt-4 text-white"
      style={{ background: 'linear-gradient(120deg, #052630 0%, #0F5C69 85%)' }}
    >
      <svg
        aria-hidden="true"
        width="190"
        height="190"
        viewBox="0 0 300 300"
        className="pointer-events-none absolute -right-[76px] -top-[50px]"
      >
        <defs>
          <linearGradient id="compact-ball-grad" x1="0.15" y1="0.1" x2="0.85" y2="0.9">
            <stop offset="0" stopColor="#B8384A" />
            <stop offset="1" stopColor="#4E0F20" />
          </linearGradient>
        </defs>
        <circle cx="150" cy="150" r="150" fill="url(#compact-ball-grad)" />
        <path d="M88 14C140 90 140 210 88 286" fill="none" stroke="#E08A94" strokeWidth="2" />
        <path
          d="M78 18C130 92 130 208 78 282M98 10C150 88 150 212 98 290"
          fill="none"
          stroke="#F3D9DD"
          strokeWidth="7"
          strokeDasharray="2.5 8"
          opacity="0.75"
        />
      </svg>

      <h1 className="relative m-0 font-khand text-[32px] font-bold leading-[1.1]">{title}</h1>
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
