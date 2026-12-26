import { deriveBatters, deriveBowlerFigures } from '../../shared/liveDisplay.js';
import { computeScorecard, formatOvers } from '../../shared/scorecard.js';
import type { Highlight, InningsSummary } from '../../shared/summary.js';
import type { BallRow } from '../../shared/types.js';

type Ball = Pick<BallRow, 'seq' | 'round' | 'innings' | 'over' | 'isLegal' | 'extraType' | 'batterRuns' | 'extraRuns' | 'isWicket' | 'wicketType' | 'dismissedPlayer' | 'batsman' | 'bowler' | 'nonStriker'>;

export interface FinishedInnings {
  /** Every ball of the innings, in order. */
  balls: Ball[];
  battingTeam: string;
  bowlingTeam: string;
  /** Null in the first innings. */
  target: number | null;
}

/** A highlight before it's worded. `shared` means someone else did exactly as well. */
export type Fact =
  | { kind: 'top_score'; name: string; team: string; runs: number; balls: number; notOut: boolean; shared: boolean }
  | { kind: 'best_bowling'; name: string; team: string; wickets: number; runs: number; legalBalls: number; overs: number[]; shared: boolean }
  | { kind: 'last_overs'; team: string; runs: number; overs: number[] }
  | { kind: 'big_over'; team: string; runs: number; over: number; bowler: string; shared: boolean }
  | { kind: 'stand'; team: string; runs: number; names: [string, string]; overs: number[] }
  | { kind: 'quick_wickets'; team: string; wickets: number; balls: number; overs: number[] };

const runsOf = (balls: Ball[]) => balls.reduce((sum, b) => sum + b.batterRuns + b.extraRuns, 0);
/** As fans count them: the first over is 1. */
const oversOf = (balls: Ball[]) => [...new Set(balls.map((b) => b.over + 1))];
const unique = (names: string[]) => [...new Set(names)];

/** Each over bowled, in order. Not finished until its sixth legal ball. */
export function oversIn(balls: Ball[]) {
  return oversOf(balls).map((over) => {
    const own = balls.filter((b) => b.over + 1 === over);
    return { over, runs: runsOf(own), wickets: own.filter((b) => b.isWicket).length, bowler: own[0]!.bowler, finished: own.filter((b) => b.isLegal).length === 6 };
  });
}

/** Each partnership, in order: from one wicket to the next, the wicket ball included. */
export function standsIn(balls: Ball[]) {
  const stands: Ball[][] = [[]];
  for (const ball of balls) {
    stands.at(-1)!.push(ball);
    if (ball.isWicket) stands.push([]);
  }
  return stands
    .filter((own) => own.length > 0)
    .map((own) => ({
      names: [own[0]!.batsman, own[0]!.nonStriker] as [string, string],
      runs: runsOf(own),
      balls: own.filter((b) => b.isLegal).length,
      overs: oversOf(own),
      unbroken: !own.at(-1)!.isWicket,
    }));
}

/** Runs given away for each legal ball. */
export const perBall = (f: { legalBalls: number; runsConceded: number }) => (f.legalBalls > 0 ? f.runsConceded / f.legalBalls : Infinity);

/** Most runs, then fewest balls, then whoever came in first. */
function topScore({ balls, battingTeam }: FinishedInnings): Fact {
  const order = unique(balls.flatMap((b) => [b.batsman, b.nonStriker]));
  const ranked = deriveBatters(balls, order).sort((a, b) => b.runs - a.runs || a.balls - b.balls);
  const best = ranked[0]!;
  return {
    kind: 'top_score',
    name: best.name,
    team: battingTeam,
    runs: best.runs,
    balls: best.balls,
    notOut: !balls.some((b) => b.isWicket && b.dismissedPlayer === best.name),
    shared: ranked[1]?.runs === best.runs,
  };
}

/** Most wickets, then fewest runs. If no bowler took one, the fewest runs an over. */
function bestBowling({ balls, bowlingTeam }: FinishedInnings): Fact {
  const figures = unique(balls.map((b) => b.bowler)).map((name) => deriveBowlerFigures(balls, name));
  const compare = figures.some((f) => f.wickets > 0)
    ? (a: (typeof figures)[number], b: (typeof figures)[number]) => b.wickets - a.wickets || a.runsConceded - b.runsConceded
    : (a: (typeof figures)[number], b: (typeof figures)[number]) => (perBall(a) === perBall(b) ? 0 : perBall(a) - perBall(b));
  const ranked = figures.sort(compare);
  const best = ranked[0]!;
  return {
    kind: 'best_bowling',
    name: best.name,
    team: bowlingTeam,
    wickets: best.wickets,
    runs: best.runsConceded,
    legalBalls: best.legalBalls,
    overs: oversOf(balls.filter((b) => b.bowler === best.name)),
    shared: ranked[1] !== undefined && compare(best, ranked[1]) === 0,
  };
}

/** Everything that could be the third highlight. Stands level with another are left out, so "the best" is always true. */
export function stories({ balls, battingTeam: team }: FinishedInnings): Fact[] {
  const found: Fact[] = [];

  const overs = oversOf(balls);
  if (overs.length >= 6) {
    const last = overs.slice(-3);
    found.push({ kind: 'last_overs', team, runs: runsOf(balls.filter((b) => last.includes(b.over + 1))), overs: last });
  }

  const [bigOver, nextOver] = oversIn(balls).sort((a, b) => b.runs - a.runs);
  found.push({ kind: 'big_over', team, runs: bigOver!.runs, over: bigOver!.over, bowler: bigOver!.bowler, shared: nextOver?.runs === bigOver!.runs });

  const [best, next] = standsIn(balls).sort((a, b) => b.runs - a.runs);
  if (next === undefined || next.runs < best!.runs) found.push({ kind: 'stand', team, runs: best!.runs, names: best!.names, overs: best!.overs });

  const fell = balls.flatMap((b, i) => (b.isWicket ? [i] : []));
  const spells = fell.slice(2).map((end, i) => balls.slice(fell[i]!, end + 1));
  const legal = (spell: Ball[]) => spell.filter((b) => b.isLegal).length;
  const quickest = spells.sort((a, b) => legal(a) - legal(b))[0];
  if (quickest) found.push({ kind: 'quick_wickets', team, wickets: 3, balls: legal(quickest), overs: oversOf(quickest) });
  return found;
}

/**
 * How unusual each is, so different things can be compared: 0 is an ordinary
 * innings. From 4000 simulated innings (mean and spread), 2026-12-26.
 */
function standsOut(fact: Fact): number {
  switch (fact.kind) {
    case 'last_overs':
      return (fact.runs - 24.5) / 7.3;
    case 'big_over':
      return fact.shared ? -Infinity : (fact.runs - 16.9) / 2.8;
    case 'stand':
      return (fact.runs - 65.9) / 25.6;
    case 'quick_wickets':
      return (15 - fact.balls) / 7;
    default:
      return -Infinity;
  }
}

/** The three highlights: top scorer, best bowling, and whatever else stands out most. */
export function pickFacts(innings: FinishedInnings): [Fact, Fact, Fact] {
  const third = stories(innings).reduce((best, fact) => (standsOut(fact) > standsOut(best) ? fact : best));
  return [topScore(innings), bestBowling(innings), third];
}

export const count = (n: number | string, one: string) => `${n} ${String(n) === '1' ? one : `${one}s`}`;
/** 24 balls is "4", 20 is "3.2". */
export const oversText = (legalBalls: number) => formatOvers(legalBalls).display.replace(/\.0$/, '');

export function figureOf(fact: Fact): string {
  if (fact.kind === 'best_bowling') return `${fact.wickets}/${fact.runs}`;
  if (fact.kind === 'quick_wickets') return String(fact.wickets);
  return String(fact.runs);
}

export function sourceOf(fact: Fact): string {
  if (fact.kind === 'top_score') return `From ${count(fact.balls, 'ball')} faced`;
  const overs = fact.kind === 'big_over' ? [fact.over] : fact.overs;
  if (overs.length === 1) return `From over ${overs[0]}`;
  if (fact.kind !== 'best_bowling' && overs.length > 2) return `From overs ${overs[0]} to ${overs.at(-1)}`;
  return `From overs ${overs.slice(0, -1).join(', ')} and ${overs.at(-1)}`;
}

/** Our own sentence. It reads on from the large number beside it. */
export function readyMade(fact: Fact): string {
  switch (fact.kind) {
    case 'top_score':
      return `${fact.name} ${fact.shared ? 'shared the top score' : 'top-scored'}${fact.notOut ? ' and was not out' : ''}, off ${count(fact.balls, 'ball')}.`;
    case 'best_bowling': {
      const overs = count(oversText(fact.legalBalls), 'over');
      if (fact.wickets === 0) return `${fact.name} gave away ${fact.shared ? 'the joint fewest' : 'the fewest'} runs an over, in ${overs}.`;
      return `${fact.name} ${fact.shared ? 'shared' : 'had'} the best figures, in ${overs}.`;
    }
    case 'last_overs':
      return 'Runs came from the last three overs.';
    case 'big_over':
      return `Runs came from over ${fact.over}, ${fact.shared ? 'the joint biggest' : 'the biggest'} of the innings.`;
    case 'stand':
      return `Runs came from the best stand, between ${fact.names[0]} and ${fact.names[1]}.`;
    case 'quick_wickets':
      return `Wickets fell in the space of ${count(fact.balls, 'ball')}.`;
  }
}

function headingFor({ battingTeam, bowlingTeam, target }: FinishedInnings, runs: number, wickets: number): string {
  if (target === null) return `${battingTeam} finish on`;
  if (runs >= target) return `${battingTeam} win by ${count(10 - wickets, 'wicket')}`;
  const short = target - 1 - runs;
  return short === 0 ? 'Match tied' : `${bowlingTeam} win by ${count(short, 'run')}`;
}

/** The whole summary, every number worked out from the innings' own balls. `written[i]` is the AI's sentence for a highlight, or null for ours. */
export function buildSummary(innings: FinishedInnings, facts: Fact[], written: (string | null)[]): InningsSummary {
  const { balls, battingTeam, bowlingTeam, target } = innings;
  const { runs, wickets, legalBalls, runRate } = computeScorecard(balls);
  const last = balls.at(-1)!;
  const rest = target === null ? `${bowlingTeam} need ${runs + 1}.` : `${bowlingTeam} made ${target - 1}.`;
  const highlights = facts.map((fact, i): Highlight => {
    const text = written[i] ?? null;
    return { kind: fact.kind, figure: figureOf(fact), text: text ?? readyMade(fact), source: sourceOf(fact), ai: text !== null };
  });
  return {
    type: 'innings_summary',
    round: last.round,
    innings: last.innings,
    seq: last.seq,
    team: battingTeam,
    runs,
    wickets,
    heading: headingFor(innings, runs, wickets),
    detail: `${count(oversText(legalBalls), 'over')} at ${runRate.toFixed(2)} an over. ${rest}`,
    highlights,
  };
}
