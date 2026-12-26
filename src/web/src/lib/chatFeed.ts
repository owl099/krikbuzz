import { ballNumber } from '../../../shared/ballNumber.js';
import type { ChatMessage } from '../../../shared/chat.js';
import type { BallMessage } from '../../../shared/types.js';

export interface Marker {
  key: string;
  kind: '4' | '6' | 'W';
  text: string;
  ts: string;
}

export type FeedItem = { type: 'message'; ts: string; message: ChatMessage } | { type: 'marker'; ts: string; marker: Marker };

/** Enough to give the chat its context without burying a quiet one. */
const MAX_MARKERS = 12;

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
  const markers = deriveMarkers(balls).filter((m) => m.ts >= start).slice(-MAX_MARKERS);
  return [
    ...markers.map((marker): FeedItem => ({ type: 'marker', ts: marker.ts, marker })),
    ...messages.map((message): FeedItem => ({ type: 'message', ts: message.ts, message })),
  ].sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
}

/** Adds what's new, by id, oldest first. */
export function mergeMessages(current: ChatMessage[], incoming: ChatMessage[], keep = 200): ChatMessage[] {
  const byId = new Map([...current, ...incoming].map((m) => [m.id, m]));
  if (byId.size === current.length) return current;
  return [...byId.values()].sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : a.id < b.id ? -1 : 1)).slice(-keep);
}
