import { ballNumber } from '../../shared/ballNumber.js';
import { deriveBowlerFigures } from '../../shared/liveDisplay.js';
import { deriveInningsTabs } from '../../shared/inningsTabs.js';
import { rebuildRoundState } from '../../shared/rebuild.js';
import type { MatchConfig, MatchSimState } from '../../shared/reducer.js';
import { computeChaseStatus, computeRequiredRunRate, formatOvers } from '../../shared/scorecard.js';
import { deriveInningsScorecard, type BattingRow, type InningsScorecard } from '../../shared/scorecardDetail.js';
import type { BallRow } from '../../shared/types.js';
import { oversIn, perBall, standsIn } from '../summary/highlights.js';

/** Everything that can be looked up, described for the AI that picks one. */
export const LOOKUPS = {
  score: 'the score now, or how many runs a team has',
  target: 'the target',
  chase: 'runs still needed, balls left in the chase, who is winning now, or who won',
  run_rate: 'the current or required run rate',
  first_innings: 'the first innings total, or which team batted first',
  top_scorer: 'the batter with the most runs',
  player_batting: 'the runs, balls, fours or sixes of one named player',
  strike_rate: 'the strike rate of one named player',
  how_out: 'whether or how one named player got out',
  player_bowling: 'the wickets, runs conceded or overs of one named bowler',
  best_bowler: 'the bowler with the best figures or most wickets',
  economical_bowler: 'the most economical bowler: fewest runs an over. Not the most expensive one',
  last_wicket: 'the latest wicket: who took it, who got out, how, when',
  wickets: 'how many wickets have fallen',
  wides: 'how many wides',
  no_balls: 'how many no balls',
  extras: 'how many extras',
  fours: 'how many fours, or who hit the most',
  sixes: 'how many sixes, or who hit the most',
  boundaries: 'how many boundaries, fours and sixes together',
  runs_in_over: 'runs or wickets in one over given by its number',
  last_overs: 'runs or wickets in the last over, or the last few overs',
  best_over: 'the best over of an innings, or the over with the fewest runs. Not who bowled the most overs, nor the over with the most wickets',
  biggest_over: 'the over with the most runs: the biggest or most expensive over',
  this_over: 'the over being bowled now',
  overs_left: 'how many overs or balls are left in the innings',
  at_crease: 'who is batting now',
  current_bowler: 'who is bowling now',
  partnership: 'the current partnership',
  best_partnership: 'the biggest partnership of an innings',
  yet_to_bat: 'who has still to bat',
  teams: 'which teams are playing',
} as const;
export type Lookup = keyof typeof LOOKUPS;

export interface Question {
  lookup: Lookup;
  /** Exact roster names. More than one when the surname fits several players. */
  players: string[];
  team: string | null;
  number: number | null;
  /** The innings asked about, for the lookups that are about one innings. */
  innings?: 1 | 2 | null;
  /** True when `team` is the side bowling in that innings, not the side batting. */
  teamBowls?: boolean;
}

export interface Found {
  answer: string;
  figure: string | null;
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const runs = (n: number) => plural(n, 'run');
const list = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);
const plain = (answer: string): Found => ({ answer, figure: null });
const WAYS: Record<string, string> = { bowled: 'bowled by', caught: 'caught off', lbw: 'lbw to', stumped: 'stumped off' };

interface Side {
  team: string;
  bowlingTeam: string;
  balls: BallRow[];
  card: InningsScorecard;
}

export interface MatchView {
  sides: [Side, Side];
  /** 0 or 1: the innings in progress, or the second once the match is over. */
  now: 0 | 1;
  state: MatchSimState;
  finished: boolean;
  oversLimit: number;
  lastBall: BallRow;
}

/** Null before the first ball. Everything comes from this round's balls alone, so it can't disagree with itself. */
export function viewMatch(config: MatchConfig, round: number, roundBalls: BallRow[]): MatchView | null {
  const lastBall = roundBalls.at(-1);
  if (!lastBall) return null;
  const state = rebuildRoundState(config, round, roundBalls);
  const finished = state.round !== round; // the replay has moved on to the next round
  const sides = deriveInningsTabs(roundBalls, config.teamA, config.teamB).map((tab) => ({
    team: tab.battingTeam.name,
    bowlingTeam: tab.bowlingTeam.name,
    balls: tab.balls,
    card: deriveInningsScorecard(tab.balls, tab.battingTeam.battingOrder, tab.bowlingTeam.bowlers),
  })) as [Side, Side];
  return { sides, now: finished || state.innings === 2 ? 1 : 0, state, finished, oversLimit: config.oversLimit, lastBall };
}

export function sourceOf(view: MatchView): string {
  return `From the scorecard, up to ball ${ballNumber(view.lastBall)}`;
}

export function lookUp(q: Question, view: MatchView): Found {
  const { sides, now, state, finished, oversLimit } = view;
  const side = sides[now];
  const { total } = side.card;
  const scoreOf = (s: Side) => `${s.card.total.runs}/${s.card.total.wickets}`;
  const oversOf = (s: Side) => `${s.card.total.oversDisplay} overs`;
  const played = sides.filter((s) => s.balls.length > 0);
  const target = now === 1 ? sides[0].card.total.runs + 1 : null;
  const chase = computeChaseStatus({ innings: now + 1, oversLimit, target, scorecard: total });

  /** "7 wides in this match: Kochi Tides bowled 4, Jaipur 3." */
  const perTeam = (n: (s: Side) => number, one: string, many: string, who: (s: Side) => string, verb: string): Found => {
    const counts = played.map((s) => [who(s), n(s)] as const);
    const sum = counts.reduce((t, [, c]) => t + c, 0);
    const [first, second] = counts;
    const split = second && sum > 0 ? `: ${first![0]} ${verb} ${first![1]}, ${second[0]} ${second[1]}` : sum > 0 ? `, ${sum > 1 ? 'all ' : ''}${verb} by ${first![0]}` : '';
    return { figure: String(sum), answer: `${sum === 0 ? `No ${many}` : plural(sum, one, many)} in this match so far${split}.` };
  };

  const battingOf = (name: string) => {
    const s = sides.find((x) => x.card.batting.some((b) => b.name === name))!;
    return { side: s, row: s.card.batting.find((b) => b.name === name)! };
  };
  const bowlingOf = (name: string) => sides.flatMap((s) => s.card.bowling).find((b) => b.name === name);
  const hits = (name: string, value: number) => sides.flatMap((s) => s.balls).filter((b) => b.batsman === name && b.batterRuns === value).length;
  const most = (value: number): string => {
    const counts = sides.flatMap((s) => s.card.batting).map((b) => [b.name, hits(b.name, value)] as const);
    const best = Math.max(...counts.map(([, n]) => n));
    if (best < 2) return '';
    const names = counts.filter(([, n]) => n === best).map(([name]) => name);
    return names.length > 3 ? '' : ` ${list(names)} ${names.length === 1 ? 'has' : 'have'} the most, ${best}${names.length === 1 ? '' : ' each'}.`;
  };
  const wicketOf = (name: string) => sides.flatMap((s) => s.balls).find((b) => b.isWicket && b.dismissedPlayer === name);
  const wayOut = (b: BallRow) => (b.wicketType && WAYS[b.wicketType] ? `${WAYS[b.wicketType]} ${b.bowler}` : b.wicketType === 'run_out' ? 'run out' : 'out');
  const status = (row: BattingRow, s: Side) => (row.status.kind === 'out' ? `Out, ${wayOut(wicketOf(row.name)!)}.` : s === side && !finished ? 'Still batting.' : 'Not out.');
  const figures = (b: { wickets: number; runsConceded: number; oversDisplay: string }) => `${plural(b.wickets, 'wicket')} for ${runs(b.runsConceded)} in ${b.oversDisplay} overs`;

  /** Each player's answer in turn: two players can share a surname. */
  const each = (one: (name: string) => Found): Found => {
    const found = q.players.map(one);
    return found.length === 1 ? found[0]! : plain(found.map((f) => f.answer).join(' '));
  };
  const overRuns = (balls: BallRow[]) => {
    const scored = balls.reduce((sum, b) => sum + b.batterRuns + b.extraRuns, 0);
    const wickets = balls.filter((b) => b.isWicket).length;
    return { scored, text: `${runs(scored)}${wickets ? ` and ${plural(wickets, 'wicket')}` : ''}` };
  };

  /** The innings in progress, unless the question chose one. */
  const asked = q.innings ? sides[q.innings - 1]! : (sides.find((s) => q.team !== null && (q.teamBowls ? s.bowlingTeam : s.team) === q.team) ?? side);
  const notStarted = asked.balls.length === 0 ? plain(`${asked.team} haven't faced a ball yet, so there is nothing to compare in that innings.`) : null;
  const inInnings = `in the ${asked.team} innings`;
  const finishedOvers = oversIn(asked.balls).filter((o) => o.finished);
  const noOverYet = plain(`No over has finished yet ${inInnings}.`);
  type Over = (typeof finishedOvers)[number];
  const overText = (o: Over) => `${runs(o.runs)}, ${o.wickets === 0 ? 'no wickets' : plural(o.wickets, 'wicket')}, bowled by ${o.bowler}`;
  /** "over 5 (2 runs, 1 wicket, bowled by P. Nair)", or all of them if they're level. */
  const sameOvers = (overs: Over[]) => list(overs.map((o) => `over ${o.over} (${overText(o)})`)) + (overs.length > 1 ? ', which are level' : '');
  const mostRuns = () => finishedOvers.filter((o) => o.runs === Math.max(...finishedOvers.map((x) => x.runs)));

  switch (q.lookup) {
    case 'best_over': {
      if (notStarted) return notStarted;
      if (finishedOvers.length === 0) return noOverYet;
      if (finishedOvers.length === 1) return plain(`Only one over has finished ${inInnings}. It was ${sameOvers(finishedOvers)}.`);
      const fewest = Math.min(...finishedOvers.map((o) => o.runs));
      const cheap = finishedOvers.filter((o) => o.runs === fewest);
      const forBowlers = cheap.filter((o) => o.wickets === Math.max(...cheap.map((x) => x.wickets)));
      return plain(`Most runs ${inInnings}: ${sameOvers(mostRuns())}. Best for the bowling side: ${sameOvers(forBowlers)}.`);
    }
    case 'biggest_over': {
      if (notStarted) return notStarted;
      if (finishedOvers.length === 0) return noOverYet;
      const top = mostRuns();
      return { figure: String(top[0]!.runs), answer: `Most runs ${inInnings}: ${sameOvers(top)}.` };
    }
    case 'best_partnership': {
      if (notStarted) return notStarted;
      const stands = standsIn(asked.balls);
      const best = Math.max(...stands.map((s) => s.runs));
      if (best === 0) return plain(`No partnership has made a run yet ${inInnings}.`);
      const top = stands.filter((s) => s.runs === best);
      const inProgress = asked === side && !finished && total.wickets < 10;
      const text = top.map((s) => `${list(s.names)}, ${runs(s.runs)} off ${plural(s.balls, 'ball')}${s.unbroken && inProgress ? ' and still batting' : ''}`);
      return { figure: String(best), answer: `${top.length === 1 ? 'The biggest partnership' : `${top.length} partnerships are level as the biggest`} ${inInnings}: ${text.join('; ')}.` };
    }
    case 'economical_bowler': {
      if (notStarted) return notStarted;
      if (finishedOvers.length === 0) return noOverYet;
      const enough = asked.card.bowling.map((b) => deriveBowlerFigures(asked.balls, b.name)).filter((b) => b.legalBalls >= 12);
      if (enough.length === 0) return plain(`No bowler has finished 2 overs yet ${inInnings}.`);
      const top = enough.filter((b) => perBall(b) === Math.min(...enough.map(perBall)));
      const rate = (perBall(top[0]!) * 6).toFixed(2);
      return { figure: rate, answer: `${list(top.map((b) => b.name))} ${top.length === 1 ? 'is' : 'are level as'} the most economical ${inInnings}, at ${rate} runs an over: ${top.map((b) => (top.length === 1 ? '' : `${b.name} `) + figures(b)).join('; ')}. Only bowlers with 2 finished overs count.` };
    }
    case 'score': {
      const asked = q.team ? sides.find((s) => s.team === q.team)! : side;
      if (asked.balls.length === 0) return plain(now === 1 ? `${asked.team} are about to start their chase of ${target}.` : `${asked.team} haven't batted yet. ${side.team} are ${scoreOf(side)} after ${oversOf(side)}.`);
      if (asked !== side || finished) return { figure: scoreOf(asked), answer: `${asked.team} made ${scoreOf(asked)} in ${oversOf(asked)}.` };
      return { figure: scoreOf(side), answer: `${side.team} are ${scoreOf(side)} after ${oversOf(side)}.${chase ? ` They need ${runs(chase.runsNeeded)} off ${plural(chase.ballsRemaining, 'ball')}.` : ''}` };
    }
    case 'target':
      return target === null
        ? plain(`There's no target yet. ${side.team} are still batting first, on ${scoreOf(side)}.`)
        : { figure: String(target), answer: `The target is ${target}. ${sides[0].team} made ${scoreOf(sides[0])}.` };
    case 'chase': {
      if (finished) {
        const [first, second] = sides;
        const margin = first.card.total.runs - second.card.total.runs;
        const wicketsLeft = 10 - second.card.total.wickets;
        return plain(margin === 0 ? 'The match is tied.' : margin > 0 ? `${first.team} won by ${runs(margin)}.` : `${second.team} won by ${plural(wicketsLeft, 'wicket')}.`);
      }
      return chase
        ? { figure: String(chase.runsNeeded), answer: `It isn't over yet. ${side.team} need ${runs(chase.runsNeeded)} off ${plural(chase.ballsRemaining, 'ball')} to win, with ${plural(10 - total.wickets, 'wicket')} left.` }
        : plain(`It's too early to say. ${side.team} are batting first, ${scoreOf(side)} after ${oversOf(side)}, and the chase hasn't started.`);
    }
    case 'run_rate': {
      const required = computeRequiredRunRate({ innings: now + 1, oversLimit, target, scorecard: total });
      if (total.legalBalls === 0) return plain('No ball has counted in this innings yet, so there is no run rate.');
      const rate = total.runRate.toFixed(1);
      return { figure: rate, answer: `${side.team} are scoring ${rate} runs an over.${required && !finished ? ` They need ${required.toFixed(1)} an over from here.` : ''}` };
    }
    case 'first_innings': {
      const first = sides[0];
      return { figure: scoreOf(first), answer: now === 1 ? `${first.team} batted first and made ${scoreOf(first)} in ${oversOf(first)}.` : `${first.team} are batting first: ${scoreOf(first)} after ${oversOf(first)}.` };
    }
    case 'top_scorer': {
      const rows = sides.flatMap((s) => s.card.batting.map((row) => ({ row, s })));
      const best = Math.max(...rows.map(({ row }) => row.runs));
      if (best === 0) return plain('No batter has scored a run yet.');
      const top = rows.filter(({ row }) => row.runs === best);
      if (top.length > 1) return { figure: String(best), answer: `${list(top.map(({ row }) => row.name))} share the lead with ${runs(best)} each.` };
      const { row, s } = top[0]!;
      return { figure: String(best), answer: `${row.name} of ${s.team}, ${runs(row.runs)} off ${plural(row.balls, 'ball')}. ${status(row, s)}` };
    }
    case 'player_batting':
      return each((name) => {
        const { side: s, row } = battingOf(name);
        if (row.status.kind === 'yet_to_bat') return plain(`${name} ${now === 1 && s !== side ? "didn't bat" : "hasn't batted yet"}.`);
        const [fours, sixes] = [hits(name, 4), hits(name, 6)];
        const extra = [fours && plural(fours, 'four'), sixes && plural(sixes, 'six', 'sixes')].filter(Boolean).join(' and ');
        return { figure: String(row.runs), answer: `${name} has ${runs(row.runs)} off ${plural(row.balls, 'ball')}${extra ? `, with ${extra}` : ''}. ${status(row, s)}` };
      });
    case 'strike_rate':
      return each((name) => {
        const { row } = battingOf(name);
        if (row.strikeRate === null) return plain(`${name} hasn't faced a ball.`);
        return { figure: row.strikeRate.toFixed(1), answer: `${name} has a strike rate of ${row.strikeRate.toFixed(1)}: ${runs(row.runs)} off ${plural(row.balls, 'ball')}.` };
      });
    case 'how_out':
      return each((name) => {
        const { side: s, row } = battingOf(name);
        const ball = wicketOf(name);
        if (ball) return plain(`${name} was ${wayOut(ball)} at ${ballNumber(ball)}, for ${runs(row.runs)} off ${plural(row.balls, 'ball')}.`);
        if (row.status.kind === 'yet_to_bat') return plain(`${name} ${now === 1 && s !== side ? "didn't bat" : "hasn't batted yet"}.`);
        return plain(`${name} is not out, on ${runs(row.runs)} off ${plural(row.balls, 'ball')}.`);
      });
    case 'player_bowling':
      return each((name) => {
        const b = bowlingOf(name);
        return b ? { figure: `${b.wickets}/${b.runsConceded}`, answer: `${name} has ${figures(b)}.` } : plain(`${name} hasn't bowled in this match.`);
      });
    case 'best_bowler': {
      const [best, second] = sides.flatMap((s) => s.card.bowling).sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded);
      if (!best || best.wickets === 0) return plain('No bowler has taken a wicket yet.');
      const level = second && second.wickets === best.wickets && second.runsConceded === best.runsConceded;
      return { figure: `${best.wickets}/${best.runsConceded}`, answer: level ? `${best.name} and ${second.name} are level, each with ${plural(best.wickets, 'wicket')} for ${runs(best.runsConceded)}.` : `${best.name}, ${figures(best)}.` };
    }
    case 'last_wicket': {
      const s = [...played].reverse().find((x) => x.balls.some((b) => b.isWicket));
      if (!s) return plain('No wicket has fallen yet.');
      const at = s.balls.map((b) => b.isWicket).lastIndexOf(true);
      const ball = s.balls[at]!;
      const upTo = s.balls.slice(0, at + 1);
      const score = `${overRuns(upTo).scored}/${upTo.filter((b) => b.isWicket).length}`;
      const out = ball.dismissedPlayer ?? ball.batsman;
      return ball.wicketType === 'run_out'
        ? { figure: out, answer: `${out} was run out at ${ballNumber(ball)}, so no bowler gets the wicket. ${s.team} were ${score}.` }
        : { figure: ball.bowler, answer: `${ball.bowler} took it at ${ballNumber(ball)}: ${out} was ${ball.wicketType && WAYS[ball.wicketType] ? ball.wicketType : 'out'}. ${s.team} were ${score}.` };
    }
    case 'wickets':
      return perTeam((s) => s.card.total.wickets, 'wicket', 'wickets', (s) => s.team, 'lost');
    case 'wides':
      return perTeam((s) => s.balls.filter((b) => b.extraType === 'wide').length, 'wide', 'wides', (s) => s.bowlingTeam, 'bowled');
    case 'no_balls':
      return perTeam((s) => s.balls.filter((b) => b.extraType === 'no_ball').length, 'no ball', 'no balls', (s) => s.bowlingTeam, 'bowled');
    case 'extras':
      return perTeam((s) => s.card.extras, 'extra', 'extras', (s) => s.bowlingTeam, 'conceded');
    case 'fours':
    case 'sixes': {
      const value = q.lookup === 'fours' ? 4 : 6;
      const found = perTeam((s) => s.balls.filter((b) => b.batterRuns === value).length, value === 4 ? 'four' : 'six', q.lookup, (s) => s.team, 'hit');
      return { ...found, answer: found.answer + most(value) };
    }
    case 'boundaries': {
      const [fours, sixes] = [4, 6].map((v) => sides.flatMap((s) => s.balls).filter((b) => b.batterRuns === v).length) as [number, number];
      return { figure: String(fours + sixes), answer: `${plural(fours + sixes, 'boundary', 'boundaries')} in this match so far: ${plural(fours, 'four')} and ${plural(sixes, 'six', 'sixes')}.` };
    }
    case 'runs_in_over': {
      const n = q.number;
      if (n === null) return plain('Which over? Ask with its number, like "runs in over 5".');
      if (n < 1 || n > oversLimit) return plain(`Each innings has ${oversLimit} overs. Ask for one from 1 to ${oversLimit}.`);
      const overs = played.map((s) => ({ s, balls: s.balls.filter((b) => b.over === n - 1) })).filter((o) => o.balls.length > 0);
      if (overs.length === 0) return plain(`Over ${n} hasn't been bowled yet.`);
      const text = overs.map(({ s, balls }) => `${s.team} got ${overRuns(balls).text}`).join('; ');
      return { figure: overs.length === 1 ? String(overRuns(overs[0]!.balls).scored) : null, answer: `Over ${n}: ${text}${view.lastBall.over === n - 1 && !finished && total.ballsInCurrentOver > 0 ? ', and it is still being bowled' : ''}.` };
    }
    case 'last_overs': {
      // Finished overs only, from the innings in progress unless it has none yet.
      const s = total.completedOvers > 0 ? side : sides[0];
      const done = s.card.total.completedOvers;
      if (done === 0) return plain(`The first over is still being bowled: ${overRuns(side.balls).text} so far.`);
      const n = Math.min(Math.max(q.number ?? 1, 1), done);
      const { scored, text } = overRuns(s.balls.filter((b) => b.over >= done - n && b.over < done));
      return { figure: String(scored), answer: n === 1 ? `Over ${done}, the last one finished, gave ${s.team} ${text}.` : `The last ${n} finished overs gave ${s.team} ${text}.` };
    }
    case 'this_over': {
      const over = total.completedOvers;
      const balls = side.balls.filter((b) => b.over === over);
      if (balls.length === 0) return plain(finished ? 'The match has just finished.' : `Over ${over + 1} is about to start.`);
      const { scored, text } = overRuns(balls);
      return { figure: String(scored), answer: `Over ${over + 1} so far: ${text}, bowled by ${balls.at(-1)!.bowler}.` };
    }
    case 'overs_left': {
      const left = finished ? 0 : oversLimit * 6 - total.legalBalls;
      return { figure: formatOvers(left).display, answer: `${plural(left, 'ball')} left in this innings, which is ${formatOvers(left).display} overs.` };
    }
    case 'at_crease': {
      if (finished) return plain('The match has just finished.');
      const order = state.battingTeam.battingOrder;
      const names = [state.current.strikerIndex, state.current.nonStrikerIndex].map((i) => order[i]).filter((n): n is string => n !== undefined);
      return plain(`${list(names.map((name) => { const { row } = battingOf(name); return `${name} (${row.runs} off ${row.balls})`; }))} are batting for ${side.team}.`);
    }
    case 'current_bowler': {
      const name = state.current.currentBowler;
      if (finished || !name) return plain('Nobody is bowling right now.');
      const b = bowlingOf(name);
      return { figure: name, answer: `${name} is bowling for ${side.bowlingTeam}${b ? `: ${figures(b)}` : ', and has just come on'}.` };
    }
    case 'partnership': {
      const since = side.balls.slice(side.balls.map((b) => b.isWicket).lastIndexOf(true) + 1);
      const { scored } = overRuns(since);
      return { figure: String(scored), answer: `The current partnership is ${runs(scored)} off ${plural(since.filter((b) => b.isLegal).length, 'ball')}.` };
    }
    case 'yet_to_bat': {
      const atCrease = finished ? [] : [state.current.strikerIndex, state.current.nonStrikerIndex].map((i) => state.battingTeam.battingOrder[i]);
      const names = side.card.batting.filter((b) => b.status.kind === 'yet_to_bat' && !atCrease.includes(b.name)).map((b) => b.name);
      return names.length === 0 ? plain(`Everyone in the ${side.team} side has batted.`) : { figure: String(names.length), answer: `Still to bat for ${side.team}: ${list(names)}.` };
    }
    case 'teams':
      return plain(`${sides[0].team} and ${sides[1].team}. ${sides[0].team} batted first.`);
  }
}
