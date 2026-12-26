import { useCallback, useEffect, useMemo, useState } from 'react';
import type { OpenOver } from '../../../shared/predictions.js';
import { useAuth } from './auth-context.js';
import { apiFetch } from './api.js';
import { samePick, type MyPick } from './pickCards.js';

export interface MatchPosition {
  round: number;
  innings: number;
}

export interface MyPicks {
  picks: MyPick[];
  /** Where the match was when `picks` was last requested -- a pick still unscored here, for an innings before this one, never will be. */
  asOf: MatchPosition | null;
  /** Records a pick the server just accepted, without waiting for the next refetch. */
  addSaved: (pick: MyPick) => void;
}

/** This fan's own picks, refetched whenever the open over changes or an innings ends -- by then the over before it has been scored. */
export function useMyPicks(
  matchId: string,
  live: { round: number | null; innings: number | null; openOver: OpenOver | null },
): MyPicks {
  const { round, innings, openOver } = live;
  const { auth } = useAuth();
  const token = auth?.token ?? null;
  const [fetched, setFetched] = useState<{ picks: MyPick[]; asOf: MatchPosition | null }>({ picks: [], asOf: null });
  const [saved, setSaved] = useState<MyPick[]>([]);
  const openOverKey = openOver ? `${openOver.round}-${openOver.innings}-${openOver.over}` : null;

  useEffect(() => {
    setFetched({ picks: [], asOf: null });
    setSaved([]);
  }, [token, matchId]);

  useEffect(() => {
    if (!token || !openOverKey || round === null || innings === null) return;
    let cancelled = false;
    apiFetch<{ picks: MyPick[] }>(`/api/matches/${matchId}/predictions/mine`, { token })
      .then((data) => {
        if (!cancelled) setFetched({ picks: data.picks, asOf: { round, innings } });
      })
      .catch(() => {
        // Non-fatal: earlier picks just won't be shown this time.
      });
    return () => {
      cancelled = true;
    };
  }, [token, matchId, openOverKey, round, innings]);

  const addSaved = useCallback((pick: MyPick) => setSaved((prev) => [...prev, pick]), []);

  // A pick saved while a slower refetch was still in flight isn't in that
  // response, so keep it alongside until the server's own copy shows up.
  const picks = useMemo(
    () => [...fetched.picks, ...saved.filter((s) => !fetched.picks.some((f) => samePick(f, s)))],
    [fetched.picks, saved],
  );

  return useMemo(() => ({ picks, asOf: fetched.asOf, addSaved }), [picks, fetched.asOf, addSaved]);
}
