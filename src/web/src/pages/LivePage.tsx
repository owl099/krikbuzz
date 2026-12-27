import { Link } from 'react-router-dom';
import { useLiveMatch, type LiveMatchView } from '../lib/useLiveMatch.js';
import { useInningsSummary } from '../lib/useInningsSummary.js';
import { useIsLaptop } from '../lib/useIsLaptop.js';
import { useChatMessages, type ChatMessages } from '../lib/useChat.js';
import { useMatchLeaderboard } from '../lib/useLeaderboard.js';
import { useMyPicks, type MyPicks } from '../lib/useMyPicks.js';
import { connectionLabel } from '../lib/connectionLabel.js';
import { headline, pluralize, TEAMS } from '../lib/format.js';
import { useAuth } from '../lib/auth-context.js';
import { summaryHeading } from '../lib/summaryHeading.js';
import type { InningsSummary } from '../../../shared/summary.js';
import { HeaderPill, PILL } from '../components/HeaderPill.js';
import { BottomNav } from '../components/BottomNav.js';
import { AlertButton } from '../components/AlertButton.js';
import { BallLog } from '../components/BallLog.js';
import { ChatPanel } from '../components/ChatPanel.js';
import { OverAndCommentary } from '../components/Commentary.js';
import { CricketBall } from '../components/CricketBall.js';
import { Facing } from '../components/Facing.js';
import { LAPTOP_PANEL, LaptopPage } from '../components/LaptopPage.js';
import { Leaderboard } from '../components/Leaderboard.js';
import { PlainPage } from '../components/PlainPage.js';
import { PredictWidget } from '../components/PredictWidget.js';
import { ScoreBar } from '../components/ScoreBar.js';
import { ShortScorecard } from '../components/ShortScorecard.js';
import { SimulatedLabel } from '../components/SimulatedLabel.js';
import { SummaryCard } from '../components/SummaryCard.js';
import { ThisOver } from '../components/ThisOver.js';
import { LoadingState, ErrorState, EmptyMatchState } from '../components/states.js';

const MATCH_ID = 'demo';

interface LiveProps {
  live: LiveMatchView;
  myPicks: MyPicks;
  summary: InningsSummary | null;
}

export function LivePage() {
  // Both layouts share this page's one WebSocket. Chat is only loaded, and shown, on a laptop.
  const chat = useChatMessages(MATCH_ID);
  const live = useLiveMatch(MATCH_ID, chat.apply);
  const myPicks = useMyPicks(MATCH_ID, live);
  const { summary } = useInningsSummary(MATCH_ID, live);
  const isLaptop = useIsLaptop();

  const notReady =
    live.status === 'loading' ? <LoadingState /> : live.status === 'error' ? <ErrorState message={live.errorMessage ?? 'Could not load the match.'} /> : null;
  if (isLaptop) {
    return (
      <LaptopPage
        scoreBar={
          <ScoreBar live={live} isTitle>
            <AlertButton matchId={MATCH_ID} round={live.round} />
          </ScoreBar>
        }
      >
        {notReady ?? <LaptopLive live={live} myPicks={myPicks} summary={summary} chat={chat} />}
      </LaptopPage>
    );
  }
  if (notReady) {
    return (
      <PlainPage>
        {notReady}
        <BottomNav />
      </PlainPage>
    );
  }
  return <PhoneLive live={live} myPicks={myPicks} summary={summary} />;
}

/** The scorecard, the commentary, and everything a fan can join in with, side by side. Each column scrolls by itself. */
function LaptopLive({ live, myPicks, summary, chat }: LiveProps & { chat: ChatMessages }) {
  const { auth } = useAuth();
  const board = useMatchLeaderboard(MATCH_ID, live, myPicks);
  return (
    <main className="grid min-h-0 flex-1 grid-cols-[240px_minmax(0,1fr)_300px] xl:grid-cols-[300px_minmax(0,1fr)_340px] grid-rows-[minmax(0,1fr)] gap-4">
      <ShortScorecard live={live} />

      <div className={`${LAPTOP_PANEL} flex min-h-0 flex-col overflow-hidden`}>
        {summary && <SummaryCard summary={summary} heading={summaryHeading(summary, live)} />}
        {live.hasAnyBallThisRound ? (
          <>
            <OverAndCommentary live={live} />
          </>
        ) : (
          <EmptyMatchState teamA={live.battingTeamName ?? ''} teamB={live.bowlingTeamName ?? ''} />
        )}
      </div>

      <div className="flex min-h-0 flex-col gap-3 overflow-y-auto">
        <PredictWidget matchId={MATCH_ID} openOver={live.openOver} myPicks={myPicks} />
        <div className={`${LAPTOP_PANEL} flex-none px-4 py-3`}>
          <Leaderboard board={board} signedIn={auth !== null} top={5} />
        </div>
        <div className={`${LAPTOP_PANEL} flex min-h-[240px] flex-1 flex-col overflow-hidden`}>
          <h2 className="m-0 flex-none px-4 pt-3 font-khand text-[23px] font-bold leading-[1.1]">Fan chat</h2>
          <ChatPanel matchId={MATCH_ID} live={live} chat={chat} />
        </div>
      </div>
    </main>
  );
}

function PhoneLive({ live, myPicks, summary }: LiveProps) {
  return (
    <div className="mx-auto flex h-full max-w-[390px] flex-col overflow-hidden bg-white font-mukta text-[15px] leading-[1.4] text-ink">
      {/* A short phone can't fit all of this, so it scrolls, and the tabs stay. */}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <header className="relative z-10 flex-none px-5 pb-3 pt-2.5 text-white" style={{ background: 'linear-gradient(120deg, #052630 0%, #0F5C69 85%)' }}>
          <CricketBall size={300} className="-right-[120px] -top-[70px]" />

          {/* One more button for admins, so on a narrow phone the buttons may need their own line. */}
          <div className="relative z-10 flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
            <p className="m-0 font-khand text-[22px] font-bold leading-none">Krikbuzz Live</p>
            <div className="flex items-center gap-2">
              <Link to="/matches" className={`${PILL} bg-peacock-deep text-white no-underline`}>
                Matches
              </Link>
              <HeaderPill />
            </div>
          </div>

          <div className="relative mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <h1 className="m-0 text-[17px] font-semibold leading-[1.3]">{TEAMS}</h1>
            <SimulatedLabel />
          </div>
          <div className="relative mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span className="flex items-center gap-1.5 rounded-full bg-peacock-deep px-2.5 py-0.5 text-[14px] font-semibold" role="status">
              <span className="h-2 w-2 rounded-full bg-champagne" aria-hidden="true" />
              {connectionLabel(live.connection)}
            </span>
            <p className="m-0">{headline(live)}</p>
          </div>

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
          <>
            <section aria-label="At the crease" className="flex flex-none gap-3 bg-soft px-5 py-2.5">
              <div className="flex flex-1 flex-col">
                {live.batters.map((b) => (
                  <span key={b.name} className="font-semibold">
                    {b.name} {b.runs} ({b.balls})
                    {b.name === live.facing && <Facing />}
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

            {live.thisOver && <ThisOver thisOver={live.thisOver} />}
            <PredictWidget matchId={MATCH_ID} openOver={live.openOver} myPicks={myPicks} compact className="mx-4" />
            <BallLog balls={live.currentInningsBalls} />
          </>
        )}
      </div>

      <BottomNav />
    </div>
  );
}
