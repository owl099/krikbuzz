import type { ExtraType, MatchConfig, MatchSimState, WicketType } from './reducer.js';
import { applyDelivery, createInitialMatchState } from './reducer.js';

/** The only fields a replay actually reads -- satisfied by both the server's BallRow (DB row, `createdAt: Date`) and the client's BallMessage (WS/REST payload, `ts: string`), so the same replay runs on either side. */
export interface RebuildBallLike {
  seq: number;
  isLegal: boolean;
  extraType: string | null;
  batterRuns: number;
  extraRuns: number;
  isWicket: boolean;
  wicketType: string | null;
}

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
export function rebuildRoundState(config: MatchConfig, round: number, roundBalls: RebuildBallLike[]): MatchSimState {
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
