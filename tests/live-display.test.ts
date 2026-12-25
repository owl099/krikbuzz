import { describe, expect, it } from 'vitest';
import { deriveBatters, deriveBowlerFigures } from '../src/shared/liveDisplay.js';
import { JAIPUR, KOCHI, teamNameForPlayer } from '../src/shared/roster.js';

function batterBall(batsman: string, batterRuns: number, isLegal = true) {
  return { isLegal, batterRuns, batsman };
}

function bowlerBall(opts: {
  bowler: string;
  batterRuns?: number;
  extraRuns?: number;
  extraType?: string | null;
  isWicket?: boolean;
  wicketType?: string | null;
  isLegal?: boolean;
}) {
  return {
    bowler: opts.bowler,
    batterRuns: opts.batterRuns ?? 0,
    extraRuns: opts.extraRuns ?? 0,
    extraType: opts.extraType ?? null,
    isWicket: opts.isWicket ?? false,
    wicketType: opts.wicketType ?? null,
    isLegal: opts.isLegal ?? true,
  };
}

describe('deriveBatters', () => {
  it('sums runs and legal balls faced per named batter, ignoring other batters in the innings', () => {
    const balls = [
      batterBall('A', 4),
      batterBall('B', 1),
      batterBall('A', 0, false), // a wide faced by A: no run credited beyond batterRuns (0 here), not a ball faced
      batterBall('A', 6),
      batterBall('C', 2), // a different batter entirely, must not leak into A/B totals
    ];

    const [a, b] = deriveBatters(balls, ['A', 'B']);
    expect(a).toEqual({ name: 'A', runs: 10, balls: 2 });
    expect(b).toEqual({ name: 'B', runs: 1, balls: 1 });
  });

  it('returns zeroed figures for a batter yet to face a ball', () => {
    const [opener] = deriveBatters([], ['Opener']);
    expect(opener).toEqual({ name: 'Opener', runs: 0, balls: 0 });
  });
});

describe('deriveBowlerFigures', () => {
  it('counts wide/no-ball extras as runs conceded but not byes or leg-byes', () => {
    const balls = [
      bowlerBall({ bowler: 'X', batterRuns: 4 }),
      bowlerBall({ bowler: 'X', extraRuns: 1, extraType: 'wide', isLegal: false }),
      bowlerBall({ bowler: 'X', extraRuns: 1, extraType: 'no_ball', isLegal: false }),
      bowlerBall({ bowler: 'X', extraRuns: 4, extraType: 'bye' }),
      bowlerBall({ bowler: 'X', extraRuns: 1, extraType: 'leg_bye' }),
      bowlerBall({ bowler: 'Y', batterRuns: 100 }), // a different bowler, must not leak in
    ];

    const figures = deriveBowlerFigures(balls, 'X');
    // conceded: 4 (off the bat) + 1 (wide) + 1 (no-ball) = 6 -- byes/leg-byes excluded
    expect(figures.runsConceded).toBe(6);
  });

  it('does not credit a run-out as the bowler\'s wicket, but does credit other dismissal types', () => {
    const balls = [
      bowlerBall({ bowler: 'X', isWicket: true, wicketType: 'run_out' }),
      bowlerBall({ bowler: 'X', isWicket: true, wicketType: 'bowled' }),
      bowlerBall({ bowler: 'X', isWicket: true, wicketType: 'caught' }),
    ];

    expect(deriveBowlerFigures(balls, 'X').wickets).toBe(2);
  });

  it('formats overs from legal balls bowled only', () => {
    const balls = [
      ...Array.from({ length: 8 }, () => bowlerBall({ bowler: 'X' })),
      bowlerBall({ bowler: 'X', extraType: 'wide', isLegal: false }),
    ];
    const figures = deriveBowlerFigures(balls, 'X');
    expect(figures.legalBalls).toBe(8);
    expect(figures.oversDisplay).toBe('1.2');
  });
});

describe('teamNameForPlayer', () => {
  it('resolves a player to their team by batting order', () => {
    expect(teamNameForPlayer(JAIPUR.battingOrder[0]!, JAIPUR, KOCHI)).toBe(JAIPUR.name);
    expect(teamNameForPlayer(KOCHI.battingOrder[0]!, JAIPUR, KOCHI)).toBe(KOCHI.name);
  });

  it('returns null for a name on neither roster', () => {
    expect(teamNameForPlayer('Nobody', JAIPUR, KOCHI)).toBeNull();
  });
});
