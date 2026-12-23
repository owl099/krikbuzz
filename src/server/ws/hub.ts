import type { WebSocket } from 'ws';
import type { BallMessage } from '../matches/types.js';

interface Subscriber {
  socket: WebSocket;
  replaying: boolean;
  queue: BallMessage[];
  lastSentSeq: number;
}

export type FetchReplay = (matchId: string, since: number) => Promise<BallMessage[]>;

/**
 * Fans out balls to every connected fan for a match, in-memory, single
 * instance. A reconnecting client passes `since`: the hub registers it first
 * (so any ball broadcast while we're still fetching history gets queued
 * instead of dropped), replays the missed balls in order via the injected
 * `fetchReplay` (production: a Postgres query; tests: a controllable fake so
 * the queue-then-flush race can be tested deterministically, no timing
 * hacks), then flushes the queue with anything already-sent filtered out,
 * then goes live. Multi-instance fan-out (Redis pub/sub) is deferred to the
 * scale-out step.
 */
export class WsHub {
  private subscribersByMatch = new Map<string, Set<Subscriber>>();

  constructor(private fetchReplay: FetchReplay) {}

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
      const rows = await this.fetchReplay(matchId, since);
      for (const msg of rows) {
        this.sendDirect(subscriber, msg);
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
