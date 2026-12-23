import type { ExtraType, MatchConfig, MatchSimState, WicketType } from './reducer.js';
import { applyDelivery, createInitialMatchState } from './reducer.js';
import type { BallRow } from '../matches/types.js';

/**
 * Reconstructs live match state purely from this match's saved balls —
 * never from an in-memory snapshot. Finds the current round (the highest
 * round present), replays only that round's balls through the same
 * `applyDelivery` reducer the live simulator uses, and seeds `seq` from the
 * ball immediately before the round so the global sequence keeps climbing.
 */
export function rebuildState(config: MatchConfig, allBallsForMatch: BallRow[]): MatchSimState {
  if (allBallsForMatch.length === 0) {
    return createInitialMatchState(0, config, 0);
  }

  const sorted = [...allBallsForMatch].sort((a, b) => a.seq - b.seq);
  const currentRound = Math.max(...sorted.map((b) => b.round));
  const roundBalls = sorted.filter((b) => b.round === currentRound);
  const overallLastSeq = sorted[sorted.length - 1]!.seq;
  const seqBeforeRound = roundBalls.length > 0 ? roundBalls[0]!.seq - 1 : overallLastSeq;

  let state = createInitialMatchState(currentRound, config, seqBeforeRound);

  for (const row of roundBalls) {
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
