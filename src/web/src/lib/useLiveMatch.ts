import { useEffect, useMemo, useRef, useState } from 'react';
import { rebuildRoundState, type RebuildBallLike } from '../../../shared/rebuild.js';
import { DEMO_MATCH_CONFIG } from '../../../shared/roster.js';
import { computeChaseStatus, computeScorecard } from '../../../shared/scorecard.js';
import { computeOpenOver, type OpenOver } from '../../../shared/predictions.js';
import { deriveBatters, deriveBowlerFigures } from '../../../shared/liveDisplay.js';
import type { BallMessage, CommentaryMessage } from '../../../shared/types.js';
import type { InningsSummary } from '../../../shared/summary.js';
import type { ChatDeleted, ChatMessage } from '../../../shared/chat.js';
import { apiFetch } from './api.js';

const INACTIVITY_TIMEOUT_MS = 10_000;
const RECONNECT_BASE_MS = 1_000;
const RECONNECT_MAX_MS = 15_000;
const FALLBACK_AFTER_MS = 5_000;
const POLL_INTERVAL_MS = 3_000;

const CONFIG = {
  oversLimit: DEMO_MATCH_CONFIG.oversLimit,
  teamA: DEMO_MATCH_CONFIG.teamA,
  teamB: DEMO_MATCH_CONFIG.teamB,
};

/** One row of the leaderboard as the server sends it (WS broadcast and GET /leaderboard alike). */
export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  points: number;
}

export type ConnectionStatus = 'connecting' | 'open' | 'reconnecting' | 'polling';

interface MatchesResponseEntry {
  id: string;
  teamA: string;
  teamB: string;
  oversLimit: number;
  round: number;
  innings: number;
  roundStartSeq: number | null;
  lastSeq: number;
}

interface LiveMatchState {
  status: 'loading' | 'ready' | 'error';
  errorMessage: string | null;
  connection: ConnectionStatus;
  roundBalls: BallMessage[];
  trackedRound: number | null;
  teamAName: string | null;
  teamBName: string | null;
  leaderboardEntries: LeaderboardEntry[] | null;
  sentSummary: InningsSummary | null;
}

export interface LiveMatchView {
  status: 'loading' | 'ready' | 'error';
  errorMessage: string | null;
  connection: ConnectionStatus;
  hasAnyBallThisRound: boolean;
  round: number | null;
  innings: number | null;
  target: number | null;
  oversLimit: number;
  battingTeamName: string | null;
  bowlingTeamName: string | null;
  scorecard: ReturnType<typeof computeScorecard> | null;
  chaseStatus: ReturnType<typeof computeChaseStatus>;
  firstInningsScorecard: ReturnType<typeof computeScorecard> | null;
  /** The two at the crease, in batting order, so they don't swap places on every single. */
  batters: ReturnType<typeof deriveBatters>;
  /** Which of them faces the next ball. */
  facing: string | null;
  bowlerFigures: ReturnType<typeof deriveBowlerFigures> | null;
  thisOver: { over0: number; overDisplay: number; balls: BallMessage[]; runs: number } | null;
  openOver: OpenOver | null;
  currentInningsBalls: BallMessage[];
  /** Every ball of the round being tracked, both innings. For the moment between a round's last ball and the next round's first, this is still the finished round (while `round` is already the next one). */
  allRoundBalls: BallMessage[];
  /** The latest top-50 broadcast over the WS; null until one arrives. A new array for every broadcast. */
  leaderboardEntries: LeaderboardEntry[] | null;
  /** The latest innings summary sent over the WS; see useInningsSummary. */
  sentSummary: InningsSummary | null;
}

function wsUrl(matchId: string, since: number): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`;
}

/** `onChat` gets each chat message, or deletion, as it arrives; only the chat screen passes it. */
export function useLiveMatch(matchId: string, onChat?: (event: ChatMessage | ChatDeleted) => void): LiveMatchView {
  const onChatRef = useRef(onChat);
  useEffect(() => {
    onChatRef.current = onChat;
  });
  const [state, setState] = useState<LiveMatchState>({
    status: 'loading',
    errorMessage: null,
    connection: 'connecting',
    roundBalls: [],
    trackedRound: null,
    teamAName: null,
    teamBName: null,
    leaderboardEntries: null,
    sentSummary: null,
  });

  const lastSeqRef = useRef<number>(0);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectAttemptRef = useRef(0);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inactivityTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pollIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const lastActivityRef = useRef<number>(Date.now());

  useEffect(() => {
    // Belongs to this run of the effect alone, so a page React has already dropped can never open a socket.
    let stopped = false;

    // Applies one ball regardless of where it came from (WS push or the
    // polling fallback below) -- same dedupe/round-reset either way, so
    // switching between the two mid-match never repeats or drops a ball.
    function applyBall(ball: BallMessage) {
      lastSeqRef.current = Math.max(lastSeqRef.current, ball.seq);
      setState((s) => {
        if (s.trackedRound !== null && ball.round === s.trackedRound && s.roundBalls.some((b) => b.seq === ball.seq)) {
          return s; // dedupe
        }
        if (s.trackedRound !== null && ball.round !== s.trackedRound) {
          // A new round started: clean reset, this ball is the first of it.
          return { ...s, trackedRound: ball.round, roundBalls: [ball] };
        }
        const next = [...s.roundBalls, ball].sort((a, b) => a.seq - b.seq);
        return { ...s, trackedRound: ball.round, roundBalls: next };
      });
    }

    function stopPolling() {
      if (pollIntervalRef.current) {
        clearInterval(pollIntervalRef.current);
        pollIntervalRef.current = null;
      }
    }

    async function pollOnce() {
      try {
        const data = await apiFetch<{ balls: BallMessage[] }>(
          `/api/matches/${encodeURIComponent(matchId)}/balls?since=${lastSeqRef.current}`,
        );
        for (const ball of data.balls) applyBall(ball);
      } catch {
        // Try again next tick -- the WS reconnect loop is also still running.
      }
    }

    function startPolling() {
      if (stopped || pollIntervalRef.current) return;
      setState((s) => ({ ...s, connection: 'polling' }));
      void pollOnce();
      pollIntervalRef.current = setInterval(pollOnce, POLL_INTERVAL_MS);
    }

    function armFallbackTimer() {
      if (fallbackTimerRef.current) return; // already counting down
      fallbackTimerRef.current = setTimeout(() => {
        fallbackTimerRef.current = null;
        startPolling();
      }, FALLBACK_AFTER_MS);
    }

    function clearFallbackTimer() {
      if (fallbackTimerRef.current) {
        clearTimeout(fallbackTimerRef.current);
        fallbackTimerRef.current = null;
      }
    }

    function armInactivityWatchdog() {
      if (inactivityTimerRef.current) clearTimeout(inactivityTimerRef.current);
      inactivityTimerRef.current = setTimeout(() => {
        // Balls come every ~2.5s; nothing for 10s means this connection is
        // probably dead even though it never fired a close/error event.
        forceReconnect();
      }, INACTIVITY_TIMEOUT_MS);
    }

    function forceReconnect() {
      if (stopped) return;
      wsRef.current?.close();
      // onclose below schedules the actual reconnect.
    }

    function scheduleReconnect() {
      if (stopped) return;
      armFallbackTimer();
      setState((s) => (s.connection === 'polling' ? s : { ...s, connection: 'reconnecting' }));
      const attempt = reconnectAttemptRef.current++;
      const delay = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** attempt) * (0.5 + Math.random());
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = setTimeout(connect, delay);
    }

    function connect() {
      if (stopped) return;
      setState((s) => (s.connection === 'polling' ? s : { ...s, connection: 'connecting' }));
      const ws = new WebSocket(wsUrl(matchId, lastSeqRef.current));
      wsRef.current = ws;

      ws.onopen = () => {
        if (stopped) return;
        reconnectAttemptRef.current = 0;
        clearFallbackTimer();
        stopPolling();
        lastActivityRef.current = Date.now();
        armInactivityWatchdog();
        setState((s) => ({ ...s, connection: 'open' }));
      };

      ws.onmessage = (event) => {
        if (stopped) return;

        let msg: { type?: string; entries?: LeaderboardEntry[] };
        try {
          msg = JSON.parse(event.data as string);
        } catch {
          return;
        }
        if (msg.type === 'leaderboard' && Array.isArray(msg.entries)) {
          const entries = msg.entries;
          setState((s) => ({ ...s, leaderboardEntries: entries }));
          return;
        }
        if (msg.type === 'chat' || msg.type === 'chat_deleted') {
          onChatRef.current?.(msg as unknown as ChatMessage | ChatDeleted);
          return;
        }
        if (msg.type === 'innings_summary') {
          const sentSummary = msg as unknown as InningsSummary;
          setState((s) => ({ ...s, sentSummary }));
          return;
        }
        if (msg.type === 'commentary') {
          const { seq, text } = msg as unknown as CommentaryMessage;
          setState((s) => ({ ...s, roundBalls: s.roundBalls.map((b) => (b.seq === seq ? { ...b, commentary: text } : b)) }));
          return;
        }
        if (msg.type !== 'ball') return;
        // Balls only: chat still flowing must not hide that the balls stopped.
        lastActivityRef.current = Date.now();
        armInactivityWatchdog();
        applyBall(msg as unknown as BallMessage);
      };

      ws.onclose = () => {
        if (stopped) return;
        if (wsRef.current === ws) wsRef.current = null;
        if (inactivityTimerRef.current) clearTimeout(inactivityTimerRef.current);
        scheduleReconnect();
      };

      ws.onerror = () => {
        ws.close();
      };
    }

    async function bootstrap() {
      try {
        const data = await apiFetch<{ matches: MatchesResponseEntry[] }>('/api/matches');
        const match = data.matches.find((m) => m.id === matchId);
        if (!match) {
          setState((s) => ({ ...s, status: 'error', errorMessage: 'Match not found' }));
          return;
        }

        lastSeqRef.current = match.lastSeq;

        let roundBalls: BallMessage[] = [];
        if (match.roundStartSeq !== null) {
          const ballsData = await apiFetch<{ balls: BallMessage[] }>(
            `/api/matches/${encodeURIComponent(matchId)}/balls?since=${match.roundStartSeq - 1}`,
          );
          roundBalls = ballsData.balls;
        }

        if (stopped) return;

        setState((s) => ({
          ...s,
          status: 'ready',
          trackedRound: match.round,
          roundBalls,
          teamAName: match.teamA,
          teamBName: match.teamB,
        }));

        lastActivityRef.current = Date.now();
        connect();
        armInactivityWatchdog();
      } catch (err) {
        if (stopped) return;
        setState((s) => ({ ...s, status: 'error', errorMessage: err instanceof Error ? err.message : 'Failed to load match' }));
      }
    }

    function onVisibilityChange() {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastActivityRef.current > INACTIVITY_TIMEOUT_MS) forceReconnect();
    }
    document.addEventListener('visibilitychange', onVisibilityChange);

    void bootstrap();

    return () => {
      stopped = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      if (inactivityTimerRef.current) clearTimeout(inactivityTimerRef.current);
      if (fallbackTimerRef.current) clearTimeout(fallbackTimerRef.current);
      if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
      wsRef.current?.close();
      wsRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matchId]);

  return useMemo<LiveMatchView>(() => {
    if (state.status !== 'ready' || state.trackedRound === null) {
      return {
        status: state.status,
        errorMessage: state.errorMessage,
        connection: state.connection,
        hasAnyBallThisRound: false,
        round: null,
        innings: null,
        target: null,
        oversLimit: CONFIG.oversLimit,
        battingTeamName: null,
        bowlingTeamName: null,
        scorecard: null,
        chaseStatus: null,
        firstInningsScorecard: null,
        batters: [],
        facing: null,
        bowlerFigures: null,
        thisOver: null,
        openOver: null,
        currentInningsBalls: [],
        allRoundBalls: [],
        leaderboardEntries: state.leaderboardEntries,
      sentSummary: state.sentSummary,
      };
    }

    const simState = rebuildRoundState(CONFIG, state.trackedRound, state.roundBalls as RebuildBallLike[]);
    // Once a round's last ball is in, the replay has already moved on to the
    // next round's innings 1, while the buffer still holds the finished
    // round -- match on round too, or its innings 1 would show as the score.
    const currentInningsBalls = state.roundBalls
      .filter((b) => b.round === simState.round && b.innings === simState.innings)
      .sort((a, b) => a.seq - b.seq);

    const scorecard = computeScorecard(currentInningsBalls);
    const chaseStatus = computeChaseStatus({
      innings: simState.innings,
      oversLimit: simState.oversLimit,
      target: simState.target,
      scorecard,
    });
    const firstInningsScorecard =
      simState.innings === 2 ? computeScorecard(state.roundBalls.filter((b) => b.innings === 1)) : null;

    const openOver = computeOpenOver(
      { round: simState.round, innings: simState.innings, oversLimit: simState.oversLimit },
      currentInningsBalls,
    );

    const strikerName = simState.battingTeam.battingOrder[simState.current.strikerIndex] ?? null;
    const nonStrikerName = simState.battingTeam.battingOrder[simState.current.nonStrikerIndex] ?? null;
    const batters = deriveBatters(
      currentInningsBalls,
      simState.battingTeam.battingOrder.filter((n) => n === strikerName || n === nonStrikerName),
    );

    const bowlerFigures = simState.current.currentBowler
      ? deriveBowlerFigures(currentInningsBalls, simState.current.currentBowler)
      : null;

    const lastBall = currentInningsBalls[currentInningsBalls.length - 1];
    const thisOver = lastBall
      ? {
          over0: lastBall.over,
          overDisplay: lastBall.over + 1,
          balls: currentInningsBalls.filter((b) => b.over === lastBall.over),
          runs: currentInningsBalls
            .filter((b) => b.over === lastBall.over)
            .reduce((sum, b) => sum + b.batterRuns + b.extraRuns, 0),
        }
      : null;

    return {
      status: state.status,
      errorMessage: state.errorMessage,
      connection: state.connection,
      hasAnyBallThisRound: state.roundBalls.some((b) => b.round === simState.round),
      round: simState.round,
      innings: simState.innings,
      target: simState.target,
      oversLimit: simState.oversLimit,
      battingTeamName: simState.battingTeam.name,
      bowlingTeamName: simState.bowlingTeam.name,
      scorecard,
      chaseStatus,
      firstInningsScorecard,
      batters,
      facing: strikerName,
      bowlerFigures,
      thisOver,
      openOver,
      currentInningsBalls,
      allRoundBalls: state.roundBalls,
      leaderboardEntries: state.leaderboardEntries,
      sentSummary: state.sentSummary,
    };
  }, [state]);
}
