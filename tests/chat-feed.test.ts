import { describe, expect, it } from 'vitest';
import { applyChatEvent, buildFeed, deriveMarkers, mergeMessages } from '../src/web/src/lib/chatFeed.js';
import type { ChatMessage } from '../src/shared/chat.js';
import { ballMessage } from './fixtures/ball-message.js';

const at = (s: number) => new Date(1_700_000_000_000 + s * 1000).toISOString();
const msg = (id: string, s: number): ChatMessage => ({ type: 'chat', id, userId: 'u', name: 'N', text: id, ts: at(s) });

describe('chat feed', () => {
  const balls = [
    ballMessage(1, { ts: at(1), over: 16, ballInOver: 1, batsman: 'D. Kurup', batterRuns: 1, innings: 1 }), // another innings: not in his 10
    ballMessage(2, { ts: at(2), over: 16, ballInOver: 1, batsman: 'D. Kurup', batterRuns: 6, innings: 2 }),
    ballMessage(3, { ts: at(3), over: 16, ballInOver: 2, batsman: 'D. Kurup', batterRuns: 4, innings: 2 }),
    ballMessage(4, { ts: at(4), over: 16, ballInOver: 2, batsman: 'V. Menon', batterRuns: 0, extraRuns: 1, isLegal: false, extraType: 'wide', innings: 2 }),
    ballMessage(5, { ts: at(5), over: 16, ballInOver: 3, batsman: 'V. Menon', batterRuns: 0, isWicket: true, dismissedPlayer: 'D. Kurup', innings: 2 }),
  ];

  it('writes markers as the design does', () => {
    expect(deriveMarkers(balls).map((m) => [m.kind, m.text])).toEqual([
      ['6', '16.1 Kurup, SIX'],
      ['4', '16.2 Kurup, FOUR'],
      ['W', '16.3 Kurup out for 10'],
    ]);
  });

  it('puts markers between messages by time, from the oldest message on', () => {
    const feed = buildFeed([msg('a', 2.5), msg('b', 4)], balls, at(100));
    expect(feed.map((i) => (i.type === 'marker' ? i.marker.kind : i.message.id))).toEqual(['a', '4', 'b', 'W']);
  });

  it('shows only the latest 3 of several markers in a row, and every message', () => {
    const fours = Array.from({ length: 12 }, (_, i) => ballMessage(i + 1, { ts: at(i + 1), ballInOver: i + 1, batsman: 'V. Menon', batterRuns: 4 }));
    const shown = (messages: ChatMessage[]) =>
      buildFeed(messages, fours, at(0)).map((i) => (i.type === 'marker' ? i.marker.key.slice(5) : i.message.id));
    expect(shown([msg('a', 5.5), msg('b', 7.5)])).toEqual(['3', '4', '5', 'a', '6', '7', 'b', '10', '11', '12']);
    expect(shown([])).toEqual(['10', '11', '12']);
    expect(shown([msg('z', 20)])).toEqual(['10', '11', '12', 'z']);
  });

  it('takes away a deleted message, or all of one fan', () => {
    const other = { ...msg('c', 3), userId: 'v' };
    const all = [msg('a', 1), msg('b', 2), other];
    expect(applyChatEvent(all, { type: 'chat_deleted', id: 'a' }).map((m) => m.id)).toEqual(['b', 'c']);
    expect(applyChatEvent(all, { type: 'chat_deleted', userId: 'u' })).toEqual([other]);
  });

  it('merges by id, in time order, without doubling a message that came twice', () => {
    const merged = mergeMessages([msg('b', 2)], [msg('a', 1), msg('b', 2), msg('c', 3)]);
    expect(merged.map((m) => m.id)).toEqual(['a', 'b', 'c']);
    expect(mergeMessages(merged, [msg('c', 3)])).toBe(merged);
  });
});
