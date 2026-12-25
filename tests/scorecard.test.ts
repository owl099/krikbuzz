import { describe, expect, it } from 'vitest';
import { computeChaseStatus, computeRequiredRunRate, computeScorecard } from '../src/shared/scorecard.js';

function ball(
  seq: number,
  isLegal: boolean,
  batterRuns: number,
  extraRuns: number,
  isWicket = false,
) {
  return { seq, isLegal, batterRuns, extraRuns, isWicket };
}

describe('computeScorecard', () => {
  it('counts only legal balls toward overs', () => {
    const balls = [
      ball(1, true, 1, 0),
      ball(2, false, 0, 1), // wide: run + seq, no legal ball
      ball(3, true, 4, 0),
      ball(4, false, 0, 1), // no-ball: run + seq, no legal ball
      ball(5, true, 0, 0),
      ball(6, true, 0, 0, true), // wicket, legal
      ball(7, true, 1, 0),
    ];

    const card = computeScorecard(balls);

    // legal balls: seq 1,3,5,6,7 = 5 legal balls -> 0 completed overs, 5 in current over
    expect(card.legalBalls).toBe(5);
    expect(card.completedOvers).toBe(0);
    expect(card.ballsInCurrentOver).toBe(5);
    expect(card.oversDisplay).toBe('0.5');
    // runs: 1 + 1(wide) + 4 + 1(no-ball) + 0 + 0 + 1 = 8
    expect(card.runs).toBe(8);
    expect(card.wickets).toBe(1);
  });

  it('rolls over to a new over after exactly 6 legal balls', () => {
    const balls = Array.from({ length: 6 }, (_, i) => ball(i + 1, true, 1, 0));
    const card = computeScorecard(balls);
    expect(card.completedOvers).toBe(1);
    expect(card.ballsInCurrentOver).toBe(0);
    expect(card.oversDisplay).toBe('1.0');
    expect(card.legalBalls).toBe(6);
  });

  it('computes run rate from legal balls only, ignoring extras balls bowled', () => {
    // 12 legal balls (2 overs) for 12 runs, plus 3 wides adding 3 more runs
    // and 3 more seqs but no extra overs.
    const legalBalls = Array.from({ length: 12 }, (_, i) => ball(i + 1, true, 1, 0));
    const wides = [ball(100, false, 0, 1), ball(101, false, 0, 1), ball(102, false, 0, 1)];
    const card = computeScorecard([...legalBalls, ...wides]);

    expect(card.legalBalls).toBe(12);
    expect(card.completedOvers).toBe(2);
    expect(card.runs).toBe(15);
    expect(card.runRate).toBeCloseTo(15 / 2, 10);
  });

  it('returns zero run rate before any legal ball has been bowled', () => {
    const card = computeScorecard([ball(1, false, 0, 1)]);
    expect(card.legalBalls).toBe(0);
    expect(card.runRate).toBe(0);
  });

  it('is independent of input order (sorts by seq first)', () => {
    const inOrder = computeScorecard([ball(1, true, 1, 0), ball(2, true, 4, 0), ball(3, false, 0, 1)]);
    const shuffled = computeScorecard([ball(3, false, 0, 1), ball(1, true, 1, 0), ball(2, true, 4, 0)]);
    expect(shuffled).toEqual(inOrder);
  });
});

describe('computeRequiredRunRate', () => {
  const emptyCard = computeScorecard([]);

  it('is null outside innings 2', () => {
    const scorecard = computeScorecard([ball(1, true, 10, 0)]);
    expect(computeRequiredRunRate({ innings: 1, oversLimit: 20, target: 150, scorecard })).toBeNull();
  });

  it('is null when there is no target yet', () => {
    expect(computeRequiredRunRate({ innings: 2, oversLimit: 20, target: null, scorecard: emptyCard })).toBeNull();
  });

  it('is null once overs have run out', () => {
    const scorecard = computeScorecard(Array.from({ length: 120 }, (_, i) => ball(i + 1, true, 1, 0)));
    expect(computeRequiredRunRate({ innings: 2, oversLimit: 20, target: 200, scorecard })).toBeNull();
  });

  it('is 0 once the target has already been reached', () => {
    const scorecard = computeScorecard([ball(1, true, 100, 0)]);
    expect(computeRequiredRunRate({ innings: 2, oversLimit: 20, target: 50, scorecard })).toBe(0);
  });

  it('computes runs-needed per over remaining', () => {
    // 60 legal balls bowled (10 overs, 60 runs so far), 60 balls (10 overs)
    // remain; target 120 needs 60 more runs off those 60 balls -> RRR 6.0
    const scorecard = computeScorecard(Array.from({ length: 60 }, (_, i) => ball(i + 1, true, 1, 0)));
    const requiredRunRate = computeRequiredRunRate({ innings: 2, oversLimit: 20, target: 120, scorecard });
    expect(requiredRunRate).toBeCloseTo(6.0, 10);
  });
});

describe('computeChaseStatus', () => {
  const emptyCard = computeScorecard([]);

  it('is null outside innings 2', () => {
    const scorecard = computeScorecard([ball(1, true, 10, 0)]);
    expect(computeChaseStatus({ innings: 1, oversLimit: 20, target: 150, scorecard })).toBeNull();
  });

  it('is null when there is no target yet', () => {
    expect(computeChaseStatus({ innings: 2, oversLimit: 20, target: null, scorecard: emptyCard })).toBeNull();
  });

  it('is null once overs have run out', () => {
    const scorecard = computeScorecard(Array.from({ length: 120 }, (_, i) => ball(i + 1, true, 1, 0)));
    expect(computeChaseStatus({ innings: 2, oversLimit: 20, target: 200, scorecard })).toBeNull();
  });

  it('is null once the target has already been reached (nothing left to chase)', () => {
    const scorecard = computeScorecard([ball(1, true, 100, 0)]);
    expect(computeChaseStatus({ innings: 2, oversLimit: 20, target: 50, scorecard })).toBeNull();
  });

  it('reports runs needed and balls remaining mid-chase', () => {
    // 18 legal balls bowled (3 overs) for 25 runs; 102 balls remain; target 150 needs 125 more.
    const scorecard = computeScorecard(
      Array.from({ length: 18 }, (_, i) => ball(i + 1, true, i % 2 === 0 ? 2 : 1, 0)),
    );
    const status = computeChaseStatus({ innings: 2, oversLimit: 20, target: 150, scorecard });
    expect(status).toEqual({ runsNeeded: 150 - scorecard.runs, ballsRemaining: 120 - 18 });
  });
});
