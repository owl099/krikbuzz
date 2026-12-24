import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { startSimulator } from '../src/server/simulator/runner.js';
import { gracefulShutdown } from '../src/server/shutdown.js';
import { WsHub } from '../src/server/ws/hub.js';
import { buildApp } from '../src/server/app.js';
import { balls } from '../src/server/db/schema.js';
import { getTestDb, truncateAll } from './setup/db.js';
import { FakeSocket } from './fixtures/fake-socket.js';
import { testConfig } from './fixtures/roster.js';

const MATCH_ID = 'shutdown-match';

describe('gracefulShutdown', () => {
  it('stops the simulator, closes sockets, and closes the app, without crashing', async () => {
    const { db, close } = getTestDb();
    const hub = new WsHub(async () => []);
    const config = testConfig(20);
    await truncateAll(db);

    const app: FastifyInstance = await buildApp({ db, hub, jwtSecret: 'test-secret' });

    const socket = new FakeSocket();
    await hub.handleConnection(socket as any, MATCH_ID, undefined);

    const simulator = await startSimulator({
      databaseUrl: process.env.DATABASE_URL!,
      db,
      hub,
      matchId: MATCH_ID,
      config,
      tickMs: 10_000, // won't tick on its own during this test
      lockRetryMs: 50,
    });
    expect(simulator.isRunning).toBe(true);

    await gracefulShutdown({ simulator, hub, app });

    expect(socket.closeCalls).toHaveLength(1);
    expect(socket.readyState).toBe(socket.CLOSED);

    await close();
  }, 10000);

  it('stop() waits for a ball already in flight to finish before releasing the lock', async () => {
    const { db, close } = getTestDb();
    const hub = new WsHub(async () => []);
    const config = testConfig(20);
    await truncateAll(db);

    let releaseGate!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });

    const simulator = await startSimulator({
      databaseUrl: process.env.DATABASE_URL!,
      db,
      hub,
      matchId: MATCH_ID,
      config,
      tickMs: 20,
      lockRetryMs: 50,
      onLocked: () => gate, // every tick (including the first automatic one) will hold here
    });
    expect(simulator.isRunning).toBe(true);

    // Let the first automatic tick fire and reach (and block on) the gate.
    await new Promise((resolve) => setTimeout(resolve, 60));

    let stopResolved = false;
    const stopPromise = simulator.stop().then(() => {
      stopResolved = true;
    });

    // stop() must still be waiting on the in-flight ball.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(stopResolved).toBe(false);
    expect(await db.select().from(balls).where(eq(balls.matchId, MATCH_ID))).toHaveLength(0);

    releaseGate();
    await stopPromise;
    expect(stopResolved).toBe(true);

    const rows = await db.select().from(balls).where(eq(balls.matchId, MATCH_ID));
    expect(rows).toHaveLength(1); // the in-flight ball did complete and get saved before stop() returned

    await close();
  }, 10000);
});
