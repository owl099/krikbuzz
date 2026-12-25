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

/** "completed.remainder" over notation (e.g. 14 legal balls -> "2.2"), shared by the whole-innings scorecard and any single bowler's figures. */
export function formatOvers(legalBalls: number): { completedOvers: number; ballsInCurrentOver: number; display: string } {
  const completedOvers = Math.floor(legalBalls / 6);
  const ballsInCurrentOver = legalBalls % 6;
  return { completedOvers, ballsInCurrentOver, display: `${completedOvers}.${ballsInCurrentOver}` };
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

  const { completedOvers, ballsInCurrentOver, display } = formatOvers(legalBalls);
  const oversFaced = legalBalls / 6;
  const runRate = oversFaced > 0 ? runs / oversFaced : 0;

  return {
    runs,
    wickets,
    legalBalls,
    completedOvers,
    ballsInCurrentOver,
    oversDisplay: display,
    runRate,
  };
}

/**
 * Required run rate for innings 2 only: null outside innings 2, once the
 * target's already been reached (nothing left to chase), or once overs run
 * out (nothing left to chase it with).
 */
export function computeRequiredRunRate(opts: {
  innings: number;
  oversLimit: number;
  target: number | null;
  scorecard: Scorecard;
}): number | null {
  if (opts.innings !== 2 || opts.target === null) return null;

  const ballsRemaining = opts.oversLimit * 6 - opts.scorecard.legalBalls;
  if (ballsRemaining <= 0) return null;

  const runsNeeded = opts.target - opts.scorecard.runs;
  if (runsNeeded <= 0) return 0;

  return (runsNeeded * 6) / ballsRemaining;
}

/**
 * "27 needed off 21 balls" -- innings 2 only, null once the target's
 * already been reached or the overs have run out (nothing left to chase,
 * or to chase it with).
 */
export function computeChaseStatus(opts: {
  innings: number;
  oversLimit: number;
  target: number | null;
  scorecard: Scorecard;
}): { runsNeeded: number; ballsRemaining: number } | null {
  if (opts.innings !== 2 || opts.target === null) return null;

  const ballsRemaining = opts.oversLimit * 6 - opts.scorecard.legalBalls;
  if (ballsRemaining <= 0) return null;

  const runsNeeded = opts.target - opts.scorecard.runs;
  if (runsNeeded <= 0) return null;

  return { runsNeeded, ballsRemaining };
}
