import { describe, expect, it, beforeAll, afterAll, vi } from 'vitest';
import { WebSocket as WsClient } from 'ws';
import type { FastifyInstance } from 'fastify';
import { WsHub } from '../src/server/ws/hub.js';
import { buildApp } from '../src/server/app.js';
import { matches } from '../src/server/db/schema.js';
import { getTestDb, truncateAll } from './setup/db.js';
import { FakeSocket } from './fixtures/fake-socket.js';
import { ballMessage } from './fixtures/ball-message.js';

describe('WsHub: since clamping and replay-failure handling', () => {
  it('clamps a since higher than the current max seq to the max, instead of erroring', async () => {
    const hub = new WsHub(
      async (_matchId, since) => {
        expect(since).toBe(5); // clamped from 999 down to the real max seq
        return [];
      },
      async () => 5, // current max seq is 5
    );
    const socket = new FakeSocket();

    await hub.handleConnection(socket as any, 'm1', 999); // since way beyond max
    hub.broadcast('m1', ballMessage(6));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(socket.receivedSeqs()).toEqual([6]); // only new balls after the clamp point
    expect(socket.closeCalls).toEqual([]);
  });

  it('closes the socket if the first replay fails, instead of leaving it open', async () => {
    const hub = new WsHub(
      async () => {
        throw new Error('db unreachable');
      },
      async () => 0,
    );
    const socket = new FakeSocket();

    await expect(hub.handleConnection(socket as any, 'm1', 0)).rejects.toThrow();

    expect(socket.closeCalls).toHaveLength(1);
    expect(socket.closeCalls[0]!.code).toBe(1011);
  });

  it('closeAll closes every connected subscriber across every match', async () => {
    const hub = new WsHub(async () => [], async () => 0);
    const socketA = new FakeSocket();
    const socketB = new FakeSocket();

    await hub.handleConnection(socketA as any, 'm1', undefined);
    await hub.handleConnection(socketB as any, 'm2', undefined);

    hub.closeAll(1001, 'shutting down');

    expect(socketA.closeCalls).toEqual([{ code: 1001, reason: 'shutting down' }]);
    expect(socketB.closeCalls).toEqual([{ code: 1001, reason: 'shutting down' }]);
  });
});

describe('WS /ws?since=: rejected at the connection boundary over a real server', () => {
  const { db, close } = getTestDb();
  let app: FastifyInstance;
  let baseWsUrl: string;

  beforeAll(async () => {
    await truncateAll(db);
    await db.insert(matches).values({ id: 'since-reject-match', teamA: 'A', teamB: 'B', oversLimit: 20 });

    const hub = new WsHub(async () => []);
    app = await buildApp({ db, hub, jwtSecret: 'test-secret' });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    baseWsUrl = `ws://127.0.0.1:${port}/ws?matchId=since-reject-match`;
  });

  afterAll(async () => {
    await app.close();
    await close();
  });

  async function expectRejected(since: string) {
    const client = new WsClient(`${baseWsUrl}&since=${since}`);
    const closeCode = await new Promise<number>((resolve, reject) => {
      client.on('close', (code) => resolve(code));
      client.on('error', reject);
      setTimeout(() => reject(new Error('timed out waiting for close')), 2000);
    });
    expect(closeCode).toBe(1008);
  }

  it('rejects a negative since', async () => {
    await expectRejected('-5');
  });

  it('a failed first replay closes that socket and leaves the server running', async () => {
    const failing = new WsHub(
      async () => {
        throw new Error('db unreachable');
      },
      async () => 0,
    );
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failingApp = await buildApp({ db, hub: failing, jwtSecret: 'test-secret' });
    try {
      await failingApp.listen({ port: 0, host: '127.0.0.1' });
      const { port } = failingApp.server.address() as { port: number };
      const client = new WsClient(`ws://127.0.0.1:${port}/ws?matchId=since-reject-match&since=0`);
      expect(await new Promise((resolve) => client.on('close', resolve))).toBe(1011);
      // An unhandled rejection here would fail the run (and, live, end the process).
      const health = await fetch(`http://127.0.0.1:${port}/api/health`);
      expect(health.status).toBe(200);
      expect(logged).toHaveBeenCalledOnce();
    } finally {
      logged.mockRestore();
      await failingApp.close();
    }
  });

  it('rejects a non-number since', async () => {
    await expectRejected('not-a-number');
  });
});
