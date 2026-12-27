import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from './auth-context.js';
import { apiFetch } from './api.js';
import type { ConnectionStatus, LeaderboardEntry, LiveMatchView } from './useLiveMatch.js';
import type { MyPicks } from './useMyPicks.js';

/** Spreads out the "where am I?" lookups, so everyone outside the top 50 doesn't ask at the instant a broadcast lands. */
const ME_JITTER_MS = 3_000;
const VISIBLE_LIMIT = 50;

export interface LeaderboardView {
  /** null until the first load or broadcast. */
  entries: LeaderboardEntry[] | null;
  /** This fan's own row, whether or not it's in `entries`. */
  me: LeaderboardEntry | null;
  failed: boolean;
  retry: () => void;
}

/**
 * The list is whatever the WS last broadcast; REST only paints it before the
 * first broadcast, and stands in while the WS is down. A fan outside the top
 * 50 also looks up their own row after a broadcast, after a random delay.
 */
export function useLeaderboard(
  matchId: string,
  opts: {
    broadcast: LeaderboardEntry[] | null;
    connection: ConnectionStatus;
    round: number | null;
    openOverKey: string | null;
    hasPickThisRound: boolean;
  },
): LeaderboardView {
  const { broadcast, connection, round, openOverKey, hasPickThisRound } = opts;
  const { auth } = useAuth();
  const token = auth?.token ?? null;
  const userId = auth?.user.id ?? null;

  const [entries, setEntries] = useState<LeaderboardEntry[] | null>(null);
  const [ownRow, setOwnRow] = useState<LeaderboardEntry | null>(null);
  const [failed, setFailed] = useState(false);
  const meTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Always the latest render's values, for requests that finish later.
  const latest = useRef({ broadcast, round, token });
  latest.current = { broadcast, round, token };

  const load = useCallback(
    async (want: 'list' | 'me') => {
      const asked = latest.current;
      setFailed(false);
      try {
        const data = await apiFetch<{ entries: LeaderboardEntry[]; me: LeaderboardEntry | null }>(
          `/api/matches/${encodeURIComponent(matchId)}/leaderboard`,
          { token: asked.token },
        );
        const now = latest.current;
        if (now.token !== asked.token || now.round !== asked.round) return;
        setOwnRow(data.me);
        // A broadcast that landed while this was in flight is newer.
        if (want === 'list' && now.broadcast === asked.broadcast) setEntries(data.entries.slice(0, VISIBLE_LIMIT));
      } catch {
        if (latest.current.token === asked.token) setFailed(true);
      }
    },
    [matchId],
  );

  const ready = round !== null;
  useEffect(() => {
    if (ready) void load('list');
  }, [ready, token, load]);

  useEffect(() => {
    if (!broadcast) return;
    setEntries(broadcast);
    setFailed(false);
  }, [broadcast]);

  // Points start again every round.
  useEffect(() => setOwnRow(null), [round, token]);

  // No broadcasts reach us while the WS is down, so ask once per over instead.
  const wsDown = connection === 'polling';
  useEffect(() => {
    if (wsDown && openOverKey) void load('list');
  }, [wsDown, openOverKey, load]);

  const listed = entries?.find((e) => e.userId === userId) ?? null;
  const needsOwnRow = broadcast !== null && userId !== null && hasPickThisRound && !broadcast.some((e) => e.userId === userId);
  useEffect(() => {
    if (!needsOwnRow || meTimerRef.current) return;
    meTimerRef.current = setTimeout(() => {
      meTimerRef.current = null;
      void load('me');
    }, Math.random() * ME_JITTER_MS);
  }, [needsOwnRow, broadcast, load]);
  useEffect(
    () => () => {
      if (meTimerRef.current) clearTimeout(meTimerRef.current);
      meTimerRef.current = null;
    },
    [],
  );

  const retry = useCallback(() => void load(latest.current.broadcast ? 'me' : 'list'), [load]);

  return { entries, me: listed ?? ownRow, failed, retry };
}

/** The leaderboard for a page that already follows the match. */
export function useMatchLeaderboard(matchId: string, live: LiveMatchView, myPicks: MyPicks): LeaderboardView {
  const { openOver } = live;
  return useLeaderboard(matchId, {
    broadcast: live.leaderboardEntries,
    connection: live.connection,
    round: live.round,
    openOverKey: openOver && `${openOver.round}-${openOver.innings}-${openOver.over}`,
    hasPickThisRound: myPicks.picks.some((p) => p.round === live.round),
  });
}
