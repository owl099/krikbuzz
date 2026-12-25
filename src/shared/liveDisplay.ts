import { formatOvers } from './scorecard.js';

export interface BatterBallLike {
  isLegal: boolean;
  batterRuns: number;
  batsman: string;
}

export interface BatterFigures {
  name: string;
  runs: number;
  balls: number;
}

/** Each named batter's runs and balls faced this innings, from the ball-by-ball record (every ball already carries who faced it -- no strike-rotation replay needed). */
export function deriveBatters(balls: BatterBallLike[], names: string[]): BatterFigures[] {
  return names.map((name) => {
    let runs = 0;
    let ballsFaced = 0;
    for (const ball of balls) {
      if (ball.batsman !== name) continue;
      runs += ball.batterRuns;
      if (ball.isLegal) ballsFaced += 1;
    }
    return { name, runs, balls: ballsFaced };
  });
}

export interface BowlerBallLike {
  isLegal: boolean;
  batterRuns: number;
  extraRuns: number;
  extraType: string | null;
  isWicket: boolean;
  wicketType: string | null;
  bowler: string;
}

export interface BowlerFigures {
  name: string;
  runsConceded: number;
  wickets: number;
  legalBalls: number;
  oversDisplay: string;
}

/**
 * One bowler's figures this innings. Byes and leg-byes aren't charged to
 * the bowler (only wide/no-ball extras are); a run-out isn't credited as
 * the bowler's wicket.
 */
export function deriveBowlerFigures(balls: BowlerBallLike[], bowlerName: string): BowlerFigures {
  let runsConceded = 0;
  let wickets = 0;
  let legalBalls = 0;

  for (const ball of balls) {
    if (ball.bowler !== bowlerName) continue;
    const chargedExtra = ball.extraType === 'wide' || ball.extraType === 'no_ball';
    runsConceded += ball.batterRuns + (chargedExtra ? ball.extraRuns : 0);
    if (ball.isWicket && ball.wicketType !== 'run_out') wickets += 1;
    if (ball.isLegal) legalBalls += 1;
  }

  return { name: bowlerName, runsConceded, wickets, legalBalls, oversDisplay: formatOvers(legalBalls).display };
}
