import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/server/app.js';
import { createModerator } from '../src/server/chat/moderation.js';
import { eq } from 'drizzle-orm';
import { chat, users } from '../src/server/db/schema.js';
import { bowlNextBall, ensureMatchRow } from '../src/server/simulator/bowl.js';
import { WsHub } from '../src/server/ws/hub.js';
import { getTestDb, truncateAll } from './setup/db.js';
import { FakeSocket } from './fixtures/fake-socket.js';
import { testConfig } from './fixtures/roster.js';

const MATCH = 'chat-match';
const REFUSED = 'Not sent. This reads as abuse. Go after the shot, not the player.';

describe('chat routes', () => {
  const { db, close } = getTestDb();
  const config = testConfig(20);
  const ai = vi.fn(async (_texts: string[]): Promise<boolean[] | null> => [false]);
  let hub: WsHub;
  let app: FastifyInstance;

  beforeAll(async () => {
    hub = new WsHub(async () => []);
    app = await buildApp({ db, hub, jwtSecret: 'test-secret', moderate: createModerator((texts) => ai(texts)) });
  });
  afterAll(async () => {
    await app.close();
    await close();
  });
  beforeEach(async () => {
    await truncateAll(db);
    await ensureMatchRow(db, MATCH, config);
    ai.mockReset().mockResolvedValue([false]);
  });

  async function fan(name: string): Promise<string> {
    const res = await app.inject({ method: 'POST', url: '/api/auth/signup', payload: { email: `${name}@secret-mail.test`, password: 'hunter22', name } });
    return res.json().token;
  }
  const post = (token: string | null, payload: unknown, match = MATCH) =>
    app.inject({ method: 'POST', url: `/api/matches/${match}/chat`, headers: token ? { authorization: `Bearer ${token}` } : {}, payload: payload as object });
  const list = async () => (await app.inject({ url: `/api/matches/${MATCH}/chat` })).json().messages as { text: string; name: string }[];
  async function watch() {
    const socket = new FakeSocket();
    await hub.handleConnection(socket as any, MATCH, undefined);
    return socket;
  }

  it('saves a message, sends it to everyone, and lists it for guests -- with no email anywhere', async () => {
    const token = await fan('Meera');
    const socket = await watch();
    const res = await post(token, { text: '  still our game  ' });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({ type: 'chat', id: expect.any(String), userId: expect.any(String), name: 'Meera', text: 'still our game', ts: expect.any(String) });
    expect(socket.received.map((m) => JSON.parse(m))).toEqual([res.json()]);
    const listed = await app.inject({ url: `/api/matches/${MATCH}/chat` });
    expect(listed.json()).toEqual({ messages: [res.json()] });
    expect(res.body + listed.body + socket.received.join()).not.toContain('secret-mail');
  });

  it('401 without a login, 404 for an unknown match', async () => {
    expect((await post(null, { text: 'hi' })).statusCode).toBe(401);
    expect((await post(await fan('A'), { text: 'hi' }, 'nope')).statusCode).toBe(404);
    expect((await app.inject({ url: '/api/matches/nope/chat' })).statusCode).toBe(404);
  });

  it('400 for empty, invisible, too long or not text; 300 characters is fine', async () => {
    const token = await fan('A');
    for (const text of ['', '   ', '\u200b\u200d', '\u0000', 'x'.repeat(301), 5, null, undefined]) {
      expect((await post(token, { text })).statusCode, JSON.stringify(text)).toBe(400);
    }
    expect((await app.inject({ method: 'POST', url: `/api/matches/${MATCH}/chat`, headers: { authorization: `Bearer ${token}` } })).statusCode).toBe(400);
    expect((await post(token, { text: 'x'.repeat(300) })).statusCode).toBe(201);
    expect((await post(token, { text: 'a\u0000b' })).json().text).toBe('a b');
  });

  it('422 for abuse from the word list or the AI: not saved, not sent', async () => {
    const token = await fan('A');
    const socket = await watch();
    const byList = await post(token, { text: 'you are an idiot' });
    expect([byList.statusCode, byList.json()]).toEqual([422, { error: REFUSED }]);
    expect(ai).not.toHaveBeenCalled();
    ai.mockResolvedValue([true]);
    expect((await post(token, { text: 'nobody would miss you' })).statusCode).toBe(422);
    expect(await db.select().from(chat)).toEqual([]);
    expect(socket.received).toEqual([]);
  });

  it('with the AI down, the word list still decides', async () => {
    const token = await fan('A');
    ai.mockResolvedValue(null);
    expect((await post(token, { text: 'you are an idiot' })).statusCode).toBe(422);
    expect((await post(token, { text: 'What an idiotic shot' })).statusCode).toBe(201);
  });

  it('429 on the 6th message within 10 seconds, counting refused ones, even all at once', async () => {
    const token = await fan('A');
    const other = await fan('B');
    expect((await post(token, { text: 'you are an idiot' })).statusCode).toBe(422);
    const codes = await Promise.all(['one', 'two', 'three', 'four', 'five'].map(async (text) => (await post(token, { text })).statusCode));
    expect(codes.sort()).toEqual([201, 201, 201, 201, 429]);
    expect((await post(token, { text: 'again' })).statusCode).toBe(429);
    expect((await post(other, { text: 'hello' })).statusCode).toBe(201);
  });

  it('lists the latest 50, oldest first', async () => {
    const { user } = (await app.inject({ method: 'POST', url: '/api/auth/signup', payload: { email: 'x@y.test', password: 'hunter22', name: 'X' } })).json();
    await db.insert(chat).values(Array.from({ length: 55 }, (_, i) => ({ matchId: MATCH, userId: user.id, text: `m${i}`, createdAt: new Date(1_700_000_000_000 + i * 1000) })));
    const texts = (await list()).map((m) => m.text);
    expect(texts).toHaveLength(50);
    expect([texts[0], texts[49]]).toEqual(['m5', 'm54']);
  });

  describe('deleting, admin only', () => {
    const del = (token: string | null, path: string) =>
      app.inject({ method: 'DELETE', url: `/api/matches/${path}`, headers: token ? { authorization: `Bearer ${token}` } : {} });
    async function admin() {
      await fan('Boss');
      await db.update(users).set({ role: 'admin' }).where(eq(users.name, 'Boss'));
      const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'boss@secret-mail.test', password: 'hunter22' } });
      return res.json().token as string;
    }

    it('401 for a guest and 403 for a fan, even for their own message', async () => {
      const token = await fan('A');
      const { id, userId } = (await post(token, { text: 'mine' })).json();
      for (const path of [`${MATCH}/chat/${id}`, `${MATCH}/chat?userId=${userId}`]) {
        expect((await del(null, path)).statusCode).toBe(401);
        expect((await del(token, path)).statusCode).toBe(403);
      }
      expect(await list()).toHaveLength(1);
    });

    it('deletes one message and tells open screens, even one far behind', async () => {
      const token = await fan('A');
      const { id } = (await post(token, { text: 'one' })).json();
      await post(token, { text: 'two' });
      const socket = await watch();
      (socket as unknown as { bufferedAmount: number }).bufferedAmount = 1_000_000;
      const boss = await admin();
      expect((await del(boss, `other/chat/${id}`)).statusCode).toBe(404);
      expect((await del(boss, `${MATCH}/chat/${id}`)).json()).toEqual({ deleted: 1 });
      expect(socket.received.map((m) => JSON.parse(m))).toEqual([{ type: 'chat_deleted', id }]);
      expect((await list()).map((m) => m.text)).toEqual(['two']);
      expect((await del(boss, `${MATCH}/chat/${id}`)).statusCode).toBe(404);
      expect((await del(boss, `${MATCH}/chat/nonsense`)).statusCode).toBe(404);
    });

    it('deletes everything from one fan and nobody else; never the whole chat by mistake', async () => {
      const [a, b] = [await fan('A'), await fan('B')];
      const { userId } = (await post(a, { text: 'a1' })).json();
      await post(a, { text: 'a2' });
      await post(b, { text: 'b1' });
      const socket = await watch();
      const boss = await admin();
      for (const query of ['', '?userId=', '?userId=x']) expect((await del(boss, `${MATCH}/chat${query}`)).statusCode).toBe(400);
      expect(await list()).toHaveLength(3);
      expect((await del(boss, `${MATCH}/chat?userId=${userId}`)).json()).toEqual({ deleted: 2 });
      expect(socket.received.map((m) => JSON.parse(m))).toEqual([{ type: 'chat_deleted', userId }]);
      expect((await list()).map((m) => m.text)).toEqual(['b1']);
    });
  });

  it('a flood of chat stuck on a slow AI holds up neither a ball nor its order', async () => {
    const tokens = await Promise.all(Array.from({ length: 12 }, (_, i) => fan(`F${i}`)));
    const socket = await watch();
    let release!: () => void;
    const slow = new Promise<void>((resolve) => (release = resolve));
    ai.mockImplementation(async () => (await slow, [false]));
    const flood = tokens.flatMap((token, f) => Array.from({ length: 5 }, (_, i) => post(token, { text: `flood ${f}-${i}` })));

    for (let i = 0; i < 5; i++) await bowlNextBall({ db, hub, matchId: MATCH, config });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(socket.received.map((m) => JSON.parse(m)).filter((m) => m.type === 'ball').map((m) => m.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(await list()).toEqual([]); // the chat really was still waiting

    release();
    expect((await Promise.all(flood)).every((r) => r.statusCode === 201)).toBe(true);
  });

  it('drops chat, never balls, for a client that has stopped reading', async () => {
    const token = await fan('A');
    const socket = await watch();
    (socket as unknown as { bufferedAmount: number }).bufferedAmount = 1_000_000;
    await post(token, { text: 'hello' });
    await bowlNextBall({ db, hub, matchId: MATCH, config });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(socket.received.map((m) => JSON.parse(m).type)).toEqual(['ball']);
  });
});
