import { and, eq, lt } from 'drizzle-orm';
import * as webPush from 'web-push';
import type { Db } from '../db/client.js';
import { pushSubscriptions } from '../db/schema.js';
import type { OnBallSent } from '../simulator/bowl.js';
import type { PushKeys } from './keys.js';
import type { PushTarget } from './subscription.js';
import { alertKind, alertPayload } from './text.js';

/** An alert older than this is no longer news: it isn't sent, and the push service drops it if the phone was off. */
export const ALERT_LIFE_MS = 60_000;
const TIME_LIMIT_MS = 5_000;
const AT_ONCE = 20;

/** Resolves once the push service took it; otherwise throws, with `statusCode` if it answered. */
export type SendPush = (to: PushTarget, payload: string, opts: { ttlSeconds: number; topic: string }) => Promise<void>;

export function createPushSender(keys: PushKeys): SendPush {
  return async ({ endpoint, p256dh, auth }, payload, { ttlSeconds, topic }) => {
    await webPush.sendNotification({ endpoint, keys: { p256dh, auth } }, payload, {
      vapidDetails: keys,
      TTL: ttlSeconds,
      topic,
      urgency: 'high',
      timeout: TIME_LIMIT_MS,
    });
  };
}

/**
 * Alerts for a wicket or a six, after the ball is saved and sent. Runs once
 * per ball bowled, so a replayed ball never gets here. Nothing waits for it,
 * nothing is retried, and it never throws.
 */
export function createAlerts(opts: { db: Db; send: SendPush; now?: () => number; atOnce?: number; timeLimitMs?: number }): OnBallSent {
  const { db, send } = opts;
  const now = opts.now ?? Date.now;
  const atOnce = opts.atOnce ?? AT_ONCE;
  const cleanedRound = new Map<string, number>();

  // Shared by all alerts, so a slow push service can't pile up connections.
  let busy = 0;
  const waiting: (() => void)[] = [];
  async function withSlot(task: () => Promise<void>): Promise<void> {
    if (busy >= atOnce) await new Promise<void>((resolve) => waiting.push(resolve));
    else busy++;
    try {
      await task();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else busy--;
    }
  }

  // Encrypting an alert keeps the server busy for about a millisecond, so it
  // does one at a time and gets to anything else, like a ball, in between.
  let turns = Promise.resolve();
  const myTurn = () => (turns = turns.then(() => new Promise((resolve) => setImmediate(resolve))));

  return async (sent) => {
    const { matchId, ball } = sent;
    try {
      // Alerts are for one match only, so the last one's go with the new one's first ball.
      if (cleanedRound.get(matchId) !== ball.round) {
        cleanedRound.set(matchId, ball.round);
        await db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.matchId, matchId), lt(pushSubscriptions.round, ball.round)));
      }

      const kind = alertKind(sent);
      if (!kind) return;
      const targets = await db
        .select({ id: pushSubscriptions.id, endpoint: pushSubscriptions.endpoint, p256dh: pushSubscriptions.p256dh, auth: pushSubscriptions.auth })
        .from(pushSubscriptions)
        .where(and(eq(pushSubscriptions.matchId, matchId), eq(pushSubscriptions.round, ball.round), eq(pushSubscriptions[kind], true)));
      if (targets.length === 0) return;

      const alert = alertPayload(sent);
      const payload = JSON.stringify(alert);
      const problems = new Map<string, number>();
      await Promise.all(
        targets.map(({ id, ...target }) =>
          withSlot(async () => {
            await myTurn();
            const lifeLeft = ball.createdAt.getTime() + ALERT_LIFE_MS - now();
            if (lifeLeft < 1_000) return;
            try {
              await withTimeLimit(send(target, payload, { ttlSeconds: Math.floor(lifeLeft / 1000), topic: alert.tag }), opts.timeLimitMs ?? TIME_LIMIT_MS);
            } catch (err) {
              const status = (err as { statusCode?: number }).statusCode;
              const problem = status ? `answer ${status}` : 'no answer';
              problems.set(problem, (problems.get(problem) ?? 0) + 1);
              // Gone for good: turned off, or the browser was removed.
              if (status === 404 || status === 410) await db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.id, id), eq(pushSubscriptions.endpoint, target.endpoint)));
            }
          }),
        ),
      );
      if (problems.size > 0) {
        // eslint-disable-next-line no-console
        console.warn(`[alerts] ball ${ball.seq}: ${targets.length} to send; ${[...problems].map(([what, n]) => `${n} ${what}`).join(', ')}`);
      }
    } catch (err) {
      // eslint-disable-next-line no-console
      console.warn(`[alerts] ball ${ball.seq}: ${err instanceof Error ? err.message : 'failed'}`);
    }
  };
}

async function withTimeLimit(work: Promise<void>, ms: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([work, new Promise((_, reject) => (timer = setTimeout(() => reject(new Error('too slow')), ms)))]);
  } finally {
    clearTimeout(timer);
  }
}
