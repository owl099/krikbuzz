import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChatMessage } from '../../../shared/chat.js';
import { apiFetch } from './api.js';
import { applyChatEvent, type ChatEvent } from './chatFeed.js';
import type { ConnectionStatus } from './useLiveMatch.js';

const POLL_MS = 5_000;

/**
 * The messages on screen. What comes over the match's WebSocket goes through
 * `apply`. `refresh` loads the latest 50, on opening and after every
 * reconnect, since the socket only replays balls. It replaces what was
 * there, so a message deleted while we were away goes too.
 */
export function useChatMessages(matchId: string) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  // What arrives while a refresh is on its way, to redo on top of its older answer.
  const sinceRefresh = useRef<Set<ChatEvent[]>>(new Set());

  const apply = useCallback((event: ChatEvent) => {
    for (const log of sinceRefresh.current) log.push(event);
    setMessages((current) => applyChatEvent(current, event));
  }, []);
  const refresh = useCallback(async () => {
    const log: ChatEvent[] = [];
    sinceRefresh.current.add(log);
    try {
      const data = await apiFetch<{ messages: ChatMessage[] }>(`/api/matches/${encodeURIComponent(matchId)}/chat`);
      setMessages(log.reduce(applyChatEvent, data.messages));
      setStatus('ready');
    } catch {
      setStatus((s) => (s === 'ready' ? s : 'error')); // keep showing what we have
    } finally {
      sinceRefresh.current.delete(log);
    }
  }, [matchId]);

  return { messages, status, apply, refresh };
}

export type ChatMessages = ReturnType<typeof useChatMessages>;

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
