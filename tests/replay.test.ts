import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { WebSocket as WsClient } from 'ws';
import type { FastifyInstance } from 'fastify';
import { WsHub } from '../src/server/ws/hub.js';
import { buildApp } from '../src/server/app.js';
import { matches, balls } from '../src/server/db/schema.js';
import { toBallMessage, type BallRow } from '../src/server/matches/types.js';
import { and, asc, eq, gt, sql } from 'drizzle-orm';
import { getTestDb, truncateAll } from './setup/db.js';
import { FakeSocket } from './fixtures/fake-socket.js';
import { ballMessage } from './fixtures/ball-message.js';

// `broadcast` serializes delivery through a per-subscriber microtask chain
// (so a gap-fill DB fetch for one event can never let a later one overtake
// it); a macrotask tick is enough for any depth of that chain to settle.
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('WsHub replay-then-live handoff (unit, no DB)', () => {
  it('replays missed balls in order, then flushes balls queued during the replay, with no duplicates', async () => {
    let resolveReplay!: (rows: ReturnType<typeof ballMessage>[]) => void;
    const replayPromise = new Promise<ReturnType<typeof ballMessage>[]>((resolve) => {
      resolveReplay = resolve;
    });

    const hub = new WsHub(async () => replayPromise);
    const socket = new FakeSocket();

    const connectionPromise = hub.handleConnection(socket as any, 'm1', 2);

    // Live balls arrive while the "DB" replay query is still pending.
    hub.broadcast('m1', ballMessage(3));
    hub.broadcast('m1', ballMessage(4));

    // The replay source only knew about seq 3 at the time it was queried.
    resolveReplay([ballMessage(3)]);
    await connectionPromise;
    await flush();

    expect(socket.receivedSeqs()).toEqual([3, 4]);
  });

  it('does not duplicate a ball that was both replayed and queued live', async () => {
    let resolveReplay!: (rows: ReturnType<typeof ballMessage>[]) => void;
    const replayPromise = new Promise<ReturnType<typeof ballMessage>[]>((resolve) => {
      resolveReplay = resolve;
    });

    const hub = new WsHub(async () => replayPromise);
    const socket = new FakeSocket();

    const connectionPromise = hub.handleConnection(socket as any, 'm1', 2);

    hub.broadcast('m1', ballMessage(3)); // also present in the replay result below
    hub.broadcast('m1', ballMessage(4));

    resolveReplay([ballMessage(3), ballMessage(4)]); // DB caught up to seq 4 by the time it ran
    await connectionPromise;
    await flush();

    expect(socket.receivedSeqs()).toEqual([3, 4]);
  });

  it('goes straight to live-only with no replay when since is omitted', async () => {
    const hub = new WsHub(
      async () => {
        throw new Error('fetchReplay must not be called when since is omitted');
      },
      async () => 0,
    );
    const socket = new FakeSocket();

    await hub.handleConnection(socket as any, 'm1', undefined);
    hub.broadcast('m1', ballMessage(1));
    await flush();

    expect(socket.receivedSeqs()).toEqual([1]);
  });
});

describe('replay over a real server and Postgres', () => {
  const { db, close } = getTestDb();
  let app: FastifyInstance;
  let hub: WsHub;
  let baseWsUrl: string;

  beforeAll(async () => {
    await truncateAll(db);
    await db.insert(matches).values({ id: 'replay-match', teamA: 'A', teamB: 'B', oversLimit: 20 });

    hub = new WsHub(
      async (matchId, since) => {
        const rows = await db
          .select()
          .from(balls)
          .where(and(eq(balls.matchId, matchId), gt(balls.seq, since)))
          .orderBy(asc(balls.seq));
        return rows.map((row) => toBallMessage(row as unknown as BallRow));
      },
      async (matchId) => {
        const [row] = await db
          .select({ maxSeq: sql<number>`coalesce(max(${balls.seq}), 0)::int` })
          .from(balls)
          .where(eq(balls.matchId, matchId));
        return row?.maxSeq ?? 0;
      },
    );

    app = await buildApp({ db, hub, jwtSecret: 'test-secret' });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    baseWsUrl = `ws://127.0.0.1:${port}/ws`;

    for (let seq = 1; seq <= 3; seq++) {
      await db.insert(balls).values({
        matchId: 'replay-match',
        round: 0,
        seq,
        innings: 1,
        over: 0,
        ballInOver: seq,
        isLegal: true,
        extraType: null,
        batterRuns: 1,
        extraRuns: 0,
        isWicket: false,
        wicketType: null,
        dismissedPlayer: null,
        batsman: 'A1',
        bowler: 'B1',
        nonStriker: 'A2',
      });
    }
  });

  afterAll(async () => {
    await app.close();
    await close();
  });

  it('sends only balls after `since`, in order', async () => {
    const client = new WsClient(`${baseWsUrl}?matchId=replay-match&since=1`);
    const received: number[] = [];
    await new Promise<void>((resolve, reject) => {
      client.on('message', (raw) => {
        received.push(JSON.parse(raw.toString()).seq);
        if (received.length === 2) resolve();
      });
      client.on('error', reject);
      setTimeout(() => reject(new Error('timed out waiting for replay')), 2000);
    });
    client.close();
    expect(received).toEqual([2, 3]);
  });

  it('sends nothing historical when since is omitted, only new live balls', async () => {
    const client = new WsClient(`${baseWsUrl}?matchId=replay-match`);
    await new Promise<void>((resolve, reject) => {
      client.on('open', () => resolve());
      client.on('error', reject);
    });

    // give it a moment to prove silence (no historical balls sent)
    await new Promise((resolve) => setTimeout(resolve, 150));

    const got: number[] = [];
    const gotFirst = new Promise<void>((resolve) => {
      client.on('message', (raw) => {
        got.push(JSON.parse(raw.toString()).seq);
        resolve();
      });
    });

    const [inserted] = await db
      .insert(balls)
      .values({
        matchId: 'replay-match',
        round: 0,
        seq: 4,
        innings: 1,
        over: 0,
        ballInOver: 4,
        isLegal: true,
        extraType: null,
        batterRuns: 6,
        extraRuns: 0,
        isWicket: false,
        wicketType: null,
        dismissedPlayer: null,
        batsman: 'A1',
        bowler: 'B1',
        nonStriker: 'A2',
      })
      .returning();

    // Mirror the real simulator's "save, then send" ordering: the row is
    // already committed above; broadcasting it now is the "send" half.
    hub.broadcast('replay-match', toBallMessage(inserted as unknown as BallRow));

    await gotFirst;
    client.close();
    expect(got).toEqual([4]);
  });
});
