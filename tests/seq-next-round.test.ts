import { describe, expect, it } from 'vitest';
import { applyDelivery, createInitialMatchState } from '../src/server/simulator/reducer.js';
import { legal, testConfig } from './fixtures/roster.js';

describe('seq keeps climbing across round boundaries', () => {
  it('never resets seq when a match completes and loops into the next round', () => {
    let state = createInitialMatchState(0, testConfig(1)); // 1-over innings, fast loop
    const seqs: number[] = [];
    const rounds: number[] = [];

    // Enough deliveries to finish round 0 (innings 1 + innings 2) and start round 1.
    for (let i = 0; i < 20; i++) {
      const { state: next, ball } = applyDelivery(state, legal(4));
      seqs.push(ball.seq);
      rounds.push(ball.round);
      state = next;
    }

    expect(Math.max(...rounds)).toBeGreaterThan(0); // we did cross into round 1+

    for (let i = 1; i < seqs.length; i++) {
      expect(seqs[i]).toBe(seqs[i - 1]! + 1);
    }
    expect(seqs[0]).toBe(1);
    expect(new Set(seqs).size).toBe(seqs.length); // no repeats, ever
  });

  it('keeps a single global counter across many consecutive round restarts', () => {
    let state = createInitialMatchState(0, testConfig(1));
    let previousSeq = 0;
    let sawMultipleRounds = false;

    for (let i = 0; i < 80; i++) {
      const { state: next, ball } = applyDelivery(state, legal(4));
      expect(ball.seq).toBe(previousSeq + 1);
      previousSeq = ball.seq;
      if (next.round > state.round) sawMultipleRounds = true;
      state = next;
    }

    expect(sawMultipleRounds).toBe(true);
    expect(state.round).toBeGreaterThanOrEqual(2);
  });
});
