import { describe, expect, it } from 'vitest';
import { asc, eq } from 'drizzle-orm';
import { startSimulator } from '../src/server/simulator/runner.js';
import { WsHub } from '../src/server/ws/hub.js';
import { balls } from '../src/server/db/schema.js';
import { getTestDb, truncateAll } from './setup/db.js';
import { testConfig } from './fixtures/roster.js';

const MATCH_ID = 'lock-retry-match';

async function waitUntil(
  condition: () => boolean | Promise<boolean>,
  timeoutMs: number,
  intervalMs = 20,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error('waitUntil timed out');
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

describe('simulator advisory lock retry and takeover', () => {
  it('retries every lockRetryMs instead of giving up, and rebuilds state before bowling once it takes over', async () => {
    const { db, close } = getTestDb();
    const databaseUrl = process.env.DATABASE_URL!;
    const hub = new WsHub(async () => []);
    const config = testConfig(20); // long innings so the match never finishes mid-test

    await truncateAll(db);

    const simulatorA = await startSimulator({
      databaseUrl,
      db,
      hub,
      matchId: MATCH_ID,
      config,
      tickMs: 150,
      lockRetryMs: 100,
    });
    expect(simulatorA.isRunning).toBe(true);

    const simulatorB = await startSimulator({
      databaseUrl,
      db,
      hub,
      matchId: MATCH_ID,
      config,
      tickMs: 150,
      lockRetryMs: 100,
    });
    // B does not give up: it holds a live retry loop instead of returning a dead handle.
    expect(simulatorB.isRunning).toBe(false);

    // Let A bowl a couple of balls.
    await waitUntil(async () => {
      const rows = await db.select().from(balls).where(eq(balls.matchId, MATCH_ID));
      return rows.length >= 2;
    }, 3000);

    await simulatorA.stop();

    // B should notice within a couple of retry intervals and take over.
    await waitUntil(() => simulatorB.isRunning, 3000);

    // Let B bowl at least one ball after taking over.
    const seqCountBeforeB = (
      await db.select().from(balls).where(eq(balls.matchId, MATCH_ID))
    ).length;
    await waitUntil(async () => {
      const rows = await db.select().from(balls).where(eq(balls.matchId, MATCH_ID));
      return rows.length > seqCountBeforeB;
    }, 3000);

    await simulatorB.stop();

    const rows = await db
      .select()
      .from(balls)
      .where(eq(balls.matchId, MATCH_ID))
      .orderBy(asc(balls.seq));

    const seqs = rows.map((r) => r.seq);
    expect(new Set(seqs).size).toBe(seqs.length); // no duplicate seq across the handover
    for (let i = 1; i < seqs.length; i++) {
      expect(seqs[i]).toBe(seqs[i - 1]! + 1); // strictly increasing, no gaps, across the handover
    }

    await close();
  }, 15000);
});
