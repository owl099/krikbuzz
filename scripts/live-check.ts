import { WebSocket } from 'ws';

/**
 * Opens many WS clients against a running server's demo match, watches
 * live for a while, and reports anything wrong with delivery: missing
 * balls (gaps), repeated balls, out-of-order balls, and the slowest
 * delivery seen (adjusted for clock skew between this machine and the
 * server). Finishes by testing reconnect with `since=<seq>`.
 *
 * Usage:
 *   tsx scripts/live-check.ts <baseUrl> [matchId=demo] [seconds=60] [clients=50]
 *
 * Example:
 *   tsx scripts/live-check.ts http://localhost:3000
 *   tsx scripts/live-check.ts https://krikbuzz.up.railway.app demo 60 50
 */

interface BallReceipt {
  seq: number;
  ts: string; // server-side ISO timestamp, from the ball itself
  receivedAt: number; // this machine's Date.now() when the message arrived
}

interface ClientResult {
  index: number;
  receipts: BallReceipt[];
  errors: string[];
}

function parseArgs(argv: string[]) {
  const [baseUrl, matchIdArg, secondsArg, clientsArg] = argv;
  if (!baseUrl) {
    console.error('Usage: tsx scripts/live-check.ts <baseUrl> [matchId=demo] [seconds=60] [clients=50]');
    process.exit(1);
  }
  return {
    baseUrl,
    matchId: matchIdArg ?? 'demo',
    seconds: Number(secondsArg ?? 60),
    clientCount: Number(clientsArg ?? 50),
  };
}

function toWsBase(baseUrl: string): string {
  return baseUrl.replace(/^http/, 'ws').replace(/\/+$/, '');
}

function openClient(wsUrl: string, index: number): { ws: WebSocket; result: ClientResult; ready: Promise<void> } {
  const result: ClientResult = { index, receipts: [], errors: [] };
  const ws = new WebSocket(wsUrl);

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString());
      if (msg.type !== 'ball') return;
      result.receipts.push({ seq: msg.seq, ts: msg.ts, receivedAt: Date.now() });
    } catch (err) {
      result.errors.push(`bad message: ${String(err)}`);
    }
  });
  ws.on('error', (err) => result.errors.push(`socket error: ${String(err)}`));

  const ready = new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });

  return { ws, result, ready };
}

interface Analysis {
  missing: string[];
  repeated: string[];
  outOfOrder: string[];
  slowestDeliveryMs: number;
  medianDeliveryMs: number;
  p95DeliveryMs: number;
  slowestBall: string;
  clockOffsetMs: number;
}

/** Same limit as the server's [slow-ball] log. */
const SLOW_MS = 200;

/** Nearest-rank percentile (p in [0,1]) over an already-sorted array. */
function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1);
  return sorted[Math.max(0, index)]!;
}

function analyze(results: ClientResult[]): Analysis {
  // Baseline clock offset: the smallest (receivedAt - serverTs) seen across
  // everything is treated as "zero real latency" -- whatever constant skew
  // this machine's clock has relative to the server's. Every other
  // delivery's reported latency is measured relative to that baseline, so
  // a clock difference doesn't get mistaken for slow delivery.
  let clockOffsetMs = Infinity;
  for (const r of results) {
    for (const receipt of r.receipts) {
      const offset = receipt.receivedAt - Date.parse(receipt.ts);
      if (offset < clockOffsetMs) clockOffsetMs = offset;
    }
  }
  if (!Number.isFinite(clockOffsetMs)) clockOffsetMs = 0;

  const missing: string[] = [];
  const repeated: string[] = [];
  const outOfOrder: string[] = [];
  const latencies: number[] = [];
  const latenciesBySeq = new Map<number, number[]>();
  let slowest: { seq: number; ts: string; ms: number } | null = null;

  for (const r of results) {
    const seenCount = new Map<number, number>();
    let lastSeqInArrivalOrder = -Infinity;

    for (const receipt of r.receipts) {
      seenCount.set(receipt.seq, (seenCount.get(receipt.seq) ?? 0) + 1);

      if (receipt.seq < lastSeqInArrivalOrder) {
        outOfOrder.push(`client ${r.index}: seq ${receipt.seq} arrived after seq ${lastSeqInArrivalOrder}`);
      }
      lastSeqInArrivalOrder = Math.max(lastSeqInArrivalOrder, receipt.seq);

      const latency = receipt.receivedAt - Date.parse(receipt.ts) - clockOffsetMs;
      latencies.push(latency);
      latenciesBySeq.set(receipt.seq, [...(latenciesBySeq.get(receipt.seq) ?? []), latency]);
      if (!slowest || latency > slowest.ms) slowest = { seq: receipt.seq, ts: receipt.ts, ms: latency };
    }

    for (const [seq, count] of seenCount) {
      if (count > 1) repeated.push(`client ${r.index}: seq ${seq} received ${count} times`);
    }

    const distinctSorted = [...seenCount.keys()].sort((a, b) => a - b);
    for (let i = 1; i < distinctSorted.length; i++) {
      const prev = distinctSorted[i - 1]!;
      const next = distinctSorted[i]!;
      if (next !== prev + 1) {
        for (let gap = prev + 1; gap < next; gap++) {
          missing.push(`client ${r.index}: missing seq ${gap} (between ${prev} and ${next})`);
        }
      }
    }
  }

  latencies.sort((a, b) => a - b);
  const slowestDeliveryMs = latencies.length ? latencies[latencies.length - 1]! : 0;
  const medianDeliveryMs = percentile(latencies, 0.5);
  const p95DeliveryMs = percentile(latencies, 0.95);

  // Nearly every client slow means the ball itself was late (server,
  // database, or the whole connection); one or two means just those clients.
  let slowestBall = 'none seen';
  if (slowest) {
    const forBall = latenciesBySeq.get(slowest.seq)!.sort((a, b) => a - b);
    const hit = forBall.filter((ms) => ms > SLOW_MS).length;
    slowestBall =
      `seq ${slowest.seq} (bowled ${slowest.ts}), ${slowest.ms.toFixed(0)}ms at worst, ` +
      `${percentile(forBall, 0.5).toFixed(0)}ms for its median client, ${hit} of ${results.length} clients over ${SLOW_MS}ms`;
  }

  return { missing, repeated, outOfOrder, slowestDeliveryMs, medianDeliveryMs, p95DeliveryMs, slowestBall, clockOffsetMs };
}

interface HealthInfo {
  status?: string;
  region?: { app: string | null; databaseHost: string | null };
}

async function fetchHealth(baseUrl: string): Promise<HealthInfo | null> {
  try {
    const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/api/health`);
    if (!res.ok) return null;
    return (await res.json()) as HealthInfo;
  } catch {
    return null;
  }
}

async function testReconnect(wsBaseWithMatch: string, sinceSeq: number): Promise<{ ok: boolean; detail: string }> {
  const url = `${wsBaseWithMatch}&since=${sinceSeq}`;
  const received: number[] = [];
  const errors: string[] = [];

  const ws = new WebSocket(url);
  await new Promise<void>((resolve) => {
    const timeout = setTimeout(resolve, 5000);
    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'ball') received.push(msg.seq);
      } catch (err) {
        errors.push(String(err));
      }
    });
    ws.on('error', (err) => {
      errors.push(String(err));
      clearTimeout(timeout);
      resolve();
    });
    ws.on('close', () => {
      clearTimeout(timeout);
      resolve();
    });
  });
  ws.close();

  if (errors.length > 0) return { ok: false, detail: `errors: ${errors.join(', ')}` };
  if (received.length === 0) return { ok: false, detail: 'received nothing after reconnecting' };
  for (let i = 0; i < received.length; i++) {
    if (received[i]! <= sinceSeq) return { ok: false, detail: `received seq ${received[i]} <= since ${sinceSeq}` };
    if (i > 0 && received[i]! <= received[i - 1]!) {
      return { ok: false, detail: `out of order after reconnect: ${received[i - 1]} then ${received[i]}` };
    }
  }
  return { ok: true, detail: `received ${received.length} balls, seq ${received[0]}..${received[received.length - 1]}, all after since=${sinceSeq}, in order` };
}

async function main() {
  const { baseUrl, matchId, seconds, clientCount } = parseArgs(process.argv.slice(2));
  const wsBase = toWsBase(baseUrl);
  const wsUrl = `${wsBase}/ws?matchId=${matchId}`;

  console.log(`live-check: ${clientCount} clients -> ${wsUrl}, watching for ${seconds}s`);

  const health = await fetchHealth(baseUrl);
  if (health?.region) {
    console.log(`app region: ${health.region.app ?? 'unknown (no RAILWAY_REPLICA_REGION/RAILWAY_REGION set)'}`);
    console.log(`database host: ${health.region.databaseHost ?? 'unknown'} (Railway provisions the database in the same project/region as the app by default)`);
  } else {
    console.log('region: unavailable (GET /api/health did not return a region block)');
  }

  const opened = Array.from({ length: clientCount }, (_, i) => openClient(wsUrl, i));
  await Promise.all(opened.map((o) => o.ready));
  console.log('All clients connected. Watching...');

  await new Promise((resolve) => setTimeout(resolve, seconds * 1000));

  for (const { ws } of opened) ws.close();
  const results = opened.map((o) => o.result);

  const connectionErrors = results.flatMap((r) => r.errors.map((e) => `client ${r.index}: ${e}`));
  const { missing, repeated, outOfOrder, slowestDeliveryMs, medianDeliveryMs, p95DeliveryMs, slowestBall, clockOffsetMs } = analyze(results);

  const totalReceived = results.reduce((sum, r) => sum + r.receipts.length, 0);
  const lastSeqSeen = Math.max(0, ...results.flatMap((r) => r.receipts.map((b) => b.seq)));

  console.log('\n=== live-check report ===');
  console.log(`clients: ${clientCount}, duration: ${seconds}s, matchId: ${matchId}`);
  console.log(`total ball deliveries observed: ${totalReceived} (highest seq seen: ${lastSeqSeen})`);
  console.log(`assumed clock offset vs. server: ${clockOffsetMs.toFixed(1)}ms`);
  console.log(`delivery time (clock-skew adjusted): median ${medianDeliveryMs.toFixed(1)}ms, p95 ${p95DeliveryMs.toFixed(1)}ms, slowest ${slowestDeliveryMs.toFixed(1)}ms`);
  console.log(`slowest ball: ${slowestBall}`);
  console.log(`connection errors: ${connectionErrors.length}`);
  connectionErrors.slice(0, 10).forEach((m) => console.log(`  ${m}`));
  console.log(`missing: ${missing.length}`);
  missing.slice(0, 10).forEach((m) => console.log(`  ${m}`));
  console.log(`repeated: ${repeated.length}`);
  repeated.slice(0, 10).forEach((m) => console.log(`  ${m}`));
  console.log(`out of order: ${outOfOrder.length}`);
  outOfOrder.slice(0, 10).forEach((m) => console.log(`  ${m}`));

  const reconnectSince = Math.max(0, lastSeqSeen - 5);
  console.log(`\nTesting reconnect with since=${reconnectSince}...`);
  const reconnect = await testReconnect(wsUrl, reconnectSince);
  console.log(reconnect.ok ? `reconnect OK: ${reconnect.detail}` : `reconnect FAILED: ${reconnect.detail}`);

  const anomalyCount = connectionErrors.length + missing.length + repeated.length + outOfOrder.length;
  const passed = anomalyCount === 0 && reconnect.ok;
  console.log(`\nRESULT: ${passed ? 'PASS' : 'FAIL'}`);
  process.exit(passed ? 0 : 1);
}

main().catch((err) => {
  console.error('live-check crashed:', err);
  process.exit(1);
});
