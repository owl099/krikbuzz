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

// Arbitrary fixed key identifying "the demo match simulator" lock, so only
// one process in the fleet ever runs the ticker.
const SIMULATOR_LOCK_KEY = 8362193347;

export interface SimulatorHandle {
  stop: () => Promise<void>;
  /** True if this process won the advisory lock and is actually ticking. */
  isRunning: boolean;
}

export async function startSimulator(opts: {
  databaseUrl: string;
  db: Db;
  hub: WsHub;
  matchId: string;
  config: MatchConfig;
}): Promise<SimulatorHandle> {
  const { db, hub, matchId, config } = opts;

  await ensureMatchRow(db, matchId, config);

  // Dedicated connection, separate from the shared pool, so the advisory
  // lock is tied to a single session for this process's lifetime.
  const lockConn = postgres(opts.databaseUrl, { max: 1 });
  const lockRows = await lockConn<{ acquired: boolean }[]>`
    select pg_try_advisory_lock(${SIMULATOR_LOCK_KEY}::bigint) as acquired
  `;
  const acquired = lockRows[0]?.acquired ?? false;

  if (!acquired) {
    await lockConn.end();
    return { stop: async () => {}, isRunning: false };
  }

  const existingBalls = await db
    .select()
    .from(balls)
    .where(eq(balls.matchId, matchId))
    .orderBy(asc(balls.seq));

  let state: MatchSimState = rebuildState(config, existingBalls as unknown as BallRow[]);
  await syncMatchRow(db, matchId, state);

  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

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
    timer = setTimeout(loop, Math.max(0, TICK_MS - elapsed));
  }

  timer = setTimeout(loop, TICK_MS);

  return {
    isRunning: true,
    stop: async () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      await lockConn.end();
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
