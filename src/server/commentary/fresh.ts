import { and, eq, lt, sql } from 'drizzle-orm';
import type { CommentaryMessage } from '../../shared/types.js';
import { deriveBatters, deriveBowlerFigures } from '../../shared/liveDisplay.js';
import { computeChaseStatus, computeScorecard } from '../../shared/scorecard.js';
import { createGemini, GeminiHttpError, type AskGemini } from '../ai/gemini.js';
import type { Db } from '../db/client.js';
import { balls, geminiRequests } from '../db/schema.js';
import type { OnBallSent, SentBall } from '../simulator/bowl.js';
import type { WsHub } from '../ws/hub.js';
import { problemWithFresh, type Extra, type FreshFacts } from './check-fresh.js';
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

/** Null for a ball that doesn't get a fresh line. All the numbers are worked out here, never by Gemini. */
export function factsFor({ ball, battingTeam, inningsBalls, target, oversLimit }: SentBall): FreshFacts | null {
  const outcome = outcomeOf(ball);
  if (!outcome || !FRESH.has(outcome)) return null;
  const scorecard = computeScorecard(inningsBalls);
  const batter = ball.dismissedPlayer ?? ball.batsman;
  const { runs, balls: faced } = deriveBatters(inningsBalls, [batter])[0]!;
  const bowling = deriveBowlerFigures(inningsBalls, ball.bowler);
  const chase = computeChaseStatus({ innings: target === null ? 1 : 2, oversLimit, target, scorecard });

  const extras: Extra[] = [{ kind: 'none' }, { kind: 'score', team: battingTeam, runs: scorecard.runs, wickets: scorecard.wickets }];
  if (runs > 0) extras.push({ kind: 'batter', runs, balls: faced });
  if (outcome !== 'six' && outcome !== 'run_out') extras.push({ kind: 'bowler', wickets: bowling.wickets, runs: bowling.runsConceded });
  if (chase && scorecard.wickets < 10) extras.push({ kind: 'needed', team: battingTeam, runs: chase.runsNeeded, balls: chase.ballsRemaining });
  return { outcome, bowler: ball.bowler, batter, extras };
}

/** The voice, by what the line may mention. The names and numbers are made up, and the check refuses them. */
const EXAMPLES: Record<Extra['kind'], { six: string[]; wicket: string[]; run_out: string[] }> = {
  none: {
    six: ['Six! E. Lobo asks the question, and T. Bose has the answer!', 'T. Bose, take a bow! That is a six, and the scorers need more ink!', 'What a reply to E. Lobo! T. Bose helps the side to six!'],
    wicket: ['Bowled! E. Lobo wins the duel, and T. Bose must go!', 'Farewell, T. Bose! E. Lobo has the lbw, and that is that!', 'E. Lobo has done it! T. Bose is caught, and the pencils are out!'],
    run_out: ['Run out! That is the end of the stay for T. Bose!', 'Oh, T. Bose! Run out, and there is nobody to blame but the scorebook!', 'The long walk begins for T. Bose, run out!'],
  },
  score: {
    six: ['Six from T. Bose, and Pune march on to 88/2!', 'Scorers, make that 88/2! T. Bose has just helped Pune to six!'],
    wicket: ['Stumped! T. Bose departs, and Pune slip to 88/3!', 'Trouble for Pune at 88/3, as E. Lobo sends T. Bose packing!'],
    run_out: ['Run out! T. Bose must go, and Pune slip to 88/3!', 'Pune are 88/3, and T. Bose is the one run out!'],
  },
  batter: {
    six: ['Hey, scorers! Six for T. Bose, and that makes it 41 off 27!', 'Six! T. Bose moves along to 41, and E. Lobo has no answer!'],
    wicket: ['T. Bose made 41 off 27, but E. Lobo has the final say! Caught!', 'The show is done! T. Bose is lbw for 41!'],
    run_out: ['Run out! T. Bose had 41 off 27, and it ends like this!', 'T. Bose is run out for 41, and what a way to go!'],
  },
  bowler: {
    six: [],
    wicket: ['Make a note, scorers! T. Bose is bowled by E. Lobo, and the figures read 3 for 24!', 'That is 3 for 24 for E. Lobo, and T. Bose is the latest to go!'],
    run_out: [],
  },
  needed: {
    six: ['Six! T. Bose trims the task, and Pune need 27 off 21!', 'Hold on to your hats! T. Bose hits six, and now it is 27 needed off 21!'],
    wicket: ['Oh, the drama! T. Bose is caught, with Pune needing 27 off 21!', 'E. Lobo gets T. Bose, and the sum is 27 needed off 21!'],
    run_out: ['Run out, of all things! T. Bose goes with 27 needed off 21!', 'T. Bose is run out, and Pune still need 27 off 21!'],
  },
};

/** One is picked per line, or most would open with a name. */
const OPENINGS = ['Open with a short shout.', 'Open with the news, not a name.', 'Open with the player this ball belongs to.', 'Open by talking to the listeners or the scorers.', 'Make it two short sentences.'];

function describeExtra(extra: Extra): Record<string, unknown> {
  switch (extra.kind) {
    case 'none':
      return {};
    case 'score':
      return { team: extra.team, team_score_now: `${extra.runs}/${extra.wickets}` };
    case 'batter':
      return { batter_runs: extra.runs, balls_faced: extra.balls };
    case 'bowler':
      return { bowler_figures: `${extra.wickets} for ${extra.runs}` };
    case 'needed':
      return { team: extra.team, needed_to_win: `${extra.runs} off ${extra.balls}` };
  }
}

/** Asks for one line about the ball and `extra`. Only that extra is sent, so the others can't creep into every line. */
export function promptFor(f: FreshFacts, extra: Extra, opening = OPENINGS[Math.floor(Math.random() * OPENINGS.length)]!): string {
  const isSix = f.outcome === 'six';
  const shape = isSix ? 'six' : f.outcome === 'run_out' ? 'run_out' : 'wicket';
  const data = {
    ...(f.outcome === 'run_out' ? {} : { bowler: f.bowler }),
    [isSix ? 'batter' : 'batter_out']: f.batter,
    what_happened: WHAT[f.outcome],
    ...describeExtra(extra),
  };
  const numbers = extra.kind === 'none' ? 'Use no numbers at all.' : 'Work the numbers in naturally, written exactly as given, once.';
  return `You are a radio commentator with a warm, playful voice. Say what just happened on this one ball, in 45 to 100 characters. ${opening}

${JSON.stringify(data)}

The voice I want, about other players. Match the spirit, but find your own words and your own way to open:
${EXAMPLES[extra.kind][shape].map((e) => `- ${e}`).join('\n')}

That data is ALL you know. Copy names exactly, and always name the ${isSix ? 'batter' : 'player who is out'} in full. ${numbers} Use no other name, and no other number, not even as a word${isSix ? ' except "six"' : ''}.${f.outcome === 'run_out' ? ' Say "run out" in those words; no bowler gets credit.' : ''}
Never mention anything the data does not hold: the shot, the ball's speed, height, distance or direction, how well anyone played, fielders, keeper, umpire, crowd, pressure, mistakes, anyone's feelings or reactions, anyone looking for the ball, or anything before or after this ball. Use plain, everyday words. No he, she, his or her. No "over", "clean", "rattles", "beats", "launches", "again", "another", "big", "huge" or "massive".
End with . or !`;
}

/**
 * May one more request go out now? Never more than `hourly` in an hour or
 * `daily` in a day (Google's day, which starts at midnight Pacific).
 *
 * It's also spread out, so a forgotten open tab can't use everything up before
 * someone else arrives: the hour's requests keep a few minutes apart, and the
 * day's are released evenly until midnight, on top of one hour's worth to
 * start with. What isn't used stays available. Without `hourly` only the day
 * counts, with no spreading.
 */
export function mayAsk(u: { today: number; lastHour: number; minutesSinceLast: number | null; dayGone: number; daily: number; hourly?: number }): boolean {
  if (u.today >= u.daily) return false;
  if (u.hourly === undefined) return true;
  if (u.lastHour >= u.hourly) return false;
  if (u.minutesSinceLast !== null && u.minutesSinceLast < 60 / u.hourly) return false;
  const upFront = Math.min(u.hourly, u.daily);
  return u.today < upFront + (u.daily - upFront) * u.dayGone;
}

/**
 * Takes one request from the allowance, or returns null. Counted in the
 * database, so restarts and a second server don't reset it. Each `purpose` has
 * its own count, so neither can use up the other's.
 */
export async function takeRequest(db: Db, ball: { matchId: string; seq: number; purpose?: 'line' | 'summary' }, limits: { daily: number; hourly?: number }, now = new Date()): Promise<string | null> {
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
      from gemini_requests where asked_at > ${at} - interval '26 hours' and purpose = ${ball.purpose ?? 'line'}
    `);
    if (!mayAsk({ today: use!.today, lastHour: use!.last_hour, minutesSinceLast: use!.since_last, dayGone: use!.day_gone, daily: limits.daily, hourly: limits.hourly })) return null;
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
  let lastKind: Extra['kind'] | null = null;

  return async (sent) => {
    const { matchId, ball } = sent;
    try {
      const facts = factsFor(sent);
      if (!facts || hub.subscriberCount(matchId) === 0 || now() < pausedUntil) return;
      const id = await takeRequest(db, { matchId, seq: ball.seq }, opts, new Date(now()));
      if (!id) return;

      // Never the same kind of line twice running.
      const choices = facts.extras.filter((e) => e.kind !== lastKind);
      const extra = choices[Math.floor(Math.random() * choices.length)]!;
      lastKind = extra.kind;

      let line: string | null = null;
      let outcome = 'used';
      const signal = AbortSignal.timeout(opts.timeLimitMs ?? TIME_LIMIT_MS);
      try {
        line = (await ask(promptFor(facts, extra), signal)).trim();
        const problem = problemWithFresh(line, facts, extra);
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

export function limitFrom(value: string | undefined, fallback: number): number {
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
