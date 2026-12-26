import type { WebSocket } from 'ws';
import type { BallMessage, CommentaryMessage } from '../../shared/types.js';
import type { InningsSummary } from '../../shared/summary.js';
import type { ChatDeleted, ChatMessage } from '../../shared/chat.js';
import type { LeaderboardEntry } from '../matches/leaderboard.js';

interface Subscriber {
  socket: WebSocket;
  lastSentSeq: number;
  /** Serializes every send for this subscriber, so a DB fetch in flight for
   * one event can never let a later event overtake it and change order. */
  chain: Promise<void>;
}

export type FetchSince = (matchId: string, since: number) => Promise<BallMessage[]>;
export type FetchMaxSeq = (matchId: string) => Promise<number>;

/** Over this counts as slow, for one client's send and for a whole ball. */
export const SLOW_MS = 200;

/** A client with this much still unsent misses chat, so its balls aren't stuck behind it. */
const CHAT_BACKLOG_BYTES = 64 * 1024;

/** The page asks every 3s while its WebSocket is down. */
const POLLING_MS = 10_000;

export interface SendTimes {
  clients: number;
  slowClients: number;
  slowestMs: number;
}

export interface LeaderboardMessage {
  type: 'leaderboard';
  entries: LeaderboardEntry[];
}

/**
 * Fans out balls (and leaderboard updates) to every connected fan for a
 * match, in-memory, single instance. Multi-instance fan-out (Redis
 * pub/sub) is deferred to the scale-out step.
 *
 * Every subscriber tracks the last seq actually sent to it. Before
 * delivering a ball, if the subscriber is more than one seq behind, the
 * missing range is pulled from the DB first — covers a ball saved (and
 * broadcast) by another process this hub instance never heard about, or
 * one saved while this subscriber's own queue was still busy — so delivery
 * is never gapped, never duplicated, never reordered. A client that
 * connects with no `since` starts live-only from the match's current seq,
 * so it never sees history it didn't ask for.
 */
export class WsHub {
  private subscribersByMatch = new Map<string, Set<Subscriber>>();
  private lastPoll = new Map<string, number>();

  constructor(
    private fetchSince: FetchSince,
    private fetchMaxSeq: FetchMaxSeq = async () => 0,
  ) {}

  async handleConnection(socket: WebSocket, matchId: string, since: number | undefined) {
    const subscriber: Subscriber = { socket, lastSentSeq: -1, chain: Promise.resolve() };

    // Subscribe before any async work so a broadcast firing while we're
    // still figuring out the starting point queues behind it instead of
    // racing it.
    this.subscribe(matchId, subscriber);
    socket.on('close', () => this.unsubscribe(matchId, subscriber));

    await this.enqueue(subscriber, async () => {
      try {
        if (since !== undefined) {
          const maxSeq = await this.fetchMaxSeq(matchId);
          // A since newer than anything that exists is just clamped to
          // "live from now" rather than treated as an error — a client
          // can legitimately race ahead of a match that briefly has no
          // new balls (or whose row got recreated at a lower seq, though
          // seq never actually goes backwards in practice).
          const effectiveSince = Math.min(since, maxSeq);
          const rows = await this.fetchSince(matchId, effectiveSince);
          subscriber.lastSentSeq = effectiveSince;
          for (const row of rows) this.deliverOne(subscriber, row);
        } else {
          subscriber.lastSentSeq = await this.fetchMaxSeq(matchId);
        }
      } catch (err) {
        // The first replay failed (e.g. the DB was unreachable) -- close
        // rather than leave the socket open in an indeterminate state; the
        // client's own reconnect logic picks it up from there.
        if (socket.readyState === socket.OPEN) {
          socket.close(1011, 'replay failed');
        }
        throw err;
      }
    });
  }

  /** Closes every currently connected subscriber, across all matches. Used
   * on graceful shutdown so clients get a clean close (and reconnect to
   * whatever instance takes over) instead of a dropped connection. */
  closeAll(code = 1001, reason = 'server shutting down'): void {
    for (const subs of this.subscribersByMatch.values()) {
      for (const sub of subs) {
        if (sub.socket.readyState === sub.socket.OPEN) {
          sub.socket.close(code, reason);
        }
      }
    }
  }

  /**
   * Sends one saved ball to everyone. The returned promise is only for
   * timing -- it settles once every client's send has been written out, and
   * nothing that bowls should wait for it. Times count from `savedAt`
   * (performance.now() right after the commit).
   */
  async broadcast(matchId: string, message: BallMessage, savedAt = performance.now()): Promise<SendTimes> {
    const subs = this.subscribersByMatch.get(matchId) ?? new Set<Subscriber>();
    const times = await Promise.all(
      [...subs].map(async (sub) => {
        await this.sendBall(matchId, sub, message);
        return performance.now() - savedAt;
      }),
    );
    return {
      clients: times.length,
      slowClients: times.filter((ms) => ms > SLOW_MS).length,
      slowestMs: Math.max(0, ...times),
    };
  }

  /** Resolves once the ball has been written out to this client (or there was nothing to send). Never rejects. */
  private async sendBall(matchId: string, sub: Subscriber, message: BallMessage): Promise<void> {
    // The write is awaited outside the subscriber's queue, so a client that
    // reads slowly doesn't hold back its own next message.
    let written: Promise<void> | undefined;
    try {
      await this.enqueue(sub, async () => {
        if (message.seq <= sub.lastSentSeq) return; // already sent, or stale

        if (sub.lastSentSeq < message.seq - 1) {
          // Gap: back-fill from the DB. This also covers `message` itself,
          // since it's already saved by the time it's broadcast.
          const rows = await this.fetchSince(matchId, sub.lastSentSeq);
          for (const row of rows) written = this.deliverOne(sub, row);
          return;
        }

        written = this.deliverOne(sub, message);
      });
    } catch {
      return; // the back-fill failed; the next ball's gap check retries it
    }
    await written;
  }

  broadcastLeaderboard(matchId: string, entries: LeaderboardEntry[]) {
    const subs = this.subscribersByMatch.get(matchId);
    if (!subs) return;
    const message: LeaderboardMessage = { type: 'leaderboard', entries };
    for (const sub of subs) {
      this.enqueue(sub, async () => {
        if (sub.socket.readyState === sub.socket.OPEN) {
          sub.socket.send(JSON.stringify(message));
        }
      });
    }
  }

  /**
   * Chat goes straight to the sockets, outside the queues that keep balls in
   * order, so it can never hold a ball back.
   */
  broadcastChat(matchId: string, message: ChatMessage): void {
    this.sendAside(matchId, message);
  }

  /** Like chat: outside the ball queues. A client that misses it still has the ball's own line. */
  broadcastCommentary(matchId: string, message: CommentaryMessage): void {
    this.sendAside(matchId, message);
  }

  private sendAside(matchId: string, message: ChatMessage | CommentaryMessage): void {
    const data = JSON.stringify(message);
    for (const { socket } of this.subscribersByMatch.get(matchId) ?? []) {
      if (socket.readyState === socket.OPEN && !(socket.bufferedAmount > CHAT_BACKLOG_BYTES)) socket.send(data);
    }
  }

  /** Even a client far behind gets this one: it's tiny, and the message must go. */
  broadcastChatDeleted(matchId: string, message: ChatDeleted): void {
    this.sendToAll(matchId, message);
  }

  /** Outside the ball queues, and to everyone: it's small, and there is only one per innings. */
  broadcastSummary(matchId: string, message: InningsSummary): void {
    this.sendToAll(matchId, message);
  }

  private sendToAll(matchId: string, message: ChatDeleted | InningsSummary): void {
    const data = JSON.stringify(message);
    for (const { socket } of this.subscribersByMatch.get(matchId) ?? []) {
      if (socket.readyState === socket.OPEN) socket.send(data);
    }
  }

  subscriberCount(matchId: string): number {
    return this.subscribersByMatch.get(matchId)?.size ?? 0;
  }

  /** Someone asked for the balls over plain HTTP, as pages do when WebSockets are blocked. */
  notePoll(matchId: string): void {
    this.lastPoll.set(matchId, Date.now());
  }

  /** Anyone there, with a WebSocket or without. */
  isWatched(matchId: string): boolean {
    return this.subscriberCount(matchId) > 0 || Date.now() - (this.lastPoll.get(matchId) ?? -Infinity) < POLLING_MS;
  }

  /** Hands the ball to the socket right away; the promise resolves once it's written out (or the socket has died). */
  private deliverOne(sub: Subscriber, message: BallMessage): Promise<void> {
    if (message.seq <= sub.lastSentSeq) return Promise.resolve(); // ignore anything already sent
    sub.lastSentSeq = message.seq;
    if (sub.socket.readyState !== sub.socket.OPEN) return Promise.resolve();
    return new Promise((resolve) => sub.socket.send(JSON.stringify(message), () => resolve()));
  }

  /** Runs `task` after every previously enqueued task for this subscriber,
   * in order, even if an earlier one failed — so one bad fetch can't wedge
   * a subscriber's delivery forever. */
  private enqueue(sub: Subscriber, task: () => Promise<void>): Promise<void> {
    const result = sub.chain.then(task);
    sub.chain = result.catch(() => {});
    return result;
  }

  private subscribe(matchId: string, sub: Subscriber) {
    let set = this.subscribersByMatch.get(matchId);
    if (!set) {
      set = new Set();
      this.subscribersByMatch.set(matchId, set);
    }
    set.add(sub);
  }

  private unsubscribe(matchId: string, sub: Subscriber) {
    this.subscribersByMatch.get(matchId)?.delete(sub);
  }
}
