import { describe, expect, it } from 'vitest';
import { applyDelivery, createInitialMatchState } from '../src/server/simulator/reducer.js';
import { legal, testConfig, wicket } from './fixtures/roster.js';

describe('overEnded: when a ball closes out an over for scoring', () => {
  it('is null for every ball except the one that completes the over', () => {
    let state = createInitialMatchState(0, testConfig(20));
    for (let i = 0; i < 5; i++) {
      const { overEnded } = applyDelivery(state, legal(1));
      expect(overEnded).toBeNull();
      ({ state } = applyDelivery(state, legal(1)));
    }
  });

  it('fires on the 6th legal ball of an over, naming that over', () => {
    let state = createInitialMatchState(0, testConfig(20));
    for (let i = 0; i < 5; i++) {
      ({ state } = applyDelivery(state, legal(1)));
    }
    const { overEnded } = applyDelivery(state, legal(1));
    expect(overEnded).toEqual({ round: 0, innings: 1, over: 0 });
  });

  it('does not count a wide toward completing the over, so overEnded stays null', () => {
    let state = createInitialMatchState(0, testConfig(20));
    for (let i = 0; i < 6; i++) {
      const { state: next, overEnded } = applyDelivery(state, i === 5 ? { isLegal: false, extraType: 'wide', batterRuns: 0, extraRuns: 1, isWicket: false, wicketType: null } : legal(1));
      expect(overEnded).toBeNull();
      state = next;
    }
  });

  it('fires mid-over when all out, naming the over still in progress', () => {
    let state = createInitialMatchState(0, testConfig(20)); // TEAM_A has 3 batters -> all out after 2 wickets
    ({ state } = applyDelivery(state, wicket()));
    const { overEnded } = applyDelivery(state, wicket());
    expect(overEnded).toEqual({ round: 0, innings: 1, over: 0 });
  });

  it('fires mid-over when the chase target is reached, naming the over still in progress', () => {
    let state = createInitialMatchState(0, testConfig(3));
    ({ state } = applyDelivery(state, wicket()));
    ({ state } = applyDelivery(state, wicket())); // innings 2 begins, target = 1
    expect(state.current.overNumber).toBe(0);

    const { overEnded } = applyDelivery(state, legal(1)); // reaches target of 1, mid-over
    expect(overEnded).toEqual({ round: 0, innings: 2, over: 0 });
  });
});
