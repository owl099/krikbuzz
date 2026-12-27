import { useEffect, useState } from 'react';
import type { InningsSummary } from '../../../shared/summary.js';
import { computeScorecard } from '../../../shared/scorecard.js';
import type { BallMessage } from '../../../shared/types.js';
import { apiFetch } from './api.js';

/** More balls than a match of 20 overs a side ever has, extras included. */
const MATCH_BALLS = 400;

type Scorecard = ReturnType<typeof computeScorecard>;

/**
 * Both innings' scores once a match is over. The summary only covers the last
 * innings, so these come from the match's own balls: the page's, or, once the
 * next match has replaced those, asked for again. Null until they're here.
 */
export function useMatchResult(matchId: string, summary: InningsSummary | null, pageBalls: BallMessage[]): { first: Scorecard; second: Scorecard } | null {
  const [fetched, setFetched] = useState<BallMessage[]>([]);
  const finished = summary?.innings === 2 ? summary : null;
  const round = finished?.round;
  const seq = finished?.seq;
  const ofMatch = (balls: BallMessage[]) => (seq === undefined ? [] : balls.filter((b) => b.round === round && b.seq <= seq));
  const onPage = ofMatch(pageBalls);
  const missing = seq !== undefined && onPage.at(-1)?.seq !== seq;

  useEffect(() => {
    if (!missing || seq === undefined) return;
    let current = true;
    apiFetch<{ balls: BallMessage[] }>(`/api/matches/${encodeURIComponent(matchId)}/balls?since=${Math.max(0, seq - MATCH_BALLS)}`).then(
      ({ balls }) => current && setFetched(balls),
      () => {}, // the last innings' score is still shown
    );
    return () => {
      current = false;
    };
  }, [matchId, missing, seq]);

  const balls = missing ? ofMatch(fetched) : onPage;
  const [first, second] = [balls.filter((b) => b.innings === 1), balls.filter((b) => b.innings === 2)];
  if (first.length === 0 || second.length === 0) return null;
  return { first: computeScorecard(first), second: computeScorecard(second) };
}
