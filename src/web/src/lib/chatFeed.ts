import { ballNumber } from '../../../shared/ballNumber.js';
import type { ChatDeleted, ChatMessage } from '../../../shared/chat.js';
import type { BallMessage } from '../../../shared/types.js';

export interface Marker {
  key: string;
  kind: '4' | '6' | 'W';
  text: string;
  ts: string;
}

export type FeedItem = { type: 'message'; ts: string; message: ChatMessage } | { type: 'marker'; ts: string; marker: Marker };

/** Of the markers between two messages, only the latest few show, so fans' messages stay in view. */
const MAX_MARKERS_IN_A_ROW = 3;

const surname = (name: string) => name.split(' ').pop() ?? name;

/** "16.2 Kurup, FOUR" and "16.3 Kurup out for 23", from the round's balls. */
export function deriveMarkers(balls: BallMessage[]): Marker[] {
  const runs = new Map<string, number>();
  const markers: Marker[] = [];
  for (const ball of [...balls].sort((a, b) => a.seq - b.seq)) {
    const inInnings = (name: string) => `${ball.round}-${ball.innings}-${name}`;
    runs.set(inInnings(ball.batsman), (runs.get(inInnings(ball.batsman)) ?? 0) + ball.batterRuns);
    const base = { key: `ball-${ball.seq}`, ts: ball.ts };
    if (ball.isWicket) {
      const out = ball.dismissedPlayer ?? ball.batsman;
      markers.push({ ...base, kind: 'W', text: `${ballNumber(ball)} ${surname(out)} out for ${runs.get(inInnings(out)) ?? 0}` });
    } else if (ball.batterRuns === 4 || ball.batterRuns === 6) {
      markers.push({ ...base, kind: ball.batterRuns === 4 ? '4' : '6', text: `${ballNumber(ball)} ${surname(ball.batsman)}, ${ball.batterRuns === 4 ? 'FOUR' : 'SIX'}` });
    }
  }
  return markers;
}

/** Messages and markers in time order, from `from` (or the oldest message, if that's earlier) onwards. */
export function buildFeed(messages: ChatMessage[], balls: BallMessage[], from: string): FeedItem[] {
  const start = messages[0] && messages[0].ts < from ? messages[0].ts : from;
  const markers = deriveMarkers(balls).filter((m) => m.ts >= start);
  const feed = [
    ...markers.map((marker): FeedItem => ({ type: 'marker', ts: marker.ts, marker })),
    ...messages.map((message): FeedItem => ({ type: 'message', ts: message.ts, message })),
  ].sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
  return feed.filter((item, i) => item.type === 'message' || feed.slice(i + 1, i + 1 + MAX_MARKERS_IN_A_ROW).some((later) => later.type === 'message') || i >= feed.length - MAX_MARKERS_IN_A_ROW);
}

/** Adds what's new, by id, oldest first. */
export function mergeMessages(current: ChatMessage[], incoming: ChatMessage[], keep = 200): ChatMessage[] {
  const byId = new Map([...current, ...incoming].map((m) => [m.id, m]));
  if (byId.size === current.length) return current;
  return [...byId.values()].sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : a.id < b.id ? -1 : 1)).slice(-keep);
}

export type ChatEvent = ChatMessage | ChatDeleted;

/** One thing that came over the socket: a new message, or one or more taken away. */
export function applyChatEvent(current: ChatMessage[], event: ChatEvent): ChatMessage[] {
  if (event.type === 'chat') return mergeMessages(current, [event]);
  const next = current.filter((m) => ('id' in event ? m.id !== event.id : m.userId !== event.userId));
  return next.length === current.length ? current : next;
}
