import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { WebSocket as WsClient } from 'ws';
import type { FastifyInstance } from 'fastify';
import { WsHub } from '../src/server/ws/hub.js';
import { buildApp } from '../src/server/app.js';
import { matches } from '../src/server/db/schema.js';
import { getTestDb, truncateAll } from './setup/db.js';
import { ballMessage } from './fixtures/ball-message.js';

const CLIENT_COUNT = 50;
const BALL_COUNT = 12; // at least 10, per the brief
const MATCH_ID = 'fanout-match';

describe('WebSocket fan-out: 50 clients, every ball, in order, within 1s', () => {
  const { db, close } = getTestDb();
  let app: FastifyInstance;
  let hub: WsHub;
  let wsUrl: string;

  beforeAll(async () => {
    await truncateAll(db);
    await db.insert(matches).values({ id: MATCH_ID, teamA: 'A', teamB: 'B', oversLimit: 20 });

    hub = new WsHub(async () => []);
    app = await buildApp({ db, hub, jwtSecret: 'test-secret' });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    wsUrl = `ws://127.0.0.1:${port}/ws?matchId=${MATCH_ID}`;
  });

  afterAll(async () => {
    await app.close();
    await close();
  });

  it('delivers every ball to every client, in order, with no gaps or repeats, inside 1 second', async () => {
    const clients = Array.from({ length: CLIENT_COUNT }, () => new WsClient(wsUrl));

    await Promise.all(
      clients.map(
        (client) =>
          new Promise<void>((resolve, reject) => {
            client.on('open', () => resolve());
            client.on('error', reject);
          }),
      ),
    );

    expect(hub.subscriberCount(MATCH_ID)).toBe(CLIENT_COUNT);

    const received: number[][] = clients.map(() => []);
    const done = clients.map(
      (client, i) =>
        new Promise<void>((resolve, reject) => {
          const timeout = setTimeout(
            () => reject(new Error(`client ${i} only received ${received[i]!.length}/${BALL_COUNT}`)),
            5000,
          );
          client.on('message', (raw) => {
            received[i]!.push(JSON.parse(raw.toString()).seq);
            if (received[i]!.length === BALL_COUNT) {
              clearTimeout(timeout);
              resolve();
            }
          });
          client.on('error', reject);
        }),
    );

    const start = Date.now();
    for (let seq = 1; seq <= BALL_COUNT; seq++) {
      hub.broadcast(MATCH_ID, ballMessage(seq));
    }

    await Promise.all(done);
    const elapsedMs = Date.now() - start;

    expect(elapsedMs).toBeLessThan(1000);

    const expectedSeqs = Array.from({ length: BALL_COUNT }, (_, i) => i + 1);
    for (const clientSeqs of received) {
      expect(clientSeqs).toEqual(expectedSeqs); // order preserved, no gaps, no repeats
    }

    clients.forEach((c) => c.close());
  });
});
