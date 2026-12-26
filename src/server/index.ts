import 'dotenv/config';
import { and, asc, eq, gt, sql } from 'drizzle-orm';
import { buildApp } from './app.js';
import { pickerFromEnv } from './ask/ai.js';
import { createDb } from './db/client.js';
import { balls } from './db/schema.js';
import { WsHub } from './ws/hub.js';
import { toBallMessage, type BallRow } from '../shared/types.js';
import { startSimulator } from './simulator/runner.js';
import { DEMO_MATCH_CONFIG } from '../shared/roster.js';
import { requireJwtSecret } from './env.js';
import { gracefulShutdown } from './shutdown.js';
import { moderatorFromEnv } from './chat/moderation.js';
import { freshLinesFromEnv } from './commentary/fresh.js';
import { summariesFromEnv } from './summary/summary.js';
import type { OnBallSent } from './simulator/bowl.js';
import { pushKeysFromEnv } from './push/keys.js';
import { createAlerts, createPushSender } from './push/send.js';
import { seedAdmin } from './db/seed.js';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required');

const jwtSecret = requireJwtSecret(process.env.JWT_SECRET);

const port = Number(process.env.PORT ?? 3000);

// Idempotent -- safe to run on every boot. Only ADMIN_EMAIL and
// ADMIN_PASSWORD are required; skipped entirely if either is unset (e.g. a
// local dev DB someone chooses not to seed).
const adminEmail = process.env.ADMIN_EMAIL;
const adminPassword = process.env.ADMIN_PASSWORD;
if (adminEmail && adminPassword) {
  await seedAdmin(databaseUrl, { email: adminEmail, password: adminPassword, name: process.env.ADMIN_NAME ?? 'Admin' });
}

const { db } = createDb(databaseUrl);
const { db: chatDb } = createDb(databaseUrl, 3);
const hub = new WsHub(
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

const demoConfig = {
  oversLimit: DEMO_MATCH_CONFIG.oversLimit,
  teamA: DEMO_MATCH_CONFIG.teamA,
  teamB: DEMO_MATCH_CONFIG.teamB,
};
const matchConfigs = new Map([[DEMO_MATCH_CONFIG.matchId, demoConfig]]);

const freshLine = freshLinesFromEnv(process.env, { db: chatDb, hub });
const summarise = summariesFromEnv(process.env, { db: chatDb, hub });
const pushKeys = pushKeysFromEnv(process.env);
const alerts = pushKeys && createAlerts({ db: chatDb, send: createPushSender(pushKeys) });
const onBallSent: OnBallSent = async (sent) => {
  await Promise.all([freshLine?.(sent), summarise(sent), alerts?.(sent)]);
};

const app = await buildApp({
  db,
  hub,
  jwtSecret,
  matchConfigs,
  chatDb,
  pushPublicKey: pushKeys?.publicKey ?? null,
  onBallSent,
  moderate: moderatorFromEnv(process.env),
  pickLookup: pickerFromEnv(process.env),
  behindRailway: process.env.RAILWAY_PROJECT_ID !== undefined || process.env.RAILWAY_REPLICA_REGION !== undefined,
});

const simulator = await startSimulator({
  databaseUrl,
  db,
  hub,
  matchId: DEMO_MATCH_CONFIG.matchId,
  config: demoConfig,
  onBallSent,
});

if (!simulator.isRunning) {
  console.log('Simulator advisory lock held elsewhere; retrying every 2s until it is free.');
}

await app.listen({ port, host: '0.0.0.0' });
console.log(`krikbuzz-live listening on :${port}`);

process.on('SIGTERM', async () => {
  console.log('SIGTERM received, shutting down gracefully...');
  await gracefulShutdown({ simulator, hub, app });
  process.exit(0);
});
