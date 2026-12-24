import { describe, expect, it } from 'vitest';
import { applyDelivery, createInitialMatchState, type NewBall } from '../src/server/simulator/reducer.js';
import { rebuildRoundState } from '../src/server/simulator/rebuild.js';
import type { BallRow } from '../src/server/matches/types.js';
import { legal, testConfig, wicket, wide } from './fixtures/roster.js';

function toBallRow(ball: NewBall): BallRow {
  return { ...ball, createdAt: new Date() };
}

describe('state rebuild after a restart', () => {
  it('reconstructs the exact live state from a round\'s saved balls, mid-over and mid-innings', () => {
    let state = createInitialMatchState(0, testConfig(20));
    const saved: BallRow[] = [];

    // 4 legal balls (1, 4, wicket, 2) + 1 wide: still mid-over, bowler not yet reset.
    const deliveries = [legal(1), wide(), legal(4), wicket(), legal(2)];
    for (const delivery of deliveries) {
      const result = applyDelivery(state, delivery);
      state = result.state;
      saved.push(toBallRow(result.ball));
    }

    expect(state.current.ballsInCurrentOver).toBe(4);
    expect(state.current.currentBowler).not.toBeNull();

    const rebuilt = rebuildRoundState(testConfig(20), state.round, saved);

    expect(rebuilt.round).toBe(state.round);
    expect(rebuilt.innings).toBe(state.innings);
    expect(rebuilt.target).toBe(state.target);
    expect(rebuilt.battingTeam.name).toBe(state.battingTeam.name);
    expect(rebuilt.bowlingTeam.name).toBe(state.bowlingTeam.name);

    expect(rebuilt.current.runs).toBe(state.current.runs);
    expect(rebuilt.current.wickets).toBe(state.current.wickets);
    expect(rebuilt.current.legalBalls).toBe(state.current.legalBalls);
    expect(rebuilt.current.ballsInCurrentOver).toBe(state.current.ballsInCurrentOver);
    expect(rebuilt.current.overNumber).toBe(state.current.overNumber);
    expect(rebuilt.current.strikerIndex).toBe(state.current.strikerIndex);
    expect(rebuilt.current.nonStrikerIndex).toBe(state.current.nonStrikerIndex);
    expect(rebuilt.current.nextBatterIndex).toBe(state.current.nextBatterIndex);
    expect(rebuilt.current.currentBowler).toBe(state.current.currentBowler);
    expect(rebuilt.current.lastOverBowler).toBe(state.current.lastOverBowler);
    expect([...rebuilt.current.outIndexes]).toEqual([...state.current.outIndexes]);
    expect([...rebuilt.current.bowlerOvers.entries()]).toEqual([...state.current.bowlerOvers.entries()]);
  });

  it('only replays the given round\'s balls, regardless of round number', () => {
    let state = createInitialMatchState(0, testConfig(1)); // 1-over innings -> short match
    const saved: BallRow[] = [];

    // Drive deliveries all the way through round 0 (innings 1 + innings 2)
    // into round 1, then a couple more balls into round 1.
    const script = [
      legal(4), legal(4), legal(4), legal(4), legal(4), legal(4), // innings 1 ends (overs), target 25
      legal(4), legal(4), legal(4), legal(4), legal(4), legal(4), // innings 2: 24 short of 25, ends on overs -> round 1
      legal(1), legal(2), // a couple of balls into round 1
    ];
    for (const delivery of script) {
      const result = applyDelivery(state, delivery);
      state = result.state;
      saved.push(toBallRow(result.ball));
    }

    expect(state.round).toBe(1); // sanity: we are indeed in round 1 now

    const round1Balls = saved.filter((b) => b.round === 1);
    const rebuilt = rebuildRoundState(testConfig(1), 1, round1Balls);
    expect(rebuilt.round).toBe(1);
    expect(rebuilt.current.runs).toBe(state.current.runs);
    expect(rebuilt.current.legalBalls).toBe(2);
  });

  it('rebuilds a round that has not had a single ball bowled yet, the same way a real boot would see it', () => {
    const rebuilt = rebuildRoundState(testConfig(20), 3, []);
    expect(rebuilt.round).toBe(3); // not always 0 -- a fresh round mid-match, not just a fresh match
    expect(rebuilt.innings).toBe(1);
    expect(rebuilt.current.runs).toBe(0);
  });
});
