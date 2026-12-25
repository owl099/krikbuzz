import type { BallMessage } from '../../../shared/types.js';

/** A plain line from the ball's own data only -- no AI, no cross-ball context (that's deferred to AI commentary). */
export function describeBall(ball: Pick<BallMessage, 'bowler' | 'batsman' | 'isWicket' | 'isLegal' | 'extraType' | 'batterRuns' | 'wicketType' | 'dismissedPlayer'>): string {
  if (ball.isWicket) {
    const kind = ball.wicketType ? ball.wicketType.replace('_', ' ') : 'out';
    return `${ball.bowler} to ${ball.batsman}, ${kind}. ${ball.dismissedPlayer ?? ball.batsman} is out.`;
  }
  if (!ball.isLegal) {
    const label = ball.extraType === 'wide' ? 'wide' : ball.extraType === 'no_ball' ? 'no ball' : 'extra';
    return `${ball.bowler} to ${ball.batsman}, ${label}.`;
  }
  if (ball.batterRuns === 0) return `${ball.bowler} to ${ball.batsman}, no run.`;
  if (ball.batterRuns === 1) return `${ball.bowler} to ${ball.batsman}, 1 run.`;
  return `${ball.bowler} to ${ball.batsman}, ${ball.batterRuns} runs.`;
}
