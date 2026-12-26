import { deriveBatters, deriveBowlerFigures, type BowlerBallLike } from './liveDisplay.js';
import { computeScorecard, type BallLike } from './scorecard.js';

export interface InningsBallLike extends BowlerBallLike, BallLike {
  batsman: string;
  nonStriker: string;
  dismissedPlayer: string | null;
}

export type BattingStatus = { kind: 'yet_to_bat' } | { kind: 'not_out' } | { kind: 'out'; text: string };

export interface BattingRow {
  name: string;
  runs: number;
  balls: number;
  strikeRate: number | null;
  status: BattingStatus;
}

export interface BowlingRow {
  name: string;
  oversDisplay: string;
  runsConceded: number;
  wickets: number;
}

export interface InningsScorecard {
  batting: BattingRow[];
  bowling: BowlingRow[];
  extras: number;
  total: ReturnType<typeof computeScorecard>;
}

/**
 * No fielder is ever recorded by the simulator, so a caught/stumped
 * dismissal can't read "c Bhati b Solanki" -- it reads in plain English
 * instead. Bowled/lbw need no fielder and use real notation. A run-out
 * isn't credited to the bowler, so no bowler is named for it. Bowlers go by
 * surname here ("b Solanki"), as on any scorecard.
 */
export function formatDismissal(wicketType: string | null, bowlerName: string): string {
  const bowler = bowlerName.replace(/^\S+\. /, '');
  switch (wicketType) {
    case 'bowled':
      return `b ${bowler}`;
    case 'lbw':
      return `lbw b ${bowler}`;
    case 'caught':
      return `caught off ${bowler}`;
    case 'stumped':
      return `stumped off ${bowler}`;
    case 'run_out':
      return 'run out';
    default:
      return 'out';
  }
}

/**
 * The whole Scorecard screen's data for one innings, worked out purely
 * from that innings' own balls -- works equally for the innings currently
 * being bowled or one that's already finished, since it never depends on
 * live reducer state. `battingOrder`/`bowlers` are the roster's full
 * lists (11 and however many bowl), not just who's at the crease now.
 *
 * `dismissedPlayer` names whoever was actually run out (striker or
 * non-striker) rather than assuming it's always the on-strike batter, so
 * a non-striker run-out is credited to the right row.
 */
export function deriveInningsScorecard(
  inningsBalls: InningsBallLike[],
  battingOrder: string[],
  bowlers: string[],
): InningsScorecard {
  const appeared = new Set<string>();
  const dismissalText = new Map<string, string>();

  for (const ball of inningsBalls) {
    appeared.add(ball.batsman);
    appeared.add(ball.nonStriker);
    if (ball.isWicket && ball.dismissedPlayer) {
      dismissalText.set(ball.dismissedPlayer, formatDismissal(ball.wicketType, ball.bowler));
    }
  }

  const figuresByName = new Map(deriveBatters(inningsBalls, battingOrder).map((f) => [f.name, f]));

  const batting: BattingRow[] = battingOrder.map((name) => {
    const fig = figuresByName.get(name)!;
    const strikeRate = fig.balls > 0 ? (fig.runs * 100) / fig.balls : null;
    const status: BattingStatus = !appeared.has(name)
      ? { kind: 'yet_to_bat' }
      : dismissalText.has(name)
        ? { kind: 'out', text: dismissalText.get(name)! }
        : { kind: 'not_out' };
    return { name, runs: fig.runs, balls: fig.balls, strikeRate, status };
  });

  const bowledNames = new Set(inningsBalls.map((b) => b.bowler));
  const bowling: BowlingRow[] = bowlers
    .filter((name) => bowledNames.has(name))
    .map((name) => {
      const fig = deriveBowlerFigures(inningsBalls, name);
      return { name, oversDisplay: fig.oversDisplay, runsConceded: fig.runsConceded, wickets: fig.wickets };
    });

  const extras = inningsBalls.reduce((sum, b) => sum + b.extraRuns, 0);
  const total = computeScorecard(inningsBalls);

  return { batting, bowling, extras, total };
}
