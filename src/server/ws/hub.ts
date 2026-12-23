import type { WebSocket } from 'ws';
import { and, asc, eq, gt } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { balls } from '../db/schema.js';
import { toBallMessage, type BallMessage, type BallRow } from '../matches/types.js';

interface Subscriber {
  socket: WebSocket;
  replaying: boolean;
  queue: BallMessage[];
  lastSentSeq: number;
}

/**
 * Fans out balls to every connected fan for a match, in-memory, single
 * instance. A reconnecting client passes `since`: the hub registers it first
 * (so any ball broadcast while we're still querying history gets queued
 * instead of dropped), replays the missed balls from Postgres in order, then
 * flushes the queue with anything already-sent filtered out, then goes live.
 * Multi-instance fan-out (Redis pub/sub) is deferred to the scale-out step.
 */
export class WsHub {
  private subscribersByMatch = new Map<string, Set<Subscriber>>();

  constructor(private db: Db) {}

  async handleConnection(socket: WebSocket, matchId: string, since: number | undefined) {
    const subscriber: Subscriber = {
      socket,
      replaying: since !== undefined,
      queue: [],
      lastSentSeq: since ?? -1,
    };

    this.subscribe(matchId, subscriber);
    socket.on('close', () => this.unsubscribe(matchId, subscriber));

    if (since === undefined) {
      return; // live balls only, per contract
    }

    try {
      const rows = await this.db
        .select()
        .from(balls)
        .where(and(eq(balls.matchId, matchId), gt(balls.seq, since)))
        .orderBy(asc(balls.seq));

      for (const row of rows) {
        this.sendDirect(subscriber, toBallMessage(row as unknown as BallRow));
      }
    } finally {
      const queued = subscriber.queue.filter((msg) => msg.seq > subscriber.lastSentSeq);
      subscriber.queue = [];
      for (const msg of queued) {
        this.sendDirect(subscriber, msg);
      }
      subscriber.replaying = false;
    }
  }

  broadcast(matchId: string, message: BallMessage) {
    const subs = this.subscribersByMatch.get(matchId);
    if (!subs) return;
    for (const sub of subs) {
      if (sub.replaying) {
        sub.queue.push(message);
      } else {
        this.sendDirect(sub, message);
      }
    }
  }

  subscriberCount(matchId: string): number {
    return this.subscribersByMatch.get(matchId)?.size ?? 0;
  }

  private sendDirect(sub: Subscriber, message: BallMessage) {
    if (message.seq <= sub.lastSentSeq) return;
    sub.lastSentSeq = message.seq;
    if (sub.socket.readyState === sub.socket.OPEN) {
      sub.socket.send(JSON.stringify(message));
    }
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
