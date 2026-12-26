import { describe, expect, it } from 'vitest';
import { problemWithSummary } from '../src/server/summary/check-summary.js';
import { buildSummary, pickFacts, readyMade, stories, type Fact, type FinishedInnings } from '../src/server/summary/highlights.js';
import { EXAMPLES, summaryPrompt } from '../src/server/summary/summary.js';
import { applyDelivery, createInitialMatchState, decideOutcome } from '../src/shared/reducer.js';
import { DEMO_MATCH_CONFIG } from '../src/shared/roster.js';
import type { BallRow } from '../src/shared/types.js';
import { ballMessage } from './fixtures/ball-message.js';
import { expectNumbersToMatch } from './fixtures/check-summary-numbers.js';

const top: Fact = { kind: 'top_score', name: 'R. Shah', team: 'Jaipur', runs: 52, balls: 34, notOut: false, shared: false };
const bowling: Fact = { kind: 'best_bowling', name: 'B. Nambiar', team: 'Kochi Tides', wickets: 3, runs: 24, legalBalls: 24, overs: [1, 7, 13, 19], shared: false };
const last: Fact = { kind: 'last_overs', team: 'Kochi Tides', runs: 41, overs: [18, 19, 20] };
const big: Fact = { kind: 'big_over', team: 'Jaipur', runs: 22, over: 14, bowler: 'O. Jacob', shared: false };
const stand: Fact = { kind: 'stand', team: 'Jaipur', runs: 88, names: ['R. Shah', 'A. Verma'], overs: [1, 2, 3] };
const quick: Fact = { kind: 'quick_wickets', team: 'Jaipur', wickets: 3, balls: 7, overs: [14, 15] };
const ALL = [top, bowling, last, big, stand, quick];

type Row = Partial<BallRow>;
/** One innings from a list of balls: six to an over, "R. Shah" facing unless told otherwise. */
function innings(rows: Row[], extra: Partial<FinishedInnings> = {}): FinishedInnings {
  let legal = 0;
  const balls = rows.map((row, i) => {
    const ball = { ...ballMessage(i + 1, { batsman: 'R. Shah', nonStriker: 'A. Verma', bowler: 'B. Nambiar', batterRuns: 0, over: Math.floor(legal / 6) }), ...row } as unknown as BallRow;
    if (ball.isLegal) legal += 1;
    return ball;
  });
  return { balls, battingTeam: 'Jaipur', bowlingTeam: 'Kochi Tides', target: null, ...extra };
}
const over = (bowler: string, ...runs: number[]): Row[] => runs.map((batterRuns) => ({ bowler, batterRuns }));
const out = (row: Row = {}): Row => ({ isWicket: true, wicketType: 'caught', dismissedPlayer: 'R. Shah', ...row });

describe('our own highlights', () => {
  it('match the scorecard, number for number, over 400 simulated innings', () => {
    let state = createInitialMatchState(0, DEMO_MATCH_CONFIG);
    let round: BallRow[] = [];
    const kinds = new Set<string>();
    for (let done = 0; done < 400; ) {
      const before = state;
      const step = applyDelivery(state, decideOutcome());
      state = step.state;
      round.push(step.ball as unknown as BallRow);
      if (state.innings === before.innings && state.round === before.round) continue;
      done += 1;
      const finished = { balls: round.filter((b) => b.innings === before.innings), battingTeam: before.battingTeam.name, bowlingTeam: before.bowlingTeam.name, target: before.target };
      const summary = buildSummary(finished, pickFacts(finished), []);
      expectNumbersToMatch(summary, round);
      for (const h of summary.highlights) kinds.add(h.kind);
      if (state.round !== before.round) round = [];
    }
    expect([...kinds].sort()).toEqual(['best_bowling', 'big_over', 'last_overs', 'quick_wickets', 'stand', 'top_score']);
  });

  it('breaks a tie for top score on balls faced, and says it was shared', () => {
    const facts = pickFacts(innings([...over('B. Nambiar', 4, 4, 0), { batsman: 'A. Verma', batterRuns: 4 }, { batsman: 'A. Verma', batterRuns: 4 }]));
    expect(facts[0]).toMatchObject({ name: 'A. Verma', runs: 8, balls: 2, shared: true });
    expect(readyMade(facts[0])).toBe('A. Verma shared the top score and was not out, off 2 balls.');
  });

  it('picks most wickets, then fewest runs; a run-out is nobody\'s', () => {
    const a = [...over('B. Nambiar', 1, 1, 1, 1, 1), out()];
    const b = [...over('C. Varma', 0, 0, 0, 0, 1), out({ bowler: 'C. Varma' })];
    const c = [...over('G. Thomas', 0, 0, 0, 0), out({ bowler: 'G. Thomas', wicketType: 'run_out' }), out({ bowler: 'G. Thomas', wicketType: 'run_out' })];
    expect(pickFacts(innings([...a, ...b, ...c]))[1]).toMatchObject({ name: 'C. Varma', wickets: 1, runs: 1, overs: [2], shared: false });
  });

  it('with no wickets at all, picks the fewest runs an over', () => {
    const fact = pickFacts(innings([...over('B. Nambiar', 1, 1, 1, 1, 1, 1), ...over('C. Varma', 0, 0, 1, 0)]))[1];
    expect(fact).toMatchObject({ name: 'C. Varma', wickets: 0, runs: 1, legalBalls: 4 });
    expect(readyMade(fact)).toBe('C. Varma gave away the fewest runs an over, in 0.4 overs.');
  });

  it('manages an innings of one ball', () => {
    const facts = pickFacts(innings([{ batterRuns: 4 }], { target: 3 }));
    expect(facts.map((f) => f.kind)).toEqual(['top_score', 'best_bowling', 'stand']);
    expect(facts.map(readyMade).every((t) => !/undefined|NaN/.test(t))).toBe(true);
  });

  it('has one stand worth the whole total when the openers bat into the last over', () => {
    const late = [out(), out({ batsman: 'K. Iyer', dismissedPlayer: 'K. Iyer' })];
    const stand = stories(innings([...over('B. Nambiar', ...Array<number>(118).fill(1)), ...late])).find((f) => f.kind === 'stand');
    expect(stand).toMatchObject({ runs: 118, names: ['R. Shah', 'A. Verma'] });
  });

  it('counts a quick spell from the first wicket ball to the third', () => {
    const spell = stories(innings([{}, out(), {}, { isLegal: false, extraType: 'wide', extraRuns: 1 }, out(), out(), {}])).find((f) => f.kind === 'quick_wickets');
    expect(spell).toMatchObject({ wickets: 3, balls: 4 });
  });

  it.each([
    [{ target: null }, 'Jaipur finish on', '0.2 overs at 24.00 an over. Kochi Tides need 9.'],
    [{ target: 7 }, 'Jaipur win by 10 wickets', '0.2 overs at 24.00 an over. Kochi Tides made 6.'],
    [{ target: 9 }, 'Match tied', '0.2 overs at 24.00 an over. Kochi Tides made 8.'],
    [{ target: 10 }, 'Kochi Tides win by 1 run', '0.2 overs at 24.00 an over. Kochi Tides made 9.'],
    [{ target: 50 }, 'Kochi Tides win by 41 runs', '0.2 overs at 24.00 an over. Kochi Tides made 49.'],
  ])('%o is headed "%s"', (extra, heading, detail) => {
    const done = innings(over('B. Nambiar', 4, 4), extra);
    expect(buildSummary(done, pickFacts(done), [])).toMatchObject({ heading, detail });
  });
});

describe("checking the AI's sentences", () => {
  it('takes every example we give it, once the names and numbers are the real ones', () => {
    for (const fact of ALL) {
      for (const example of EXAMPLES[fact.kind]) {
        const [one, two] = fact.kind === 'stand' ? fact.names : fact.kind === 'best_bowling' ? [fact.name, fact.name] : fact.kind === 'big_over' ? ['', fact.bowler] : [top.name, ''];
        const balls = 'balls' in fact ? fact.balls : 0;
        const line = example.replace('T. Bose', one!).replace('E. Lobo', two!).replace('Pune', fact.team).replace(/\b(47|9) balls/, `${balls} balls`).replace('over 13', 'over 14').replace('Over 13', 'Over 14');
        expect([line, problemWithSummary(line, fact)]).toEqual([line, null]);
      }
    }
  });

  it.each([
    ['R. Shah made 52 off 34 balls, the highest score of the innings.', top],
    ['R. Shah led the way with 52 runs from just 34 balls.', top],
    ['R. Shah was unbeaten at the end, off 34 balls.', { ...top, notOut: true }],
    ['R. Shah shared the top score, off 34 balls.', { ...top, shared: true }],
    ['B. Nambiar took 3 wickets for 24 runs in 4 overs.', bowling],
    ['B. Nambiar finished with 3/24, the best figures of the innings.', bowling],
    ['Kochi added 41 runs in the final three overs.', last],
    ['O. Jacob bowled the most expensive over, which was over 14.', big],
    ['R. Shah and A. Verma put on 88 runs together, the best stand.', stand],
    ['Jaipur lost 3 wickets in the space of 7 balls.', quick],
  ] as [string, Fact][])('takes "%s"', (line, fact) => expect(problemWithSummary(line, fact)).toBeNull());

  it.each([
    ['R. Shah made 53 off 34 balls.', top, 'number'],
    ['R. Shah made 34 off 52 balls.', top, 'number'],
    ['R. Shah made 152 off 34 balls.', top, 'number'],
    ['R. Shah top-scored in just 52 balls.', top, 'number'],
    ['R. Shah top-scored with fifty off 34 balls.', top, 'fifty'],
    ['R. Shah top-scored and stayed not out, off 34 balls.', top, 'not out'],
    ['R. Shah shared the top score, off 34 balls.', top, 'shared'],
    ['R. Shah top-scored, off 34 balls.', { ...top, shared: true }, 'shared'],
    ['Shah top-scored, off 34 balls.', top, 'must name'],
    ['R. Shah and Kohli led the way, off 34 balls.', top, 'name'],
    ['Kohli and R. Shah led the way, off 34 balls.', top, 'safe words'],
    ['R. Shah top-scored with some superb shots, off 34 balls.', top, "isn't in our data"],
    ['R. Shah delighted the crowd, off 34 balls.', top, 'only a person watching'],
    ['R. Shah top-scored and he faced 34 balls.', top, "isn't in our data"],
    ['B. Nambiar took 24 wickets in 4 overs.', bowling, 'number'],
    ['B. Nambiar took 3 wickets in 3 overs.', bowling, 'number'],
    ['B. Nambiar had the best figures, in 4 overs.', { ...bowling, wickets: 0 }, 'mixes up'],
    ['B. Nambiar rattled the batters, in 4 overs.', bowling, 'travelled'],
    ['Kochi Tides made 41 runs in the first three overs.', last, 'last three overs'],
    ['Kochi Tides made 41 runs in the last five overs.', last, 'last three overs'],
    ['Over 15 was the biggest of the innings.', big, 'number'],
    ['Over 14 was the biggest, bowled by B. Nambiar.', big, 'safe words'],
    ['R. Shah put on the best stand of the innings.', stand, 'must name'],
    ['Jaipur lost 3 wickets in the space of 3 balls.', quick, 'number'],
    ['Jaipur lost 7 wickets in the space of 7 balls.', quick, 'number'],
    ['Kochi Tides lost this many wickets in 7 balls.', quick, 'name'],
    ['<b>R. Shah</b> top-scored, off 34 balls.', top, 'odd character'],
  ] as [string, Fact, string][])('refuses "%s"', (line, fact, why) => expect(problemWithSummary(line, fact)).toContain(why));

  it('tells the AI only about the match', () => {
    const prompt = summaryPrompt([top, bowling, { ...big, shared: true }]);
    for (const text of ['"R. Shah"', '"52 runs"', '"3/24"', '"4 overs"', 'must say it was shared']) expect(prompt).toContain(text);
  });
});
