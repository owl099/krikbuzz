import { Link } from 'react-router-dom';
import { useLiveMatch } from '../lib/useLiveMatch.js';
import { useInningsSummary } from '../lib/useInningsSummary.js';
import { useMyPicks } from '../lib/useMyPicks.js';
import { pluralize } from '../lib/format.js';
import { useAuth } from '../lib/auth-context.js';
import { summaryHeading } from '../lib/summaryHeading.js';
import { HeaderPill } from '../components/HeaderPill.js';
import { BottomNav } from '../components/BottomNav.js';
import { AlertButton } from '../components/AlertButton.js';
import { BallChip } from '../components/BallChip.js';
import { BallLog } from '../components/BallLog.js';
import { PredictWidget } from '../components/PredictWidget.js';
import { SummaryCard } from '../components/SummaryCard.js';
import { LoadingState, ErrorState, EmptyMatchState } from '../components/states.js';

const MATCH_ID = 'demo';

function connectionLabel(connection: string): string {
  if (connection === 'open') return 'Live';
  if (connection === 'polling') return 'Updating every few seconds';
  return 'Reconnecting';
}

export function LivePage() {
  const live = useLiveMatch(MATCH_ID);
  const myPicks = useMyPicks(MATCH_ID, live);
  const { summary } = useInningsSummary(MATCH_ID, live);
  const isAdmin = useAuth().auth?.user.role === 'admin';

  if (live.status === 'loading') {
    return (
      <div className="mx-auto flex h-full max-w-[390px] lg:max-w-[960px] flex-col bg-white">
        <LoadingState />
      </div>
    );
  }

  if (live.status === 'error') {
    return (
      <div className="mx-auto flex h-full max-w-[390px] lg:max-w-[960px] flex-col bg-white">
        <ErrorState message={live.errorMessage ?? 'Could not load the match.'} />
      </div>
    );
  }

  const headline =
    live.innings === 2 && live.target !== null
      ? `${live.battingTeamName} chasing ${live.target}`
      : `${live.battingTeamName} batting`;

  return (
    <div className="mx-auto flex h-full max-w-[390px] lg:max-w-[960px] flex-col overflow-hidden bg-white font-mukta text-[15px] leading-[1.4] text-ink">
      <header
        className="relative flex-none overflow-hidden px-5 pb-4 pt-3 text-white"
        style={{ background: 'linear-gradient(120deg, #052630 0%, #0F5C69 85%)' }}
      >
        <svg
          aria-hidden="true"
          width="300"
          height="300"
          viewBox="0 0 300 300"
          className="pointer-events-none absolute -right-[120px] -top-[70px]"
        >
          <defs>
            <linearGradient id="live-ball-grad" x1="0.15" y1="0.1" x2="0.85" y2="0.9">
              <stop offset="0" stopColor="#B8384A" />
              <stop offset="1" stopColor="#4E0F20" />
            </linearGradient>
          </defs>
          <circle cx="150" cy="150" r="150" fill="url(#live-ball-grad)" />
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

        {/* One more button for admins, so on a narrow phone the buttons may need their own line. */}
        <div className={`relative flex items-center justify-between ${isAdmin ? 'flex-wrap gap-2' : ''}`}>
          <span className="flex items-center gap-1.5 rounded-full bg-peacock-deep px-3 py-1 text-[14px] font-semibold" role="status">
            <span className="h-2 w-2 rounded-full bg-champagne" aria-hidden="true" />
            {connectionLabel(live.connection)}
          </span>
          <div className="flex items-center gap-2">
            <Link to="/matches" className="rounded-full bg-peacock-deep px-3 py-1 text-[14px] font-semibold text-white no-underline">
              Matches
            </Link>
            <HeaderPill />
          </div>
        </div>

        <h1 className="relative mt-0.5 text-[16px] font-semibold leading-[1.3]">{headline}</h1>

        {live.scorecard && (
          <div className="relative mt-3 flex items-baseline gap-3.5">
            <span className="font-khand text-[84px] font-bold leading-[0.95] [font-variant-numeric:tabular-nums]">
              {live.scorecard.runs}/{live.scorecard.wickets}
            </span>
            <span className="font-khand text-[30px] font-semibold leading-none">{live.scorecard.oversDisplay} ov</span>
          </div>
        )}

        {live.chaseStatus && (
          <p className="relative mt-1.5 text-[17px] font-semibold text-champagne">
            {live.chaseStatus.runsNeeded} needed off {pluralize(live.chaseStatus.ballsRemaining, 'ball')}
          </p>
        )}

        <div className="relative mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[14px]">
          {live.scorecard && <span>Run rate {live.scorecard.runRate.toFixed(2)}</span>}
          {live.firstInningsScorecard && (
            <span>
              {live.bowlingTeamName} {live.firstInningsScorecard.runs}/{live.firstInningsScorecard.wickets}
            </span>
          )}
          <AlertButton matchId={MATCH_ID} round={live.round} />
        </div>
      </header>

      {summary && <SummaryCard summary={summary} heading={summaryHeading(summary, live)} />}

      {!live.hasAnyBallThisRound ? (
        <EmptyMatchState teamA={live.battingTeamName ?? ''} teamB={live.bowlingTeamName ?? ''} />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col lg:grid lg:grid-cols-2 lg:grid-rows-[minmax(0,1fr)]">
          <div className="flex-none lg:overflow-y-auto">
            <section aria-label="At the crease" className="flex flex-none gap-3 bg-soft px-5 py-2.5">
              <div className="flex flex-1 flex-col">
                {live.batters.map((b) => (
                  <span key={b.name} className="font-semibold">
                    {b.name} {b.runs} ({b.balls})
                  </span>
                ))}
              </div>
              {live.bowlerFigures && (
                <div className="flex flex-col text-right">
                  <span className="font-semibold">{live.bowlerFigures.name}</span>
                  <span className="text-muted">
                    {live.bowlerFigures.wickets} for {live.bowlerFigures.runsConceded} in {live.bowlerFigures.oversDisplay}
                  </span>
                </div>
              )}
            </section>

            {live.thisOver && (
              <section aria-label="This over" className="flex flex-none items-center gap-2 px-5 pb-2.5 pt-3">
                <span className="mr-1 whitespace-nowrap font-semibold">Over {live.thisOver.overDisplay}</span>
                {live.thisOver.balls.map((ball) => (
                  <BallChip key={ball.seq} ball={ball} />
                ))}
                <span className="ml-auto whitespace-nowrap font-semibold">{pluralize(live.thisOver.runs, 'run')}</span>
              </section>
            )}

            <PredictWidget matchId={MATCH_ID} openOver={live.openOver} myPicks={myPicks} />
          </div>

          <BallLog balls={live.currentInningsBalls} />
        </div>
      )}

      <BottomNav />
    </div>
  );
}
