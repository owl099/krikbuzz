import { useCallback, useEffect, useState } from 'react';
import type { ChatMessage } from '../../../shared/chat.js';
import { apiFetch } from './api.js';
import { mergeMessages } from './chatFeed.js';
import type { ConnectionStatus } from './useLiveMatch.js';

const POLL_MS = 5_000;

/**
 * The messages on screen. New ones come over the match's WebSocket through
 * `add`; `refresh` loads the latest 50, on opening and after every
 * reconnect, since the socket only replays balls.
 */
export function useChatMessages(matchId: string) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');

  const add = useCallback((...incoming: ChatMessage[]) => setMessages((current) => mergeMessages(current, incoming)), []);
  const refresh = useCallback(async () => {
    try {
      const data = await apiFetch<{ messages: ChatMessage[] }>(`/api/matches/${encodeURIComponent(matchId)}/chat`);
      add(...data.messages);
      setStatus('ready');
    } catch {
      setStatus((s) => (s === 'ready' ? s : 'error')); // keep showing what we have
    }
  }, [matchId, add]);

  return { messages, status, add, refresh };
}

/** Loads on opening and on every (re)connect; while the socket is down, keeps checking. */
export function useChatRefresh(connection: ConnectionStatus, refresh: () => Promise<void>) {
  useEffect(() => void refresh(), [refresh]);
  useEffect(() => {
    if (connection === 'open') void refresh();
    if (connection !== 'polling') return;
    void refresh();
    const timer = setInterval(refresh, POLL_MS);
    return () => clearInterval(timer);
  }, [connection, refresh]);
}
