import { describe, expect, it } from 'vitest';
import { applyDelivery, createInitialMatchState } from '../src/server/simulator/reducer.js';
import { legal, testConfig, wicket } from './fixtures/roster.js';

describe('strike rotation', () => {
  it('swaps strike on odd batter runs, not on even runs', () => {
    let state = createInitialMatchState(0, testConfig(20));
    expect(state.current.strikerIndex).toBe(0);
    expect(state.current.nonStrikerIndex).toBe(1);

    // 1 run -> swap
    ({ state } = applyDelivery(state, legal(1)));
    expect(state.current.strikerIndex).toBe(1);
    expect(state.current.nonStrikerIndex).toBe(0);

    // 4 runs -> no swap
    ({ state } = applyDelivery(state, legal(4)));
    expect(state.current.strikerIndex).toBe(1);
    expect(state.current.nonStrikerIndex).toBe(0);

    // 3 runs -> swap
    ({ state } = applyDelivery(state, legal(3)));
    expect(state.current.strikerIndex).toBe(0);
    expect(state.current.nonStrikerIndex).toBe(1);

    // 2 runs -> no swap
    ({ state } = applyDelivery(state, legal(2)));
    expect(state.current.strikerIndex).toBe(0);
    expect(state.current.nonStrikerIndex).toBe(1);
  });

  it('always swaps strike at the end of an over, on top of any odd-run swap', () => {
    let state = createInitialMatchState(0, testConfig(20));
    const strikerBeforeOver = state.current.strikerIndex;
    const nonStrikerBeforeOver = state.current.nonStrikerIndex;

    // 5 balls of 0 runs (no odd-run swaps), 6th ball is a single (odd run,
    // and also the last ball of the over): both triggers fire, netting back
    // to the original ends — exactly like real cricket.
    for (let i = 0; i < 5; i++) {
      ({ state } = applyDelivery(state, legal(0)));
    }
    expect(state.current.ballsInCurrentOver).toBe(5);
    ({ state } = applyDelivery(state, legal(1)));

    expect(state.current.overNumber).toBe(1);
    expect(state.current.ballsInCurrentOver).toBe(0);
    expect(state.current.strikerIndex).toBe(strikerBeforeOver);
    expect(state.current.nonStrikerIndex).toBe(nonStrikerBeforeOver);
  });

  it('swaps strike at the end of an over that ended on an even run too', () => {
    let state = createInitialMatchState(0, testConfig(20));
    for (let i = 0; i < 5; i++) {
      ({ state } = applyDelivery(state, legal(0)));
    }
    ({ state } = applyDelivery(state, legal(4))); // last ball of over, even run

    expect(state.current.overNumber).toBe(1);
    // Even run -> no odd-run swap, but over-end swap still fires once.
    expect(state.current.strikerIndex).toBe(1);
    expect(state.current.nonStrikerIndex).toBe(0);
  });

  it('does not swap strike for a wicket delivery', () => {
    let state = createInitialMatchState(0, testConfig(20));
    const strikerBefore = state.current.strikerIndex;
    const nonStrikerBefore = state.current.nonStrikerIndex;
    ({ state } = applyDelivery(state, wicket()));
    // non-striker end is unchanged; striker slot now holds the incoming batter
    expect(state.current.nonStrikerIndex).toBe(nonStrikerBefore);
    expect(state.current.strikerIndex).not.toBe(strikerBefore);
    expect(state.current.strikerIndex).toBe(2); // next batter in the order
  });
});
