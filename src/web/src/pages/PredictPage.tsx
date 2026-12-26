import type { ReactNode } from 'react';
import { Leaderboard } from '../components/Leaderboard.js';
import { MatchPage } from '../components/MatchPage.js';
import { PredictWidget } from '../components/PredictWidget.js';
import { useAuth } from '../lib/auth-context.js';
import { bucketLabel, pluralize } from '../lib/format.js';
import { derivePickCards } from '../lib/pickCards.js';
import { useLeaderboard } from '../lib/useLeaderboard.js';
import { useLiveMatch } from '../lib/useLiveMatch.js';
import { useMyPicks } from '../lib/useMyPicks.js';

const MATCH_ID = 'demo';

function PickCard({ title, value, highlight, children }: { title: string; value: string; highlight?: boolean; children: ReactNode }) {
  return (
    <div className="rounded-panel bg-soft px-3.5 py-3">
      <strong className="font-bold">{title}</strong>
      <div className={`font-khand text-[30px] font-bold leading-[1.15] ${highlight ? 'text-peacock' : ''}`}>{value}</div>
      <span className="text-muted">{children}</span>
    </div>
  );
}

export function PredictPage() {
  const { auth } = useAuth();
  const live = useLiveMatch(MATCH_ID);
  const myPicks = useMyPicks(MATCH_ID, live);
  const { openOver } = live;

  const board = useLeaderboard(MATCH_ID, {
    broadcast: live.leaderboardEntries,
    connection: live.connection,
    round: live.round,
    openOverKey: openOver && `${openOver.round}-${openOver.innings}-${openOver.over}`,
    hasPickThisRound: myPicks.picks.some((p) => p.round === live.round),
  });

  const { current, lastScored } =
    live.round !== null && live.innings !== null
      ? derivePickCards(myPicks, { round: live.round, innings: live.innings, allRoundBalls: live.allRoundBalls })
      : { current: null, lastScored: null };

  return (
    <MatchPage title="Call the over" live={live}>
      <main className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto px-4 pt-3.5 lg:grid lg:grid-cols-2 lg:items-start lg:gap-8">
        <div className="contents lg:flex lg:flex-col lg:gap-3.5">
          <PredictWidget matchId={MATCH_ID} openOver={openOver} myPicks={myPicks} large />

          {(current || lastScored) && (
            <section aria-label="Your picks" className="grid flex-none grid-cols-2 gap-2.5">
              {current?.kind === 'locked' && (
                <PickCard title={`Over ${current.pick.over}, locked`} value={bucketLabel(current.pick.bucket)}>
                  {pluralize(current.runsSoFar, 'run')} so far, {pluralize(current.ballsLeft, 'ball')} left
                </PickCard>
              )}
              {current?.kind === 'not_bowled' && (
                <PickCard title={`Over ${current.pick.over}`} value={bucketLabel(current.pick.bucket)}>
                  Over not bowled, no points
                </PickCard>
              )}
              {lastScored && (
                <PickCard title={`Over ${lastScored.over}, scored`} value={`+${lastScored.points}`} highlight>
                  You said {bucketLabel(lastScored.bucket)}
                  {lastScored.actualRuns !== null && `, it went for ${lastScored.actualRuns}`}
                </PickCard>
              )}
            </section>
          )}
        </div>

        <Leaderboard board={board} signedIn={auth !== null} />
      </main>
    </MatchPage>
  );
}
