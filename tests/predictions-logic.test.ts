import { describe, expect, it } from 'vitest';
import { bucketFor, computeOpenOver, isPickOrphaned, pointsFor, type Bucket } from '../src/shared/predictions.js';

const BUCKETS: Bucket[] = ['0-5', '6-10', '11+'];

describe('pointsFor: all 9 scoring combinations', () => {
  const expected: Record<Bucket, Record<Bucket, number>> = {
    '0-5': { '0-5': 10, '6-10': 3, '11+': 0 },
    '6-10': { '0-5': 3, '6-10': 10, '11+': 3 },
    '11+': { '0-5': 0, '6-10': 3, '11+': 10 },
  };

  for (const picked of BUCKETS) {
    for (const actual of BUCKETS) {
      it(`picked ${picked}, actual ${actual} -> ${expected[picked][actual]}`, () => {
        expect(pointsFor(picked, actual)).toBe(expected[picked][actual]);
      });
    }
  }
});

describe('bucketFor', () => {
  it('buckets runs into 0-5, 6-10, 11+', () => {
    expect(bucketFor(0)).toBe('0-5');
    expect(bucketFor(5)).toBe('0-5');
    expect(bucketFor(6)).toBe('6-10');
    expect(bucketFor(10)).toBe('6-10');
    expect(bucketFor(11)).toBe('11+');
    expect(bucketFor(30)).toBe('11+');
  });
});

describe('computeOpenOver', () => {
  const oversLimit5 = { oversLimit: 5 };

  it('before a round\'s first ball, over 1 of innings 1 is open', () => {
    const open = computeOpenOver({ round: 0, innings: 1, ...oversLimit5 }, []);
    expect(open).toEqual({ round: 0, innings: 1, over: 1, ballsToLock: 0 });
  });

  it('once over 1 starts, over 2 opens (mid-over, incomplete)', () => {
    const balls = [{ over: 0, isLegal: true }, { over: 0, isLegal: true }];
    const open = computeOpenOver({ round: 0, innings: 1, ...oversLimit5 }, balls);
    expect(open).toEqual({ round: 0, innings: 1, over: 2, ballsToLock: 4 });
  });

  it('a wide as the first ball of an over locks it, even with zero legal balls', () => {
    const balls = [{ over: 0, isLegal: false }]; // a wide, no legal balls yet
    const open = computeOpenOver({ round: 0, innings: 1, ...oversLimit5 }, balls);
    expect(open).toEqual({ round: 0, innings: 1, over: 2, ballsToLock: 6 });
  });

  it('a wide as the first ball of an innings locks over 1, opening over 2', () => {
    // Same case as above, phrased at the innings boundary: innings 2 has
    // just begun and its very first ball is a wide.
    const balls = [{ over: 0, isLegal: false }];
    const open = computeOpenOver({ round: 0, innings: 2, ...oversLimit5 }, balls);
    expect(open).toEqual({ round: 0, innings: 2, over: 2, ballsToLock: 6 });
  });

  it('once over 1 completes (6 legal balls), over 2 is open with nothing started', () => {
    const balls = Array.from({ length: 6 }, () => ({ over: 0, isLegal: true }));
    const open = computeOpenOver({ round: 0, innings: 1, ...oversLimit5 }, balls);
    expect(open).toEqual({ round: 0, innings: 1, over: 2, ballsToLock: 0 });
  });

  it('during the last over of innings 1, innings 2 over 1 opens early (final-over rush)', () => {
    // oversLimit 5 -> last over is over index 4 (over 5). It has started (1 ball).
    const balls = [{ over: 4, isLegal: true }];
    const open = computeOpenOver({ round: 2, innings: 1, oversLimit: 5 }, balls);
    expect(open).toEqual({ round: 2, innings: 2, over: 1, ballsToLock: 5 });
  });

  it('a wide as the first ball of innings 1\'s last over also opens innings 2 over 1', () => {
    const balls = [{ over: 4, isLegal: false }];
    const open = computeOpenOver({ round: 2, innings: 1, oversLimit: 5 }, balls);
    expect(open).toEqual({ round: 2, innings: 2, over: 1, ballsToLock: 6 });
  });

  it('once innings 1 has fully ended, innings 2 over 1 is open (no balls yet in innings 2)', () => {
    const open = computeOpenOver({ round: 2, innings: 2, oversLimit: 5 }, []);
    expect(open).toEqual({ round: 2, innings: 2, over: 1, ballsToLock: 0 });
  });

  it('during the last over of innings 2, the NEXT round\'s over 1 of innings 1 opens early', () => {
    const balls = [{ over: 4, isLegal: true }, { over: 4, isLegal: true }];
    const open = computeOpenOver({ round: 2, innings: 2, oversLimit: 5 }, balls);
    expect(open).toEqual({ round: 3, innings: 1, over: 1, ballsToLock: 4 });
  });

  // An innings can also end EARLY (all out, or -- innings 2 only -- target
  // reached) well before the overs limit, with no "last over" rush at all.
  // bowlNextBall updates matches.round/innings atomically with the ball
  // that ends the innings, so by the time this is called again the caller
  // already passes the NEW round/innings with an empty ball list for it --
  // computeOpenOver doesn't need to know *why* the innings ended, only that
  // no balls exist yet for whatever innings/round is now current.
  it('innings 1 ending early (all out) opens innings 2 over 1 immediately, same as ending on overs', () => {
    const open = computeOpenOver({ round: 2, innings: 2, oversLimit: 5 }, []);
    expect(open).toEqual({ round: 2, innings: 2, over: 1, ballsToLock: 0 });
  });

  it('innings 2 ending early (target reached, or all out) opens the next round\'s over 1 immediately', () => {
    const open = computeOpenOver({ round: 3, innings: 1, oversLimit: 5 }, []);
    expect(open).toEqual({ round: 3, innings: 1, over: 1, ballsToLock: 0 });
  });
});

describe('isPickOrphaned', () => {
  const current = { round: 2, innings: 2 };

  it('is never orphaned once scored, no matter how old', () => {
    expect(isPickOrphaned({ round: 0, innings: 1, points: 0 }, current)).toBe(false);
    expect(isPickOrphaned({ round: 0, innings: 1, points: 10 }, current)).toBe(false);
  });

  it('is not orphaned for the innings/round still in progress', () => {
    expect(isPickOrphaned({ round: 2, innings: 2, points: null }, current)).toBe(false);
  });

  it('is not orphaned for an over not reached yet (the open over, possibly ahead via the final-over-rush)', () => {
    expect(isPickOrphaned({ round: 2, innings: 2, points: null }, { round: 2, innings: 1 })).toBe(false);
    expect(isPickOrphaned({ round: 3, innings: 1, points: null }, current)).toBe(false);
  });

  it('is orphaned once the match has moved past that innings/round without scoring it', () => {
    expect(isPickOrphaned({ round: 2, innings: 1, points: null }, current)).toBe(true); // same round, innings 1 is over
    expect(isPickOrphaned({ round: 1, innings: 2, points: null }, current)).toBe(true); // a whole round behind
  });
});
