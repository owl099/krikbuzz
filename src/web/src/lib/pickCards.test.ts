import { describe, expect, it } from 'vitest';
import { derivePickCards, type MyPick } from './pickCards.js';

const pick = (over: number, o: Partial<MyPick> = {}): MyPick => ({
  round: 1, innings: 1, over, bucket: '6-10', points: null, actualRuns: null, ...o,
});
const ball = (over: number, o = {}) => ({
  round: 1, innings: 1, over, isLegal: true, batterRuns: 0, extraRuns: 0, ...o,
});

describe('derivePickCards', () => {
  it('counts runs so far and balls left from the live balls (a wide adds a run, not a ball)', () => {
    const picks = { picks: [pick(3, { actualRuns: 99 })], asOf: { round: 1, innings: 1 } };
    const allRoundBalls = [ball(1, { batterRuns: 6 }), ball(2, { batterRuns: 4 }), ball(2, { isLegal: false, extraRuns: 1 })];
    expect(derivePickCards(picks, { round: 1, innings: 1, allRoundBalls }).current).toMatchObject({
      kind: 'locked', runsSoFar: 5, ballsLeft: 5,
    });

    allRoundBalls.push(ball(2, { batterRuns: 2 }));
    expect(derivePickCards(picks, { round: 1, innings: 1, allRoundBalls }).current).toMatchObject({ runsSoFar: 7, ballsLeft: 4 });
  });

  it('shows no locked card for a pick on the over still open', () => {
    const picks = { picks: [pick(3)], asOf: { round: 1, innings: 1 } };
    expect(derivePickCards(picks, { round: 1, innings: 1, allRoundBalls: [ball(1)] }).current).toBeNull();
  });

  it('takes the latest scored pick by round, then innings, then over', () => {
    const picks = [pick(19, { points: 10 }), pick(1, { round: 2, points: 0 }), pick(4, { innings: 2, points: 3 })];
    const { lastScored } = derivePickCards({ picks, asOf: null }, { round: 2, innings: 1, allRoundBalls: [] });
    expect(lastScored).toMatchObject({ round: 2, over: 1, points: 0 });
  });

  it('says "not bowled" once the innings ended before the over, until a later pick is scored', () => {
    const live = { round: 1, innings: 2, allRoundBalls: [ball(13)] };
    const asOf = { round: 1, innings: 2 };
    expect(derivePickCards({ picks: [pick(15)], asOf }, live).current).toMatchObject({ kind: 'not_bowled', pick: { over: 15 } });

    const later = pick(1, { innings: 2, points: 3, actualRuns: 4 });
    expect(derivePickCards({ picks: [pick(15), later], asOf }, live).current).toBeNull();
  });

  it('never says "not bowled" for an over that was bowled, or while the points are still being fetched', () => {
    const live = { round: 1, innings: 2, allRoundBalls: [] };
    // Requested before the innings ended: the server may have scored it since.
    expect(derivePickCards({ picks: [pick(20)], asOf: { round: 1, innings: 1 } }, live).current).toBeNull();
    expect(derivePickCards({ picks: [pick(20, { actualRuns: 7 })], asOf: { round: 1, innings: 2 } }, live).current).toBeNull();
  });
});
