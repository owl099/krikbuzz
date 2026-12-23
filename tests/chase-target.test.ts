import { describe, expect, it } from 'vitest';
import { applyDelivery, createInitialMatchState } from '../src/server/simulator/reducer.js';
import { legal, TEAM_A, TEAM_B, testConfig, wicket } from './fixtures/roster.js';

describe('innings 2 ends on target reached', () => {
  it('ends the chase the instant the target is reached, even with overs and wickets left', () => {
    let state = createInitialMatchState(0, testConfig(3));

    // Innings 1: two quick wickets for 0 runs -> all out, target = 1.
    ({ state } = applyDelivery(state, wicket()));
    ({ state } = applyDelivery(state, wicket()));

    expect(state.innings).toBe(2);
    expect(state.target).toBe(1);
    expect(state.battingTeam.name).toBe(TEAM_B.name);
    expect(state.round).toBe(0); // still the same round, just a new innings

    // Innings 2, ball 1: a single reaches the target of 1.
    const before = state;
    const { state: after, ball } = applyDelivery(state, legal(1));

    expect(ball.round).toBe(0);
    expect(ball.innings).toBe(2);
    expect(ball.seq).toBe(before.seq + 1);

    // Match is complete: rolled straight into a fresh round, teams restored
    // to their original batting order, seq keeps climbing.
    expect(after.round).toBe(1);
    expect(after.innings).toBe(1);
    expect(after.target).toBeNull();
    expect(after.battingTeam.name).toBe(TEAM_A.name);
    expect(after.bowlingTeam.name).toBe(TEAM_B.name);
    expect(after.current.runs).toBe(0);
    expect(after.seq).toBe(ball.seq);
  });

  it('does not end the chase early when runs are still short of target', () => {
    let state = createInitialMatchState(0, testConfig(3));
    ({ state } = applyDelivery(state, wicket()));
    ({ state } = applyDelivery(state, wicket())); // target = 1, innings 2 begins

    // Score 0 runs off the first ball: target not reached yet.
    const { state: after } = applyDelivery(state, legal(0));
    expect(after.innings).toBe(2);
    expect(after.round).toBe(0);
    expect(after.current.runs).toBe(0);
  });

  it('still ends innings 2 by overs exhausted when the target is never reached', () => {
    let state = createInitialMatchState(0, testConfig(1)); // 1 over = 6 legal balls
    ({ state } = applyDelivery(state, wicket()));
    ({ state } = applyDelivery(state, wicket())); // target = 1

    // Score nothing for the whole over -> overs exhausted before any run is scored.
    for (let i = 0; i < 5; i++) {
      ({ state } = applyDelivery(state, legal(0)));
    }
    const { state: after } = applyDelivery(state, legal(0));

    expect(after.round).toBe(1); // match completed via overs, not the target
  });
});
