import postgres from 'postgres';
import type { Db } from '../db/client.js';
import type { WsHub } from '../ws/hub.js';
import type { MatchConfig } from './reducer.js';
import { bowlNextBall, ensureMatchRow } from './bowl.js';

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

/**
 * Owns the "who auto-ticks the demo match on a timer" decision via a
 * Postgres advisory lock — nothing more. The actual bowling (and its
 * correctness under concurrent callers, including a manual /simulate call
 * on a different process) lives in `bowlNextBall`, which this just calls
 * on a schedule. If another process holds the lock, this keeps retrying
 * every `lockRetryMs` instead of giving up, so it takes over automatically
 * if that process dies or is redeployed.
 */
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

  // Recursive setTimeout (not setInterval) so a slow tick can never overlap
  // with the next one: the next tick is only scheduled once this one
  // finishes, and the delay is shortened by however long it took.
  async function loop() {
    if (stopped) return;
    const start = Date.now();
    try {
      await bowlNextBall({ db, hub, matchId, config });
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('[simulator] tick failed', err);
    }
    if (stopped) return;
    const elapsed = Date.now() - start;
    timer = setTimeout(loop, Math.max(0, tickMs - elapsed));
  }

  // Keeps retrying forever (every `lockRetryMs`) until it wins the lock or
  // is stopped, instead of giving up.
  async function acquireThenRun() {
    while (!stopped) {
      if (await tryAcquireLock()) {
        running = true;
        timer = setTimeout(loop, tickMs);
        return;
      }
      await delay(lockRetryMs);
    }
  }

  const acquiredImmediately = await tryAcquireLock();
  if (acquiredImmediately) {
    running = true;
    timer = setTimeout(loop, tickMs);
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
