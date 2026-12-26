import postgres from 'postgres';
import type { Db } from '../db/client.js';
import type { WsHub } from '../ws/hub.js';
import type { MatchConfig } from '../../shared/reducer.js';
import { bowlNextBall, ensureMatchRow, type OnBallSent } from './bowl.js';

const TICK_MS = 2500;
const LOCK_RETRY_MS = 2000;

// Arbitrary fixed key identifying "the demo match simulator" lock, so only
// one process in the fleet ever runs the ticker. Exported for tests that
// need to find/terminate the holder's backend directly (pg_terminate_backend).
export const SIMULATOR_LOCK_KEY = 8362193347;

export interface SimulatorHandle {
  stop: () => Promise<void>;
  /** True once this process has won the advisory lock and is actually ticking. */
  readonly isRunning: boolean;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function endQuietly(conn: ReturnType<typeof postgres> | null): Promise<void> {
  if (!conn) return;
  try {
    await conn.end({ timeout: 1 });
  } catch {
    // Already broken (e.g. the backend was terminated) -- nothing to clean up.
  }
}

/**
 * Owns the "who auto-ticks the demo match on a timer" decision via a
 * Postgres advisory lock — nothing more. The actual bowling (and its
 * correctness under concurrent callers, including a manual /simulate call
 * on a different process) lives in `bowlNextBall`, which this just calls
 * on a schedule.
 *
 * Resilience:
 * - If another process holds the lock, or the database is unreachable,
 *   this keeps retrying every `lockRetryMs` instead of giving up or
 *   crashing — a DB outage must never take the process down.
 * - The lock connection is kept alive indefinitely (`max_lifetime`/
 *   `idle_timeout` disabled) rather than letting postgres.js recycle it
 *   after its default ~30-60 minutes, which would silently drop the
 *   advisory lock. Even so, before every tick this double-checks (via
 *   `pg_locks`) that the lock is still actually held under this
 *   connection's backend — if it was taken away (e.g. an operator ran
 *   `pg_terminate_backend`, or the connection died for any other reason),
 *   this stops bowling immediately and goes back to retrying, so exactly
 *   one process is ever ticking the demo match.
 */
export async function startSimulator(opts: {
  databaseUrl: string;
  db: Db;
  hub: WsHub;
  matchId: string;
  config: MatchConfig;
  tickMs?: number;
  lockRetryMs?: number;
  onBallSent?: OnBallSent;
  /** Test-only hook forwarded to every bowlNextBall call this simulator makes. */
  onLocked?: () => Promise<void>;
}): Promise<SimulatorHandle> {
  const { db, hub, matchId, config } = opts;
  const tickMs = opts.tickMs ?? TICK_MS;
  const lockRetryMs = opts.lockRetryMs ?? LOCK_RETRY_MS;

  let stopped = false;
  let running = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lockConn: ReturnType<typeof postgres> | null = null;
  let lockBackendPid: number | null = null;
  let currentTick: Promise<void> = Promise.resolve();

  // Dedicated connection, separate from the shared pool, so the advisory
  // lock is tied to a single session for as long as this process holds it.
  // Kept alive indefinitely: postgres.js would otherwise recycle it on its
  // own schedule, silently releasing the lock underneath us.
  async function tryAcquireLock(): Promise<boolean> {
    let conn: ReturnType<typeof postgres> | null = null;
    try {
      conn = postgres(opts.databaseUrl, { max: 1, max_lifetime: null, idle_timeout: 0 });
      const lockRows = await conn<{ acquired: boolean }[]>`
        select pg_try_advisory_lock(${SIMULATOR_LOCK_KEY}::bigint) as acquired
      `;
      const acquired = lockRows[0]?.acquired ?? false;
      if (acquired) {
        const pidRows = await conn<{ pid: number }[]>`select pg_backend_pid() as pid`;
        lockConn = conn;
        lockBackendPid = pidRows[0]?.pid ?? null;
        return true;
      }
      await endQuietly(conn);
      return false;
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('[simulator] failed to acquire lock', err);
      await endQuietly(conn);
      return false;
    }
  }

  // Re-checks (on the lock connection itself) that this backend still
  // actually holds the advisory lock. First compares pg_backend_pid()
  // against the pid recorded when the lock was won: if postgres.js ever
  // silently reconnects this session (new TCP connection, same JS object),
  // the advisory lock held by the OLD backend is gone even though the
  // connection looks fine -- and a pg_try_advisory_lock on the new backend
  // could succeed by freshly acquiring it (if no one else holds it right
  // then), which would be misread as "still held". The pid check catches
  // that case before it gets there.
  // Session-level advisory locks are reentrant, so re-running
  // pg_try_advisory_lock on the SAME backend is then a safe way to ask "do
  // I hold this?": if we already did, it succeeds again (incrementing the
  // session's count for this key, so we immediately unlock once to bring
  // it back to "held exactly once"); if someone else holds it (or our
  // session is dead), it fails or throws. Any failure here is treated as
  // "no longer held" — the safe default is to stop bowling rather than
  // risk a second bowler.
  async function stillHoldsLock(): Promise<boolean> {
    if (!lockConn || lockBackendPid === null) return false;
    try {
      const pidRows = await lockConn<{ pid: number }[]>`select pg_backend_pid() as pid`;
      if ((pidRows[0]?.pid ?? null) !== lockBackendPid) return false;

      const rows = await lockConn<{ acquired: boolean }[]>`
        select pg_try_advisory_lock(${SIMULATOR_LOCK_KEY}::bigint) as acquired
      `;
      const acquired = rows[0]?.acquired ?? false;
      if (acquired) {
        await lockConn`select pg_advisory_unlock(${SIMULATOR_LOCK_KEY}::bigint)`;
      }
      return acquired;
    } catch {
      return false;
    }
  }

  async function tryLockAndEnsureMatchRow(): Promise<boolean> {
    if (!(await tryAcquireLock())) return false;
    // Only once the lock is ours: during a deploy the old server is still
    // bowling with its own team lists, and must not bowl in a round started
    // for the new ones.
    try {
      await ensureMatchRow(db, matchId, config);
      return true;
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('[simulator] failed to ensure match row', err);
      await endQuietly(lockConn);
      lockConn = null;
      lockBackendPid = null;
      return false;
    }
  }

  // Recursive setTimeout (not setInterval) so a slow tick can never overlap
  // with the next one: the next tick is only scheduled once this one
  // finishes, and the delay is shortened by however long it took.
  async function loop() {
    if (stopped) return;
    const start = Date.now();

    currentTick = (async () => {
      try {
        if (!(await stillHoldsLock())) {
          // eslint-disable-next-line no-console
          console.error('[simulator] lost the advisory lock; stopping and retrying');
          running = false;
          await endQuietly(lockConn);
          lockConn = null;
          lockBackendPid = null;
          void acquireThenRun();
          return;
        }
        await bowlNextBall({ db, hub, matchId, config, onBallSent: opts.onBallSent, onLocked: opts.onLocked });
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error('[simulator] tick failed', err);
      }
    })();
    await currentTick;

    if (stopped || !running) return; // stopped, or just handed off back to acquireThenRun above
    const elapsed = Date.now() - start;
    timer = setTimeout(loop, Math.max(0, tickMs - elapsed));
  }

  // Keeps retrying forever (every `lockRetryMs`) until it wins the lock or
  // is stopped, instead of giving up.
  async function acquireThenRun() {
    while (!stopped) {
      if (await tryLockAndEnsureMatchRow()) {
        running = true;
        timer = setTimeout(loop, tickMs);
        return;
      }
      await delay(lockRetryMs);
    }
  }

  const acquiredImmediately = await tryLockAndEnsureMatchRow();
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
      await currentTick; // let a ball already in flight finish before releasing the lock
      await endQuietly(lockConn);
    },
  };
}
