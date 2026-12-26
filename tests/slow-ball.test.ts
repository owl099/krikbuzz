import { afterAll, afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { eq } from 'drizzle-orm';
import { WsHub } from '../src/server/ws/hub.js';
import { bowlNextBall, ensureMatchRow } from '../src/server/simulator/bowl.js';
import { archiveRanDuring, logIfSlow, trackArchive } from '../src/server/simulator/slow-ball.js';
import { matches } from '../src/server/db/schema.js';
import { getTestDb, truncateAll } from './setup/db.js';
import { FakeSocket } from './fixtures/fake-socket.js';
import { ballMessage } from './fixtures/ball-message.js';
import { testConfig } from './fixtures/roster.js';

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function connect(hub: WsHub, writeDelayMs = 0) {
  const socket = new FakeSocket();
  socket.writeDelayMs = writeDelayMs;
  await hub.handleConnection(socket as any, 'm1', undefined);
  return socket;
}

describe('WsHub: timing a send', () => {
  it('counts the slow clients without holding anyone up', async () => {
    const hub = new WsHub(async () => []);
    const quick = await connect(hub);
    const slow = await connect(hub, 260);

    const first = hub.broadcast('m1', ballMessage(1));
    void hub.broadcast('m1', ballMessage(2));
    await sleep(20);
    expect(quick.receivedSeqs()).toEqual([1, 2]);
    expect(slow.receivedSeqs()).toEqual([1, 2]); // the second ball didn't wait for the first write

    const times = await first;
    expect(times).toMatchObject({ clients: 2, slowClients: 1 });
    expect(times.slowestMs).toBeGreaterThan(200);
  });

  it('counts time already lost since the save, and copes with nobody watching', async () => {
    const hub = new WsHub(async () => []);
    expect(await hub.broadcast('m1', ballMessage(1))).toEqual({ clients: 0, slowClients: 0, slowestMs: 0 });
    await connect(hub);
    expect(await hub.broadcast('m1', ballMessage(1), performance.now() - 500)).toMatchObject({ slowClients: 1 });
  });
});

describe('the [slow-ball] log', () => {
  const { db, close } = getTestDb();
  const config = testConfig(20);
  let warn: MockInstance;

  beforeEach(async () => {
    await truncateAll(db);
    await ensureMatchRow(db, 'm1', config);
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => warn.mockRestore());
  afterAll(close);

  const part = (name: string) => Number(new RegExp(`${name} (\\d+)ms`).exec(warn.mock.calls[0]![0])![1]);

  it('says nothing for a quick ball', () => {
    logIfSlow({
      matchId: 'm1', seq: 1, round: 0, lockMs: 60, saveMs: 60, send: { clients: 1, slowClients: 0, slowestMs: 60 },
      overScored: true, newRound: true, archive: true,
    });
    expect(warn).not.toHaveBeenCalled();
  });

  it('puts the time under "save" when saving is what was slow', async () => {
    const hub = new WsHub(async () => []);
    await connect(hub);
    await bowlNextBall({ db, hub, matchId: 'm1', config, onLocked: () => sleep(300) });
    await vi.waitFor(() => expect(warn).toHaveBeenCalledOnce());
    expect(warn.mock.calls[0]![0]).toMatch(
      /^\[slow-ball\] match m1 seq 1 round 0: \d+ms total = lock wait \d+ms \+ save \d+ms \+ send \d+ms; 0 of 1 clients over 200ms to send; over scored: no, new round: no, archive running: no$/,
    );
    expect(part('save')).toBeGreaterThanOrEqual(295);
    expect(part('lock wait')).toBeLessThan(part('save'));
  });

  it('puts the time under "lock wait" when something else holds the match', async () => {
    const hub = new WsHub(async () => []);
    let locked!: () => void;
    const isLocked = new Promise<void>((resolve) => (locked = resolve));
    const holder = db.transaction(async (tx) => {
      await tx.select().from(matches).where(eq(matches.id, 'm1')).for('update');
      locked();
      await sleep(400);
    });
    await isLocked;
    await bowlNextBall({ db, hub, matchId: 'm1', config });
    await holder;
    await vi.waitFor(() => expect(warn).toHaveBeenCalledOnce());
    expect(part('lock wait')).toBeGreaterThan(250);
    expect(part('lock wait')).toBeGreaterThan(part('save'));
  });

  it('knows whether an archive overlapped the ball', async () => {
    expect(archiveRanDuring('m2', 0)).toBe(false);
    let finish!: () => void;
    const archive = trackArchive('m2', new Promise<void>((resolve) => (finish = resolve)));
    expect(archiveRanDuring('m2', performance.now())).toBe(true); // still running
    const during = performance.now();
    await sleep(5);
    finish();
    await archive;
    expect(archiveRanDuring('m2', during)).toBe(true);
    await sleep(5);
    expect(archiveRanDuring('m2', performance.now())).toBe(false); // finished before this ball
  });
});
