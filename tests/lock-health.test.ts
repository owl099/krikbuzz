import { describe, expect, it } from 'vitest';
import { asc, eq } from 'drizzle-orm';
import { sql } from 'drizzle-orm';
import { startSimulator } from '../src/server/simulator/runner.js';
import { WsHub } from '../src/server/ws/hub.js';
import { balls } from '../src/server/db/schema.js';
import { getTestDb, truncateAll } from './setup/db.js';
import { testConfig } from './fixtures/roster.js';

const MATCH_ID = 'lock-health-match';

async function waitUntil(condition: () => boolean | Promise<boolean>, timeoutMs: number, intervalMs = 20): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error('waitUntil timed out');
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

describe('simulator notices it lost the advisory lock and hands off', () => {
  it('kills the current holder\'s backend; exactly one simulator keeps bowling afterward', async () => {
    const { db, close } = getTestDb();
    const databaseUrl = process.env.DATABASE_URL!;
    const hub = new WsHub(async () => []);
    const config = testConfig(20);

    await truncateAll(db);

    const simA = await startSimulator({
      databaseUrl, db, hub, matchId: MATCH_ID, config, tickMs: 100, lockRetryMs: 60,
    });
    expect(simA.isRunning).toBe(true);

    const simB = await startSimulator({
      databaseUrl, db, hub, matchId: MATCH_ID, config, tickMs: 100, lockRetryMs: 60,
    });
    expect(simB.isRunning).toBe(false);

    // Let A bowl at least one ball before pulling the rug out.
    await waitUntil(async () => {
      const rows = await db.select().from(balls).where(eq(balls.matchId, MATCH_ID));
      return rows.length >= 1;
    }, 3000);

    // Find the backend holding the advisory lock and kill it out from under
    // A. Nothing else in this test database takes an advisory lock, so
    // matching on locktype alone (skipping the classid/objid bit-split a
    // bigint key gets stored under) is enough to find it.
    const holderRows = (await db.execute(sql`
      select pid from pg_locks where locktype = 'advisory' and granted
    `)) as unknown as { pid: number }[];
    expect(holderRows.length).toBeGreaterThan(0);
    for (const row of holderRows) {
      await db.execute(sql`select pg_terminate_backend(${row.pid})`);
    }

    // A should notice (via its before-each-ball check) and go back to
    // retrying; B should then win the lock and start bowling.
    await waitUntil(() => simA.isRunning === false, 3000);
    await waitUntil(() => simB.isRunning === true, 3000);

    const seqCountAtHandover = (await db.select().from(balls).where(eq(balls.matchId, MATCH_ID))).length;
    await waitUntil(async () => {
      const rows = await db.select().from(balls).where(eq(balls.matchId, MATCH_ID));
      return rows.length > seqCountAtHandover;
    }, 3000);

    await simA.stop();
    await simB.stop();

    const rows = await db.select().from(balls).where(eq(balls.matchId, MATCH_ID)).orderBy(asc(balls.seq));
    const seqs = rows.map((r) => r.seq);
    expect(new Set(seqs).size).toBe(seqs.length); // never two bowlers producing the same seq
    for (let i = 1; i < seqs.length; i++) {
      expect(seqs[i]).toBe(seqs[i - 1]! + 1); // and never a gap either
    }

    await close();
  }, 15000);
});
