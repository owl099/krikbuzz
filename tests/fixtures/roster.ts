import type { TeamRoster } from '../../src/server/simulator/roster.js';
import type { MatchConfig } from '../../src/server/simulator/reducer.js';

// Small, deterministic rosters for reducer tests: 3 batters (so "all out" is
// reachable in 2 wickets) and 2 bowlers (enough to satisfy the "no two overs
// in a row" + "max 4 overs each" rules without the full 11-a-side roster).
export const TEAM_A: TeamRoster = {
  name: 'Alpha',
  battingOrder: ['A1', 'A2', 'A3'],
  bowlers: ['B-bowl1', 'B-bowl2'],
};

export const TEAM_B: TeamRoster = {
  name: 'Bravo',
  battingOrder: ['B1', 'B2', 'B3'],
  bowlers: ['A-bowl1', 'A-bowl2'],
};

export function testConfig(oversLimit: number): MatchConfig {
  return { oversLimit, teamA: TEAM_A, teamB: TEAM_B };
}

export function legal(batterRuns: number) {
  return { isLegal: true, extraType: null, batterRuns, extraRuns: 0, isWicket: false, wicketType: null } as const;
}

export function wicket() {
  return { isLegal: true, extraType: null, batterRuns: 0, extraRuns: 0, isWicket: true, wicketType: 'bowled' } as const;
}

export function wide() {
  return { isLegal: false, extraType: 'wide', batterRuns: 0, extraRuns: 1, isWicket: false, wicketType: null } as const;
}

export function noBall() {
  return { isLegal: false, extraType: 'no_ball', batterRuns: 0, extraRuns: 1, isWicket: false, wicketType: null } as const;
}
