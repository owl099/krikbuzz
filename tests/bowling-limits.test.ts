import { describe, expect, it } from 'vitest';
import { applyDelivery, createInitialMatchState, decideOutcome, MAX_OVERS_PER_BOWLER, type Delivery, type NewBall } from '../src/shared/reducer.js';
import { DEMO_MATCH_CONFIG, JAIPUR, KOCHI } from '../src/shared/roster.js';
import { legal } from './fixtures/roster.js';

/** Both innings of one match. */
function play(next: () => Delivery, config = DEMO_MATCH_CONFIG): NewBall[][] {
  let state = createInitialMatchState(0, config);
  const innings: NewBall[][] = [[], []];
  while (state.round === 0) {
    const { state: after, ball } = applyDelivery(state, next());
    innings[ball.innings - 1]!.push(ball);
    state = after;
  }
  return innings;
}

/** Who bowled each over, from the saved balls alone. */
function oversOf(balls: NewBall[]): string[] {
  const overs: Set<string>[] = [];
  for (const ball of balls) (overs[ball.over] ??= new Set()).add(ball.bowler);
  return overs.map((names) => {
    expect(names.size).toBe(1);
    return [...names][0]!;
  });
}

function expectLawful(overs: string[], team: typeof JAIPUR) {
  const count = new Map<string, number>();
  overs.forEach((name, i) => {
    expect(team.bowlers).toContain(name);
    if (i > 0) expect(name).not.toBe(overs[i - 1]);
    count.set(name, (count.get(name) ?? 0) + 1);
  });
  expect(Math.max(...count.values())).toBeLessThanOrEqual(4);
}

describe('who may bowl', () => {
  it.each([JAIPUR, KOCHI])('$name has 6 different bowlers, all from its own 11', (team) => {
    expect(new Set(team.bowlers).size).toBe(6);
    expect(new Set(team.battingOrder).size).toBe(11);
    for (const name of team.bowlers) expect(team.battingOrder).toContain(name);
  });

  it('500 random matches: nobody over 4 overs or bowling two in a row, and full innings have all 20', () => {
    let full = 0;
    for (let i = 0; i < 500; i++) {
      const [first, second] = play(() => decideOutcome());
      for (const [balls, team] of [[first!, KOCHI], [second!, JAIPUR]] as const) {
        const overs = oversOf(balls);
        expectLawful(overs, team);
        if (balls.filter((b) => b.isLegal).length === 120) {
          full++;
          expect(overs).toHaveLength(20);
        }
      }
    }
    expect(full).toBeGreaterThan(300);
  });

  it('all 20 overs are covered in both innings when nobody gets out', () => {
    for (const [i, balls] of play(() => legal(0)).entries()) {
      const overs = oversOf(balls);
      expect(overs).toHaveLength(20);
      expectLawful(overs, i === 0 ? KOCHI : JAIPUR);
      expect(new Set(overs).size).toBe(6);
    }
  });

  it('stops with an error rather than let a bowler go past the limit', () => {
    expect(MAX_OVERS_PER_BOWLER).toBe(4);
    const short = { ...DEMO_MATCH_CONFIG, teamB: { ...KOCHI, bowlers: KOCHI.bowlers.slice(0, 3) } };
    expect(() => play(() => legal(0), short)).toThrow('No bowler may bowl over 13');
    const alone = { ...DEMO_MATCH_CONFIG, teamB: { ...KOCHI, bowlers: KOCHI.bowlers.slice(0, 1) } };
    expect(() => play(() => legal(0), alone)).toThrow('No bowler may bowl over 2');
  });
});
