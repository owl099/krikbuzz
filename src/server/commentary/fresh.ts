import { and, eq, lt, sql } from 'drizzle-orm';
import type { CommentaryMessage } from '../../shared/types.js';
import { computeScorecard } from '../../shared/scorecard.js';
import { createGemini, GeminiHttpError, type AskGemini } from '../ai/gemini.js';
import type { Db } from '../db/client.js';
import { balls, geminiRequests } from '../db/schema.js';
import type { OnBallSent, SentBall } from '../simulator/bowl.js';
import type { WsHub } from '../ws/hub.js';
import { problemWithFresh, type FreshFacts } from './check-fresh.js';
import { outcomeOf, type Outcome } from './outcomes.js';

export const TIME_LIMIT_MS = 5_000;
/** How long to leave Gemini alone after it refuses a request. */
const PAUSE_MS = 60_000;
const KEEP_DAYS = 7;

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const FRESH = new Set<Outcome>(['six', 'bowled', 'caught', 'lbw', 'run_out', 'stumped']);

const WHAT: Partial<Record<Outcome, string>> = {
  six: 'a six',
  bowled: 'out, bowled',
  caught: 'out, caught',
  lbw: 'out, lbw',
  run_out: 'out, run out',
  stumped: 'out, stumped',
};

/** Null for a ball that doesn't get a fresh line. */
export function factsFor({ ball, battingTeam, inningsBalls }: SentBall): FreshFacts | null {
  const outcome = outcomeOf(ball);
  if (!outcome || !FRESH.has(outcome)) return null;
  const { runs, wickets, oversDisplay } = computeScorecard(inningsBalls);
  return { outcome, bowler: ball.bowler, batter: ball.dismissedPlayer ?? ball.batsman, team: battingTeam, runs, wickets, overs: oversDisplay };
}

/** One is picked per ball, or every line comes out in the same shape. */
const ANGLES = [
  'Open with a one-word shout.',
  'Make it about the duel between the two players.',
  'Make it about the scoreboard and the scorers.',
  'Start with the player this ball belongs to.',
  'Put the news first and the score last.',
];

export function promptFor(f: FreshFacts, angle = ANGLES[Math.floor(Math.random() * ANGLES.length)]!): string {
  const isSix = f.outcome === 'six';
  const data = {
    ...(f.outcome === 'run_out' ? {} : { bowler: f.bowler }),
    [isSix ? 'batter' : 'batter_out']: f.batter,
    what_happened: WHAT[f.outcome],
    score_after_this_ball: `${f.team} ${f.runs}/${f.wickets}`,
    overs: f.overs,
  };
  const examples = isSix
    ? ['Six! T. Bose takes on E. Lobo and comes out on top!', 'Get the pencils out, scorers: T. Bose has six more, and Pune are 88/2!', 'E. Lobo bowls, T. Bose answers with a six. What a reply!']
    : ['Gone! T. Bose has to walk, and Pune are 88/3!', 'That is the end of the road for T. Bose. The scorebook closes the entry!', 'T. Bose is out, and the board now reads 88/3 for Pune.'];
  return `You are a radio commentator with a warm, playful voice. Say what just happened on this one ball, in 45 to 100 characters. ${angle}

${JSON.stringify(data)}

The voice I want (other players, so never copy a name or number from here):
${examples.map((e) => `- ${e}`).join('\n')}

That data is ALL you know. Copy names and the score exactly, each at most once. Always name the ${isSix ? 'batter' : 'player who is out'} in full; the score is optional. No other name, and no other number, not even as a word${isSix ? ' except "six"' : ''}.
Never mention anything the data does not hold: the shot, the ball's speed, height, distance or direction, how well anyone played, fielders, keeper, umpire, crowd, innings, pressure, or anything before or after this ball. No he, she, his or her. No "over", "again", "another", "big", "huge" or "massive".
End with . or !`;
}

/**
 * May one more request go out now? Never more than `hourly` in an hour or
 * `daily` in a day (Google's day, which starts at midnight Pacific).
 *
 * It's also spread out, so a forgotten open tab can't use everything up before
 * someone else arrives: the hour's requests keep a few minutes apart, and the
 * day's are released evenly until midnight, on top of one hour's worth to
 * start with. What isn't used stays available.
 */
export function mayAsk(u: { today: number; lastHour: number; minutesSinceLast: number | null; dayGone: number; daily: number; hourly: number }): boolean {
  if (u.today >= u.daily || u.lastHour >= u.hourly) return false;
  if (u.minutesSinceLast !== null && u.minutesSinceLast < 60 / u.hourly) return false;
  const upFront = Math.min(u.hourly, u.daily);
  return u.today < upFront + (u.daily - upFront) * u.dayGone;
}

/** Takes one request from the allowance, or returns null. Counted in the database, so restarts and a second server don't reset it. */
export async function takeRequest(db: Db, ball: { matchId: string; seq: number }, limits: { daily: number; hourly: number }, now = new Date()): Promise<string | null> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('gemini_requests'))`);
    const at = sql`${now.toISOString()}::timestamptz`;
    const day = sql`date_trunc('day', ${at} at time zone 'America/Los_Angeles')`;
    const start = sql`(${day} at time zone 'America/Los_Angeles')`;
    const end = sql`((${day} + interval '1 day') at time zone 'America/Los_Angeles')`;
    const [use] = await tx.execute<{ today: number; last_hour: number; since_last: number | null; day_gone: number }>(sql`
      select count(*) filter (where asked_at >= ${start})::int as today,
        count(*) filter (where asked_at > ${at} - interval '1 hour')::int as last_hour,
        (extract(epoch from ${at} - max(asked_at)) / 60)::float8 as since_last,
        (extract(epoch from ${at} - ${start}) / extract(epoch from ${end} - ${start}))::float8 as day_gone
      from gemini_requests where asked_at > ${at} - interval '26 hours'
    `);
    if (!mayAsk({ today: use!.today, lastHour: use!.last_hour, minutesSinceLast: use!.since_last, dayGone: use!.day_gone, ...limits })) return null;
    await tx.delete(geminiRequests).where(lt(geminiRequests.askedAt, new Date(now.getTime() - KEEP_DAYS * 86_400_000)));
    const [row] = await tx.insert(geminiRequests).values({ ...ball, askedAt: now }).returning({ id: geminiRequests.id });
    return row!.id;
  });
}

/**
 * After a six or a wicket has been sent with its ready-made line, asks Gemini
 * for a fresh one, but only while someone is watching. A good one is saved
 * over the old and sent; otherwise nothing changes. Nothing waits for this,
 * and it never throws.
 */
export function createFreshLines(opts: {
  db: Db;
  hub: WsHub;
  ask: AskGemini;
  daily: number;
  hourly: number;
  now?: () => number;
  timeLimitMs?: number;
}): OnBallSent {
  const { db, hub, ask } = opts;
  const now = opts.now ?? Date.now;
  let pausedUntil = 0;

  return async (sent) => {
    const { matchId, ball } = sent;
    try {
      const facts = factsFor(sent);
      if (!facts || hub.subscriberCount(matchId) === 0 || now() < pausedUntil) return;
      const id = await takeRequest(db, { matchId, seq: ball.seq }, opts, new Date(now()));
      if (!id) return;

      let line: string | null = null;
      let outcome = 'used';
      const signal = AbortSignal.timeout(opts.timeLimitMs ?? TIME_LIMIT_MS);
      try {
        line = (await ask(promptFor(facts), signal)).trim();
        const problem = problemWithFresh(line, facts);
        if (problem) outcome = `refused: ${problem}`;
      } catch (err) {
        outcome = signal.aborted ? 'too slow' : `failed: ${err instanceof Error ? err.message : 'unknown'}`;
        if (err instanceof GeminiHttpError) pausedUntil = now() + PAUSE_MS;
      }
      if (outcome === 'used' && signal.aborted) outcome = 'too slow';

      if (outcome === 'used') {
        await db.update(balls).set({ commentary: line }).where(and(eq(balls.matchId, matchId), eq(balls.seq, ball.seq)));
        const message: CommentaryMessage = { type: 'commentary', seq: ball.seq, text: line! };
        hub.broadcastCommentary(matchId, message);
      } else {
        // eslint-disable-next-line no-console
        console.warn(`[fresh-line] ball ${ball.seq} keeps its ready-made line, ${outcome}`);
      }
      await db.update(geminiRequests).set({ outcome, line }).where(eq(geminiRequests.id, id));
    } catch (err) {
      // eslint-disable-next-line no-console
      console.warn(`[fresh-line] ball ${ball.seq}: ${err instanceof Error ? err.message : 'failed'}`);
    }
  };
}

function limitFrom(value: string | undefined, fallback: number): number {
  const n = Number(value?.trim() || fallback);
  return Number.isInteger(n) && n >= 0 ? n : fallback;
}

/** GEMINI_API_KEY turns it on. Undefined means only the ready-made lines. */
export function freshLinesFromEnv(env: NodeJS.ProcessEnv, deps: { db: Db; hub: WsHub }): OnBallSent | undefined {
  const apiKey = env.GEMINI_API_KEY?.trim();
  const model = env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  const daily = limitFrom(env.GEMINI_DAILY_LIMIT, 200);
  const hourly = limitFrom(env.GEMINI_HOURLY_LIMIT, 25);
  // eslint-disable-next-line no-console
  console.log(apiKey ? `Fresh commentary: ${model}, up to ${hourly} an hour and ${daily} a day` : 'Fresh commentary: off (no GEMINI_API_KEY)');
  return apiKey ? createFreshLines({ ...deps, ask: createGemini({ apiKey, model }), daily, hourly }) : undefined;
}
