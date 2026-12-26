import { useCallback, useEffect, useState } from 'react';
import type { InningsSummary } from '../../../shared/summary.js';
import { apiFetch } from './api.js';
import type { ConnectionStatus } from './useLiveMatch.js';

const POLL_MS = 5_000;

/**
 * The last finished innings' summary. It's sent once over the WebSocket, so
 * it's also loaded on opening and after every reconnect, and checked for every
 * few seconds while the socket is down. Whichever is newer is shown.
 */
export function useInningsSummary(matchId: string, live: { connection: ConnectionStatus; sentSummary: InningsSummary | null }) {
  const [loaded, setLoaded] = useState<InningsSummary | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const { connection, sentSummary } = live;

  const refresh = useCallback(async () => {
    try {
      const { summary } = await apiFetch<{ summary: InningsSummary | null }>(`/api/matches/${encodeURIComponent(matchId)}/summary`);
      setLoaded((current) => (current && summary && current.seq > summary.seq ? current : summary));
      setStatus('ready');
    } catch {
      setStatus((s) => (s === 'ready' ? s : 'error')); // keep showing what we have
    }
  }, [matchId]);

  useEffect(() => void refresh(), [refresh]);
  useEffect(() => {
    if (connection === 'open') void refresh();
    if (connection !== 'polling') return;
    void refresh();
    const timer = setInterval(refresh, POLL_MS);
    return () => clearInterval(timer);
  }, [connection, refresh]);

  const summary = sentSummary && (!loaded || sentSummary.seq > loaded.seq) ? sentSummary : loaded;
  return { summary, status: summary ? ('ready' as const) : status };
}
