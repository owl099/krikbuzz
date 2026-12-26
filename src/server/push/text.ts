import type { AlertChoices, AlertPayload } from '../../shared/alerts.js';
import { computeScorecard } from '../../shared/scorecard.js';
import { formatDismissal } from '../../shared/scorecardDetail.js';
import type { SentBall } from '../simulator/bowl.js';

/** Which choice this ball is for, if any. */
export function alertKind({ ball }: Pick<SentBall, 'ball'>): keyof AlertChoices | null {
  if (ball.isWicket) return 'wickets';
  return ball.batterRuns === 6 ? 'sixes' : null;
}

/** "WICKET! R. Shah b Nambiar. Jaipur 52/2 (6.3)", with the first word as the title. All from the saved balls. */
export function alertPayload(sent: Pick<SentBall, 'matchId' | 'ball' | 'battingTeam' | 'inningsBalls'>): AlertPayload {
  const { matchId, ball, battingTeam, inningsBalls } = sent;
  const { runs, wickets, oversDisplay } = computeScorecard(inningsBalls);
  const what = ball.isWicket ? `${ball.dismissedPlayer ?? ball.batsman} ${formatDismissal(ball.wicketType, ball.bowler)}` : `${ball.batsman} off ${ball.bowler.replace(/^\S+\. /, '')}`;
  return {
    title: ball.isWicket ? 'WICKET!' : 'SIX!',
    body: `${what}. ${battingTeam} ${runs}/${wickets} (${oversDisplay})`,
    tag: `krikbuzz-${matchId}`,
    seq: ball.seq,
  };
}
