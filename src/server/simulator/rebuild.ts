import type { ExtraType, MatchConfig, MatchSimState, WicketType } from './reducer.js';
import { applyDelivery, createInitialMatchState } from './reducer.js';
import type { BallRow } from '../matches/types.js';

/**
 * Reconstructs this round's live match state (strike, bowler quotas,
 * wickets, innings progress) purely from this round's saved balls — never
 * from an in-memory snapshot. The caller already knows the current round
 * from the locked `matches` row, so only that round's balls need loading
 * (not the whole match's history).
 *
 * `seq` on the returned state is a placeholder (0-based on replay order
 * within the round) — the caller always overwrites it with a fresh
 * MAX(seq)+1 over the whole match before bowling the next ball, so a
 * restart or a handover between processes never duplicates or skips seq.
 */
export function rebuildRoundState(config: MatchConfig, round: number, roundBalls: BallRow[]): MatchSimState {
  const sorted = [...roundBalls].sort((a, b) => a.seq - b.seq);

  let state = createInitialMatchState(round, config, 0);

  for (const row of sorted) {
    const { state: next } = applyDelivery(state, {
      isLegal: row.isLegal,
      extraType: row.extraType as ExtraType,
      batterRuns: row.batterRuns,
      extraRuns: row.extraRuns,
      isWicket: row.isWicket,
      wicketType: row.wicketType as WicketType | null,
    });
    state = next;
  }

  return state;
}
