export interface BallLike {
  seq: number;
  isLegal: boolean;
  batterRuns: number;
  extraRuns: number;
  isWicket: boolean;
}

export interface Scorecard {
  runs: number;
  wickets: number;
  legalBalls: number;
  completedOvers: number;
  ballsInCurrentOver: number;
  oversDisplay: string;
  runRate: number;
}

/**
 * Pure scorecard math. Deliberately ignores the stored `over`/`ballInOver`
 * columns and derives everything from the ordered ball sequence, so the
 * scorecard can never drift from what actually happened: an extra (wide/no
 * ball) adds runs and a seq but never advances the legal-ball/over count.
 */
export function computeScorecard(balls: BallLike[]): Scorecard {
  const ordered = [...balls].sort((a, b) => a.seq - b.seq);

  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;

  for (const ball of ordered) {
    runs += ball.batterRuns + ball.extraRuns;
    if (ball.isWicket) wickets += 1;
    if (ball.isLegal) legalBalls += 1;
  }

  const completedOvers = Math.floor(legalBalls / 6);
  const ballsInCurrentOver = legalBalls % 6;
  const oversFaced = legalBalls / 6;
  const runRate = oversFaced > 0 ? runs / oversFaced : 0;

  return {
    runs,
    wickets,
    legalBalls,
    completedOvers,
    ballsInCurrentOver,
    oversDisplay: `${completedOvers}.${ballsInCurrentOver}`,
    runRate,
  };
}
