import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDecipheriv, createECDH, createHmac, createPublicKey, verify } from 'node:crypto';
import { and, asc, eq, gt, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import * as webPush from 'web-push';
import { buildApp } from '../src/server/app.js';
import { balls, matches, pushSubscriptions } from '../src/server/db/schema.js';
import { pushKeysFromEnv } from '../src/server/push/keys.js';
import { MAX_DEVICES } from '../src/server/push/routes.js';
import { createAlerts, type SendPush } from '../src/server/push/send.js';
import { isPushAddress, readTarget } from '../src/server/push/subscription.js';
import { alertKind, alertPayload } from '../src/server/push/text.js';
import { bowlNextBall, ensureMatchRow, type OnBallSent, type SentBall } from '../src/server/simulator/bowl.js';
import { WsHub } from '../src/server/ws/hub.js';
import { JAIPUR, KOCHI } from '../src/shared/roster.js';
import { toBallMessage, type BallRow } from '../src/shared/types.js';
import { FakeSocket } from './fixtures/fake-socket.js';
import { getTestDb, truncateAll } from './setup/db.js';

const MATCH = 'demo';
const config = { oversLimit: 20, teamA: JAIPUR, teamB: KOCHI };
const keys = webPush.generateVAPIDKeys();
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** What a browser hands over, with real keys so it can be encrypted for. */
function browserSubscription(n: number | string) {
  const curve = createECDH('prime256v1');
  return { curve, subscription: { endpoint: `https://fcm.googleapis.com/fcm/send/device-${n}`, expirationTime: null, keys: { p256dh: curve.generateKeys().toString('base64url'), auth: Buffer.alloc(16, 7).toString('base64url') } } };
}

describe('push addresses', () => {
  it.each([
    'https://fcm.googleapis.com/fcm/send/abc:123',
    'https://updates.push.services.mozilla.com/wpush/v2/gAAA',
    'https://wns2-par02p.notify.windows.com/w/?token=BQY%2ba',
    'https://web.push.apple.com/QGpvbg',
  ])('takes %s', (url) => expect(isPushAddress(url)).toBe(true));

  it.each([
    'http://fcm.googleapis.com/fcm/send/abc',
    'https://fcm.googleapis.com:8443/x',
    'https://fcm.googleapis.com@evil.example/x',
    'https://user:pw@fcm.googleapis.com/x',
    'https://fcm.googleapis.com.evil.example/x',
    'https://evilfcm.googleapis.com/x',
    'https://storage.googleapis.com/x',
    'https://evilpush.apple.com/x',
    'https://notify.windows.com.evil.example/x',
    'https://notify.windows.com/x',
    'https://localhost/x',
    'https://127.0.0.1/x',
    'https://[::1]/x',
    'https://postgres.railway.internal/x',
    'https://169.254.169.254/latest',
    'https://fcm.googleapis.com\\@evil.example/x',
    ' https://fcm.googleapis.com/x',
    `https://fcm.googleapis.com/${'a'.repeat(2_000)}`,
    'nonsense',
    '',
    null,
    { toString: () => 'https://fcm.googleapis.com/x' },
  ])('refuses %s', (url) => expect(isPushAddress(url)).toBe(false));

  it('needs both keys, at the right length', () => {
    const { subscription } = browserSubscription(1);
    expect(readTarget(subscription)).toEqual({ endpoint: subscription.endpoint, ...subscription.keys });
    for (const bad of [null, 'x', {}, { endpoint: subscription.endpoint }, { ...subscription, keys: null }, { ...subscription, keys: { ...subscription.keys, auth: 'AAAA' } }, { ...subscription, keys: { ...subscription.keys, p256dh: '!!' } }]) expect(readTarget(bad)).toBeNull();
  });
});

describe('push keys', () => {
  const quiet = (env: Record<string, string>) => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const result = pushKeysFromEnv(env);
    const said = log.mock.calls.flat().join(' ');
    log.mockRestore();
    for (const secret of [keys.privateKey, env.VAPID_PRIVATE_KEY]) if (secret) expect(said).not.toContain(secret);
    return result;
  };
  it('are used only as a complete, matching pair, and never logged', () => {
    const env = { VAPID_PUBLIC_KEY: keys.publicKey, VAPID_PRIVATE_KEY: keys.privateKey };
    expect(quiet(env)).toMatchObject(keys);
    expect(quiet({})).toBeNull();
    expect(quiet({ VAPID_PUBLIC_KEY: keys.publicKey })).toBeNull();
    expect(quiet({ VAPID_PRIVATE_KEY: keys.privateKey })).toBeNull();
    expect(quiet({ ...env, VAPID_PUBLIC_KEY: webPush.generateVAPIDKeys().publicKey })).toBeNull();
    expect(quiet({ VAPID_PUBLIC_KEY: keys.privateKey, VAPID_PRIVATE_KEY: keys.publicKey })).toBeNull();
    expect(quiet({ ...env, VAPID_PRIVATE_KEY: 'change me' })).toBeNull();
    expect(quiet({ ...env, VAPID_SUBJECT: 'someone' })).toBeNull();
  });
});

describe('alert text', () => {
  const ball = (seq: number, over: Partial<BallRow> = {}) => ({ seq, isLegal: true, batterRuns: 0, extraRuns: 0, isWicket: false, wicketType: null, dismissedPlayer: null, batsman: 'R. Shah', bowler: 'B. Nambiar', ...over }) as BallRow;
  const sentFor = (last: Partial<BallRow>) => {
    // 6.2 overs, 52/1, then this ball
    const before = Array.from({ length: 38 }, (_, i) => ball(i + 1, i < 13 ? { batterRuns: 4 } : i === 20 ? { isWicket: true } : {}));
    const now = ball(39, last);
    return { matchId: MATCH, ball: now, battingTeam: 'Jaipur', inningsBalls: [...before, now] };
  };
  const read = (last: Partial<BallRow>) => {
    const { title, body } = alertPayload(sentFor(last));
    return `${title} ${body}`;
  };
  it('reads as asked, for every way of getting out', () => {
    const out = { isWicket: true, dismissedPlayer: 'R. Shah' };
    expect(read({ ...out, wicketType: 'bowled' })).toBe('WICKET! R. Shah b Nambiar. Jaipur 52/2 (6.3)');
    expect(read({ ...out, wicketType: 'lbw' })).toBe('WICKET! R. Shah lbw b Nambiar. Jaipur 52/2 (6.3)');
    expect(read({ ...out, wicketType: 'caught' })).toBe('WICKET! R. Shah caught off Nambiar. Jaipur 52/2 (6.3)');
    expect(read({ ...out, wicketType: 'stumped' })).toBe('WICKET! R. Shah stumped off Nambiar. Jaipur 52/2 (6.3)');
    expect(read({ ...out, wicketType: 'run_out', dismissedPlayer: 'A. Verma' })).toBe('WICKET! A. Verma run out. Jaipur 52/2 (6.3)');
    expect(read({ batterRuns: 6 })).toBe('SIX! R. Shah off Nambiar. Jaipur 58/1 (6.3)');
  });
  it('is only for wickets and sixes', () => {
    expect(alertKind(sentFor({ isWicket: true }))).toBe('wickets');
    expect(alertKind(sentFor({ batterRuns: 6 }))).toBe('sixes');
    for (const other of [{}, { batterRuns: 4 }, { extraRuns: 6, isLegal: false }]) expect(alertKind(sentFor(other))).toBeNull();
  });
});

describe('alerts', () => {
  const { db, close } = getTestDb();
  let hub: WsHub;
  let app: FastifyInstance;
  let fan: string;
  let fanId: string;
  let other: string;

  const start = (pushPublicKey: string | null) => buildApp({ db, hub, jwtSecret: 'push-secret', matchConfigs: new Map([[MATCH, config]]), pushPublicKey });
  beforeAll(async () => {
    hub = new WsHub(
      async (matchId, since) => (await db.select().from(balls).where(and(eq(balls.matchId, matchId), gt(balls.seq, since))).orderBy(asc(balls.seq))).map((row) => toBallMessage(row as unknown as BallRow)),
      async (matchId) => (await db.select({ max: sql<number>`coalesce(max(${balls.seq}), 0)::int` }).from(balls).where(eq(balls.matchId, matchId)))[0]?.max ?? 0,
    );
  });
  afterAll(close);
  beforeEach(async () => {
    await app?.close();
    app = await start(keys.publicKey);
    await truncateAll(db);
    await ensureMatchRow(db, MATCH, config);
    const signup = async (name: string) => (await app.inject({ method: 'POST', url: '/api/auth/signup', payload: { email: `${name}@example.com`, password: 'password1', name } })).json();
    const first = await signup('fan');
    [fan, fanId, other] = [first.token, first.user.id, (await signup('other')).token];
    return () => app.close();
  });

  const call = (method: 'PUT' | 'POST' | 'DELETE', token: string | null, payload: object, path = '', match = MATCH) => app.inject({ method, url: `/api/matches/${match}/alerts${path}`, payload, headers: token ? { authorization: `Bearer ${token}` } : {} });
  const turnOn = (n: number | string, choices = { wickets: true, sixes: false }, token = fan) => call('PUT', token, { subscription: browserSubscription(n).subscription, ...choices });
  const saved = () => db.select().from(pushSubscriptions).orderBy(asc(pushSubscriptions.endpoint));
  const device = (n: number | string) => browserSubscription(n).subscription.endpoint;

  /** Bowls real balls: 'W' a wicket, 6 a six, 1 a single. */
  async function bowl(kind: 'W' | 6 | 1, onBallSent?: OnBallSent) {
    const random = vi.spyOn(Math, 'random').mockReturnValue(VALUES[kind]);
    await bowlNextBall({ db, hub, matchId: MATCH, config, onBallSent });
    random.mockRestore();
  }
  // Found once from the real odds, so a change to them can't silently break these tests.
  const VALUES = { W: NaN, 6: NaN, 1: NaN };
  beforeAll(async () => {
    const { decideOutcome } = await import('../src/shared/reducer.js');
    for (let i = 0; i < 1000; i++) {
      const v = i / 1000;
      const o = decideOutcome(() => v);
      if (o.isWicket) VALUES.W = v;
      else if (o.batterRuns === 6) VALUES[6] = v;
      else if (o.batterRuns === 1) VALUES[1] = v;
    }
  });

  /** An alert sender that writes down what it was asked to send. */
  function recorder(act: (endpoint: string) => Promise<void> = async () => {}) {
    const sent: { endpoint: string; title: string; body: string; ttl: number; topic: string }[] = [];
    const send: SendPush = async ({ endpoint }, payload, { ttlSeconds, topic }) => {
      sent.push({ endpoint, ...JSON.parse(payload), ttl: ttlSeconds, topic });
      await act(endpoint);
    };
    return { sent, send };
  }
  /** Like the server's, but lets the test wait for it. */
  function tracked(alerts: OnBallSent) {
    let last: Promise<void> = Promise.resolve();
    const onBallSent: OnBallSent = (s: SentBall) => (last = alerts(s));
    return { onBallSent, done: () => last };
  }

  it('are off without keys: no button, nothing saved, and balls go on', async () => {
    await app.close();
    app = await start(null);
    expect((await app.inject('/api/push/key')).json()).toEqual({ publicKey: null });
    expect((await turnOn(1)).statusCode).toBe(503);
    await bowl('W');
    expect(await saved()).toHaveLength(0);
  });

  it('need a login and a real push address, and at least one choice', async () => {
    const { subscription } = browserSubscription(1);
    expect((await app.inject('/api/push/key')).json()).toEqual({ publicKey: keys.publicKey });
    for (const [method, path] of [['PUT', ''], ['POST', '/status'], ['DELETE', '']] as const) expect((await call(method, null, { subscription, endpoint: subscription.endpoint, wickets: true, sixes: true }, path)).statusCode).toBe(401);
    expect((await call('PUT', fan, { subscription: { ...subscription, endpoint: 'https://postgres.railway.internal/' }, wickets: true, sixes: true })).statusCode).toBe(400);
    expect((await turnOn(1, { wickets: false, sixes: false })).statusCode).toBe(400);
    expect((await call('PUT', fan, { subscription, wickets: 'yes', sixes: true })).statusCode).toBe(400);
    expect((await call('PUT', fan, { subscription, wickets: true, sixes: true }, '', 'nope')).statusCode).toBe(404);
    expect(await saved()).toHaveLength(0);
  });

  it('are saved, changed, read back and turned off, only by their own fan', async () => {
    expect((await turnOn(1)).json()).toEqual({ round: 0, wickets: true, sixes: false });
    expect((await turnOn(1, { wickets: true, sixes: true })).json()).toEqual({ round: 0, wickets: true, sixes: true });
    expect(await saved()).toHaveLength(1);
    const status = async (token: string) => (await call('POST', token, { endpoint: device(1) }, '/status')).json().alerts;
    expect(await status(fan)).toEqual({ round: 0, wickets: true, sixes: true });
    expect(await status(other)).toBeNull();
    expect((await call('DELETE', other, { endpoint: device(1) })).json()).toEqual({ deleted: 0 });
    expect((await call('DELETE', fan, { endpoint: device(1) })).json()).toEqual({ deleted: 1 });
    expect(await status(fan)).toBeNull();
    const { sent, send } = recorder();
    await bowl('W', createAlerts({ db, send }));
    await wait(100);
    expect(sent).toHaveLength(0);
  });

  it(`are limited to ${MAX_DEVICES} browsers for each fan, even when asked at the same moment`, async () => {
    const answers = await Promise.all(Array.from({ length: MAX_DEVICES + 3 }, (_, i) => turnOn(i)));
    expect(answers.filter((r) => r.statusCode === 200)).toHaveLength(MAX_DEVICES);
    expect(answers.filter((r) => r.statusCode === 409)).toHaveLength(3);
    expect(await saved()).toHaveLength(MAX_DEVICES);
    expect((await turnOn((await saved())[0]!.endpoint.split('-').pop()!)).statusCode).toBe(200); // changing one still works
    expect((await turnOn('theirs', undefined, other)).statusCode).toBe(200);
  });

  it('go to whoever chose them, and only for wickets and sixes', async () => {
    await turnOn('w', { wickets: true, sixes: false });
    await turnOn('s', { wickets: false, sixes: true }, other);
    const { sent, send } = recorder();
    const { onBallSent, done } = tracked(createAlerts({ db, send }));
    for (const kind of [1, 'W', 6] as const) {
      await bowl(kind, onBallSent);
      await done();
    }
    expect(sent.map((s) => [s.endpoint, s.title])).toEqual([[device('w'), 'WICKET!'], [device('s'), 'SIX!']]);
    expect(sent[0]!.body).toMatch(/^R\. Shah|^A\. Verma/);
    expect(sent[0]!.body).toContain('. Jaipur 1/1 (0.2)');
    expect(sent[1]!.body).toContain('. Jaipur 7/1 (0.3)');
    expect(sent[0]!.ttl).toBeGreaterThan(50);
    expect(sent[0]!.ttl).toBeLessThanOrEqual(60);
    expect(sent[0]!.topic).toBe('krikbuzz-demo');
  });

  it('are never sent for a replayed ball', async () => {
    await turnOn(1);
    const { sent, send } = recorder();
    const { onBallSent, done } = tracked(createAlerts({ db, send }));
    await bowl('W', onBallSent);
    await done();
    expect(sent).toHaveLength(1);
    for (let i = 0; i < 3; i++) {
      const socket = new FakeSocket();
      await hub.handleConnection(socket as any, MATCH, 0);
      expect(socket.receivedSeqs()).toEqual([1]);
      await app.inject(`/api/matches/${MATCH}/balls?since=0`);
    }
    await wait(100);
    expect(sent).toHaveLength(1);
  });

  it('stop with the match, and its last wicket still counts', async () => {
    await turnOn(1);
    const { sent, send } = recorder();
    const { onBallSent, done } = tracked(createAlerts({ db, send }));
    for (let i = 0; i < 20; i++) {
      await bowl('W', onBallSent); // ten out, twice
      await done();
    }
    expect(sent).toHaveLength(20);
    expect((await db.select().from(matches))[0]!.round).toBe(1);
    expect((await call('POST', fan, { endpoint: device(1) }, '/status')).json()).toEqual({ alerts: null }); // over, before a ball of the next match
    await bowl('W', onBallSent);
    await done();
    expect(sent).toHaveLength(20);
    expect(await saved()).toHaveLength(0);
    expect((await turnOn(1)).json().round).toBe(1);
  }, 30_000);

  it('turned on between two matches are for the next one, and are not deleted with the old', async () => {
    for (let i = 0; i < 20; i++) await bowl('W');
    expect((await turnOn(1)).json().round).toBe(1);
    const { sent, send } = recorder();
    const { onBallSent, done } = tracked(createAlerts({ db, send }));
    await bowl('W', onBallSent);
    await done();
    expect(sent).toHaveLength(1);
  }, 30_000);

  it('forget a browser the push service says is gone, and only that one', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const n of ['ok', 404, 410, 429, 500, 'down']) await turnOn(n, undefined, n === 'down' ? other : fan).then((r) => expect(r.statusCode === 200).toBe(true));
    const { send } = recorder(async (endpoint) => {
      const code = Number(endpoint.split('-').pop());
      if (code) throw Object.assign(new Error('refused'), { statusCode: code });
      if (endpoint.endsWith('down')) throw new Error(`connect ECONNREFUSED ${endpoint}`);
    });
    const { onBallSent, done } = tracked(createAlerts({ db, send }));
    await bowl('W', onBallSent);
    await done();
    expect((await saved()).map((s) => s.endpoint)).toEqual([device(429), device(500), device('down'), device('ok')].sort());
    const said = warn.mock.calls.flat().join(' ');
    expect(said).toContain('1 answer 410');
    expect(said).not.toContain('device-'); // private addresses stay out of the log
    warn.mockRestore();
  });

  it('are dropped once a minute old', async () => {
    await turnOn(1);
    const { sent, send } = recorder();
    const late = tracked(createAlerts({ db, send, now: () => Date.now() + 61_000 }));
    await bowl('W', late.onBallSent);
    await late.done();
    expect(sent).toHaveLength(0);
  });

  it('never hold up a ball, even when every push service hangs or the database fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (let n = 0; n < 3; n++) await turnOn(n);
    const { sent, send } = recorder(() => new Promise(() => {}));
    const { onBallSent, done } = tracked(createAlerts({ db, send, atOnce: 2, timeLimitMs: 400 }));
    const socket = new FakeSocket();
    await hub.handleConnection(socket as any, MATCH, 0);
    for (let i = 1; i <= 5; i++) {
      await bowl('W', onBallSent);
      await vi.waitFor(() => expect(socket.receivedSeqs()).toHaveLength(i), { timeout: 200 });
    }
    expect(sent.length).toBeLessThanOrEqual(4); // two at once, however many are waiting
    await done(); // given up on, one after another
    expect(sent).toHaveLength(15);

    const broken = createAlerts({ db: new Proxy({} as typeof db, { get: () => () => { throw new Error('no database'); } }), send });
    await bowl('W', broken);
    // The over's end also sends the leaderboard, which has no seq.
    expect(socket.receivedSeqs().filter(Boolean)).toEqual([1, 2, 3, 4, 5, 6]);
    warn.mockRestore();
  });

  it('are encrypted so that only the fan’s browser can read them, and signed with our key', () => {
    const { curve, subscription } = browserSubscription(1);
    const payload = JSON.stringify({ title: 'WICKET!', body: 'R. Shah b Nambiar. Jaipur 52/2 (6.3)' });
    const request = webPush.generateRequestDetails(subscription, payload, { vapidDetails: { subject: 'https://example.com', ...keys }, TTL: 60, topic: 'krikbuzz-demo', urgency: 'high' });
    const headers = request.headers as unknown as Record<string, string | number>;
    expect(headers).toMatchObject({ TTL: 60, Topic: 'krikbuzz-demo', Urgency: 'high' });

    // RFC 8291, from the browser's side.
    const body = request.body!;
    const [salt, idLength] = [body.subarray(0, 16), body[20]!];
    const serverKey = body.subarray(21, 21 + idLength);
    const hmac = (key: Buffer, data: Buffer) => createHmac('sha256', key).update(data).digest();
    const one = Buffer.from([1]);
    const info = Buffer.concat([Buffer.from('WebPush: info\0'), curve.getPublicKey(), serverKey, one]);
    const prk = hmac(salt, hmac(hmac(Buffer.from(subscription.keys.auth, 'base64url'), curve.computeSecret(serverKey)), info));
    const key = hmac(prk, Buffer.concat([Buffer.from('Content-Encoding: aes128gcm\0'), one])).subarray(0, 16);
    const nonce = hmac(prk, Buffer.concat([Buffer.from('Content-Encoding: nonce\0'), one])).subarray(0, 12);
    const secret = body.subarray(21 + idLength);
    const open = createDecipheriv('aes-128-gcm', key, nonce).setAuthTag(secret.subarray(-16));
    const plain = Buffer.concat([open.update(secret.subarray(0, -16)), open.final()]);
    expect(plain.subarray(0, plain.lastIndexOf(2)).toString()).toBe(payload);

    const jwt = /t=([^,]+)/.exec(String(headers.Authorization))![1]!;
    const [head, claims, signature] = jwt.split('.') as [string, string, string];
    expect(JSON.parse(Buffer.from(claims, 'base64url').toString()).aud).toBe('https://fcm.googleapis.com');
    const publicKey = Buffer.from(keys.publicKey, 'base64url');
    const jwk = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: publicKey.subarray(1, 33).toString('base64url'), y: publicKey.subarray(33).toString('base64url') } });
    expect(verify('sha256', Buffer.from(`${head}.${claims}`), { key: jwk, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url'))).toBe(true);
  });
  it('knows whose they are', async () => {
    await turnOn(1);
    expect((await saved())[0]!.userId).toBe(fanId);
    await turnOn(1, undefined, other); // the same browser, now used by someone else
    expect(await saved()).toHaveLength(1);
    expect((await saved())[0]!.userId).not.toBe(fanId);
  });
});
