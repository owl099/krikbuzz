import type { WicketType } from '../../shared/reducer.js';

export const OUTCOMES = ['dot', 'one', 'two', 'three', 'four', 'six', 'wide', 'no_ball', 'bowled', 'caught', 'lbw', 'run_out', 'stumped'] as const;
export type Outcome = (typeof OUTCOMES)[number];

interface BallLike {
  isWicket: boolean;
  wicketType: string | null;
  isLegal: boolean;
  extraType: string | null;
  batterRuns: number;
  extraRuns: number;
}

const BY_RUNS: Record<number, Outcome> = { 0: 'dot', 1: 'one', 2: 'two', 3: 'three', 4: 'four', 6: 'six' };

/**
 * Null for a ball no line was written for. The simulator never bowls byes,
 * leg byes, or a no-ball, wide or wicket with batter runs, but if one ever
 * comes, a line that ignores those runs would be wrong.
 */
export function outcomeOf(ball: BallLike): Outcome | null {
  if (ball.isWicket) return ball.batterRuns + ball.extraRuns > 0 ? null : ((ball.wicketType as WicketType | null) ?? null);
  if (!ball.isLegal) return ball.batterRuns > 0 || ball.extraRuns !== 1 ? null : ball.extraType === 'wide' ? 'wide' : ball.extraType === 'no_ball' ? 'no_ball' : null;
  if (ball.extraType !== null) return null;
  return BY_RUNS[ball.batterRuns] ?? null;
}
