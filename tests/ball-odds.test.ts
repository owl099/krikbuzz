import { describe, expect, it } from 'vitest';
import { applyDelivery, createInitialMatchState, decideOutcome } from '../src/server/simulator/reducer.js';
import { DEMO_MATCH_CONFIG } from '../src/server/simulator/roster.js';
import { bucketFor, type Bucket } from '../src/server/matches/predictions.js';

// Deterministic PRNG so this test's numbers never flake.
function mulberry32(seed: number): () => number {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function simulateMatch(rng: () => number) {
  const config = {
    oversLimit: DEMO_MATCH_CONFIG.oversLimit,
    teamA: DEMO_MATCH_CONFIG.teamA,
    teamB: DEMO_MATCH_CONFIG.teamB,
  };
  let state = createInitialMatchState(0, config);
  const startRound = state.round;
  let overRuns = 0;
  let wicketsThisInnings = 0;
  const overRunsList: number[] = [];
  const inningsWicketsList: number[] = [];

  // A match is both innings of round `startRound`; the reducer rolls over
  // to `startRound + 1` the instant innings 2 ends.
  while (state.round === startRound) {
    const delivery = decideOutcome(rng);
    const prevRound = state.round;
    const prevInnings = state.innings;
    const { state: next, ball, overEnded } = applyDelivery(state, delivery);

    overRuns += delivery.batterRuns + delivery.extraRuns;
    if (ball.isWicket) wicketsThisInnings += 1;
    if (overEnded) {
      overRunsList.push(overRuns);
      overRuns = 0;
    }
    if (next.round !== prevRound || next.innings !== prevInnings) {
      inningsWicketsList.push(wicketsThisInnings);
      wicketsThisInnings = 0;
    }
    state = next;
  }

  return { overRunsList, inningsWicketsList };
}

describe('decideOutcome ball odds', () => {
  it('average roughly 8 runs/over and 6-7 wickets/innings across 500 simulated matches, with no bucket favored more than half the time', () => {
    const rng = mulberry32(42);
    const allOverRuns: number[] = [];
    const allWickets: number[] = [];
    const bucketCounts: Record<Bucket, number> = { '0-5': 0, '6-10': 0, '11+': 0 };

    for (let i = 0; i < 500; i++) {
      const { overRunsList, inningsWicketsList } = simulateMatch(rng);
      for (const runs of overRunsList) {
        allOverRuns.push(runs);
        bucketCounts[bucketFor(runs)] += 1;
      }
      allWickets.push(...inningsWicketsList);
    }

    const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    const avgRunsPerOver = mean(allOverRuns);
    const avgWicketsPerInnings = mean(allWickets);

    expect(avgRunsPerOver).toBeGreaterThan(7);
    expect(avgRunsPerOver).toBeLessThan(9);
    expect(avgWicketsPerInnings).toBeGreaterThanOrEqual(5.5);
    expect(avgWicketsPerInnings).toBeLessThanOrEqual(7.5);

    for (const bucket of Object.keys(bucketCounts) as Bucket[]) {
      const pct = (100 * bucketCounts[bucket]) / allOverRuns.length;
      expect(pct).toBeLessThan(50);
    }
  });
});
