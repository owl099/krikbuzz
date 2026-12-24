import { describe, expect, it } from 'vitest';
import { startSimulator } from '../src/server/simulator/runner.js';
import { WsHub } from '../src/server/ws/hub.js';
import { getTestDb, truncateAll } from './setup/db.js';
import { testConfig } from './fixtures/roster.js';

const MATCH_ID = 'lock-retry-error-match';

describe('simulator lock retry loop survives a database outage', () => {
  it('never throws or crashes when the lock connection cannot reach the database, and keeps retrying', async () => {
    const { db, close } = getTestDb();
    const hub = new WsHub(async () => []);
    const config = testConfig(20);
    await truncateAll(db);

    // `db`/`hub` point at the real test database (so ensureMatchRow can
    // still succeed); only the dedicated lock connection's URL is
    // unreachable, standing in for "the database the lock lives on is
    // down" without tearing down the whole test database.
    const unreachableUrl = 'postgres://nouser:nopass@127.0.0.1:1/does-not-exist';

    let thrown: unknown = null;
    let simulator: Awaited<ReturnType<typeof startSimulator>> | null = null;
    try {
      simulator = await startSimulator({
        databaseUrl: unreachableUrl,
        db,
        hub,
        matchId: MATCH_ID,
        config,
        tickMs: 50,
        lockRetryMs: 50,
      });
    } catch (err) {
      thrown = err;
    }

    expect(thrown).toBeNull(); // starting up must not throw even though the lock DB is unreachable
    expect(simulator).not.toBeNull();
    expect(simulator!.isRunning).toBe(false);

    // Give it several retry cycles -- it should keep calmly failing and
    // retrying, never crash, never somehow report isRunning: true.
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(simulator!.isRunning).toBe(false);

    await expect(simulator!.stop()).resolves.toBeUndefined();

    await close();
  }, 10000);
});
