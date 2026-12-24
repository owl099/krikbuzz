import postgres from 'postgres';
import { asc, eq } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { balls, matches } from '../db/schema.js';
import type { BallRow } from '../matches/types.js';
import { toBallMessage } from '../matches/types.js';
import type { WsHub } from '../ws/hub.js';
import { decideOutcome, type MatchConfig, type MatchSimState } from './reducer.js';
import { applyDelivery } from './reducer.js';
import { rebuildState } from './rebuild.js';

const TICK_MS = 2500;
const LOCK_RETRY_MS = 2000;

// Arbitrary fixed key identifying "the demo match simulator" lock, so only
// one process in the fleet ever runs the ticker.
const SIMULATOR_LOCK_KEY = 8362193347;

export interface SimulatorHandle {
  stop: () => Promise<void>;
  /** True once this process has won the advisory lock and is actually ticking. */
  readonly isRunning: boolean;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function startSimulator(opts: {
  databaseUrl: string;
  db: Db;
  hub: WsHub;
  matchId: string;
  config: MatchConfig;
  tickMs?: number;
  lockRetryMs?: number;
}): Promise<SimulatorHandle> {
  const { db, hub, matchId, config } = opts;
  const tickMs = opts.tickMs ?? TICK_MS;
  const lockRetryMs = opts.lockRetryMs ?? LOCK_RETRY_MS;

  await ensureMatchRow(db, matchId, config);

  let stopped = false;
  let running = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lockConn: ReturnType<typeof postgres> | null = null;
  let state: MatchSimState;

  // Dedicated connection, separate from the shared pool, so the advisory
  // lock is tied to a single session for as long as this process holds it.
  async function tryAcquireLock(): Promise<boolean> {
    const conn = postgres(opts.databaseUrl, { max: 1 });
    const lockRows = await conn<{ acquired: boolean }[]>`
      select pg_try_advisory_lock(${SIMULATOR_LOCK_KEY}::bigint) as acquired
    `;
    const acquired = lockRows[0]?.acquired ?? false;
    if (acquired) {
      lockConn = conn;
      return true;
    }
    await conn.end();
    return false;
  }

  // Rebuilds state from whatever balls exist right now (never from an
  // in-memory snapshot taken earlier), so a process that wins the lock only
  // after retrying still bowls from the true current state.
  async function beginTicking() {
    const existingBalls = await db
      .select()
      .from(balls)
      .where(eq(balls.matchId, matchId))
      .orderBy(asc(balls.seq));

    state = rebuildState(config, existingBalls as unknown as BallRow[]);
    await syncMatchRow(db, matchId, state);

    running = true;
    timer = setTimeout(loop, tickMs);
  }

  async function tick() {
    const delivery = decideOutcome();
    const { state: nextState, ball } = applyDelivery(state, delivery);

    const [inserted] = await db
      .insert(balls)
      .values({ matchId, ...ball })
      .returning();

    if (inserted) {
      hub.broadcast(matchId, toBallMessage(inserted as unknown as BallRow));
    }

    state = nextState;
    await syncMatchRow(db, matchId, state);
  }

  // Recursive setTimeout (not setInterval) so a slow tick can never overlap
  // with the next one: the next tick is only scheduled once this one
  // finishes, and the delay is shortened by however long it took.
  async function loop() {
    if (stopped) return;
    const start = Date.now();
    try {
      await tick();
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('[simulator] tick failed', err);
    }
    if (stopped) return;
    const elapsed = Date.now() - start;
    timer = setTimeout(loop, Math.max(0, tickMs - elapsed));
  }

  // Keeps retrying forever (every `lockRetryMs`) until it wins the lock or
  // is stopped, instead of giving up — so if the process holding the lock
  // dies or is redeployed, this process eventually takes over the demo
  // match without anyone restarting it.
  async function acquireThenRun() {
    while (!stopped) {
      if (await tryAcquireLock()) {
        await beginTicking();
        return;
      }
      await delay(lockRetryMs);
    }
  }

  const acquiredImmediately = await tryAcquireLock();
  if (acquiredImmediately) {
    await beginTicking();
  } else {
    void acquireThenRun();
  }

  return {
    get isRunning() {
      return running;
    },
    stop: async () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      if (lockConn) await lockConn.end();
    },
  };
}

async function ensureMatchRow(db: Db, matchId: string, config: MatchConfig) {
  await db
    .insert(matches)
    .values({
      id: matchId,
      teamA: config.teamA.name,
      teamB: config.teamB.name,
      oversLimit: config.oversLimit,
      status: 'live',
      innings: 1,
      target: null,
      round: 0,
    })
    .onConflictDoNothing({ target: matches.id });
}

async function syncMatchRow(db: Db, matchId: string, state: MatchSimState) {
  await db
    .update(matches)
    .set({
      innings: state.innings,
      target: state.target,
      round: state.round,
      status: 'live',
    })
    .where(eq(matches.id, matchId));
}
