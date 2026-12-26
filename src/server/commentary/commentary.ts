import { describePlainly } from '../../shared/describeBall.js';
import { LINES } from './lines.js';
import { outcomeOf } from './outcomes.js';

interface Ball {
  round: number;
  isWicket: boolean;
  wicketType: string | null;
  isLegal: boolean;
  extraType: string | null;
  batterRuns: number;
  extraRuns: number;
  batsman: string;
  bowler: string;
  dismissedPlayer: string | null;
}

/**
 * The line saved and sent with a ball: a lookup, so it costs no time.
 *
 * Each outcome works through its own list in order, by how often it has
 * already happened this round, so a line can't come back until the whole
 * list has been used -- far longer than any over. Every round starts
 * somewhere else in the lists.
 */
export function commentaryFor(ball: Ball, roundBallsBefore: Omit<Ball, 'round'>[]): string {
  const outcome = outcomeOf(ball);
  const lines = outcome && LINES[outcome];
  if (!lines) return describePlainly(ball);
  const before = roundBallsBefore.filter((b) => outcomeOf(b) === outcome).length;
  const blanks: Record<string, string> = {
    bowler: ball.bowler,
    batter: ball.batsman,
    out: ball.dismissedPlayer ?? ball.batsman,
    runs: String(ball.batterRuns + ball.extraRuns),
  };
  return lines[(ball.round * 7 + before) % lines.length]!.replace(/\{(\w+)\}/g, (_, name: string) => blanks[name]!);
}
