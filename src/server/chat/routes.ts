import type { FastifyInstance } from 'fastify';
import { and, desc, eq } from 'drizzle-orm';
import { CHAT_MAX_LENGTH, CHAT_REFUSED, type ChatMessage } from '../../shared/chat.js';
import type { Db } from '../db/client.js';
import { chat, matches, users } from '../db/schema.js';
import type { WsHub } from '../ws/hub.js';
import type { Moderator } from './moderation.js';
import { createRateLimiter } from './rate-limit.js';

const LATEST = 50;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Trimmed, with control characters and text-direction overrides removed; null if that leaves nothing to read or too much. */
export function cleanText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.replace(/\p{Cc}+/gu, ' ').replace(/[\u202a-\u202e\u2066-\u2069]/g, '').trim();
  if (text.replace(/[\s\p{Cf}]/gu, '') === '' || text.length > CHAT_MAX_LENGTH) return null;
  return text;
}

export function registerChatRoutes(app: FastifyInstance, opts: { db: Db; hub: WsHub; moderate: Moderator }) {
  const { db, hub, moderate } = opts;
  const allow = createRateLimiter(5, 10_000);

  async function matchExists(id: string): Promise<boolean> {
    const [row] = await db.select({ id: matches.id }).from(matches).where(eq(matches.id, id));
    return row !== undefined;
  }

  app.post<{ Params: { id: string }; Body: { text?: unknown } | null }>(
    '/api/matches/:id/chat',
    { preHandler: app.authenticate },
    async (request, reply) => {
      const matchId = request.params.id;
      const text = cleanText(request.body?.text);
      if (text === null) return reply.code(400).send({ error: `Write a message of 1 to ${CHAT_MAX_LENGTH} characters` });
      if (!(await matchExists(matchId))) return reply.code(404).send({ error: 'Match not found' });

      // Counted before moderation, so refused messages use it up too.
      const { sub: userId, name } = request.user;
      if (!allow(userId)) return reply.code(429).send({ error: 'Up to 5 messages every 10 seconds. Wait a moment.' });

      if (await moderate(text)) return reply.code(422).send({ error: CHAT_REFUSED });

      // Save first, then send.
      const [saved] = await db.insert(chat).values({ matchId, userId, text }).returning({ id: chat.id, createdAt: chat.createdAt });
      const message: ChatMessage = { type: 'chat', id: saved!.id, userId, name, text, ts: saved!.createdAt.toISOString() };
      hub.broadcastChat(matchId, message);
      return reply.code(201).send(message);
    },
  );

  app.delete<{ Params: { id: string; messageId: string } }>(
    '/api/matches/:id/chat/:messageId',
    { preHandler: app.requireAdmin },
    async (request, reply) => {
      const { id: matchId, messageId } = request.params;
      const deleted = UUID.test(messageId)
        ? await db.delete(chat).where(and(eq(chat.matchId, matchId), eq(chat.id, messageId))).returning({ id: chat.id })
        : [];
      if (deleted.length === 0) return reply.code(404).send({ error: 'Message not found' });
      hub.broadcastChatDeleted(matchId, { type: 'chat_deleted', id: deleted[0]!.id });
      return { deleted: 1 };
    },
  );

  // Everything one fan wrote in this match. userId is required, so a
  // mistyped request can't empty the whole chat.
  app.delete<{ Params: { id: string }; Querystring: { userId?: string } }>(
    '/api/matches/:id/chat',
    { preHandler: app.requireAdmin },
    async (request, reply) => {
      const matchId = request.params.id;
      const { userId } = request.query;
      if (typeof userId !== 'string' || !UUID.test(userId)) return reply.code(400).send({ error: 'userId is required' });
      if (!(await matchExists(matchId))) return reply.code(404).send({ error: 'Match not found' });
      const deleted = await db.delete(chat).where(and(eq(chat.matchId, matchId), eq(chat.userId, userId))).returning({ userId: chat.userId });
      if (deleted[0]) hub.broadcastChatDeleted(matchId, { type: 'chat_deleted', userId: deleted[0].userId });
      return { deleted: deleted.length };
    },
  );

  // The latest 50, oldest first. Open to guests.
  app.get<{ Params: { id: string } }>('/api/matches/:id/chat', async (request, reply) => {
    const matchId = request.params.id;
    if (!(await matchExists(matchId))) return reply.code(404).send({ error: 'Match not found' });
    const rows = await db
      .select({ id: chat.id, userId: chat.userId, name: users.name, text: chat.text, createdAt: chat.createdAt })
      .from(chat)
      .innerJoin(users, eq(users.id, chat.userId))
      .where(eq(chat.matchId, matchId))
      .orderBy(desc(chat.createdAt), desc(chat.id))
      .limit(LATEST);
    const messages: ChatMessage[] = rows
      .reverse()
      .map(({ createdAt, ...row }) => ({ type: 'chat', ...row, ts: createdAt.toISOString() }));
    return { messages };
  });
}
