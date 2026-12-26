import { and, asc, eq, gte, lt } from 'drizzle-orm';
import { computeScorecard } from '../../shared/scorecard.js';
import type { BallRow } from '../../shared/types.js';
import { createGeminiLines, type AskGeminiLines } from '../ai/gemini.js';
import { DEFAULT_GEMINI_MODEL, limitFrom, takeRequest } from '../commentary/fresh.js';
import type { Db } from '../db/client.js';
import { balls, geminiRequests, inningsSummaries } from '../db/schema.js';
import type { OnBallSent, SentBall } from '../simulator/bowl.js';
import type { WsHub } from '../ws/hub.js';
import { problemWithSummary } from './check-summary.js';
import { buildSummary, count, figureOf, oversText, pickFacts, type Fact, type FinishedInnings } from './highlights.js';

export const SUMMARY_TIME_LIMIT_MS = 6_000;

/** What the AI is told about one highlight. */
function describe(fact: Fact): Record<string, unknown> {
  const joint = 'shared' in fact && fact.shared ? { joint_with_someone_else: true } : {};
  switch (fact.kind) {
    case 'top_score':
      return { what: 'top score of the innings', number: count(fact.runs, 'run'), player: fact.name, balls_faced: fact.balls, ...(fact.notOut ? { not_out: true } : {}), ...joint };
    case 'best_bowling':
      return { what: fact.wickets > 0 ? 'best bowling figures' : 'fewest runs an over; nobody took a wicket', number: figureOf(fact), player: fact.name, bowled: count(oversText(fact.legalBalls), 'over'), ...joint };
    case 'last_overs':
      return { what: 'runs from the last three overs', number: count(fact.runs, 'run'), team: fact.team };
    case 'big_over':
      return { what: 'biggest over of the innings', number: count(fact.runs, 'run'), over: fact.over, bowler: fact.bowler };
    case 'stand':
      return { what: 'best partnership of the innings', number: count(fact.runs, 'run'), players: fact.names };
    case 'quick_wickets':
      return { what: 'wickets that fell close together', number: count(fact.wickets, 'wicket'), lost_by: fact.team, in: count(fact.balls, 'ball') };
  }
}

/** The names and numbers are made up, and the check refuses them. */
export const EXAMPLES: Record<Fact['kind'], string[]> = {
  top_score: ['T. Bose led the way with the bat, off just 47 balls.', 'No one else made more than T. Bose, who faced 47 balls.', 'T. Bose top-scored for Pune, off 47 balls.'],
  best_bowling: ['E. Lobo was the pick of the bowlers, in 4 overs.', 'E. Lobo led the attack with the best figures, from 4 overs.', 'The best figures went to E. Lobo, from 4 overs.'],
  last_overs: ['Pune finished with these runs from the last three overs.', 'That is what the last three overs were worth to Pune.', 'The last three overs added this many to the total.'],
  big_over: ['Over 13 was the biggest of the innings, bowled by E. Lobo.', 'That is what over 13 was worth, the most of the innings.'],
  stand: ['T. Bose and E. Lobo put on the best stand of the innings.', 'The biggest partnership came from T. Bose and E. Lobo.'],
  quick_wickets: ['Pune lost this many wickets in just 9 balls.', 'Wickets fell quickly for Pune, all of these in 9 balls.'],
};
const EXTRA_RULE: Partial<Record<Fact['kind'], string>> = {
  last_overs: 'must say "last three overs"',
};

export function summaryPrompt(facts: Fact[]): string {
  const parts = facts.map((fact, i) => {
    const rule = 'shared' in fact && fact.shared ? 'must say it was shared' : EXTRA_RULE[fact.kind];
    return `${i + 1}. ${JSON.stringify(describe(fact))}${rule ? ` (${rule})` : ''}
${EXAMPLES[fact.kind].map((e) => `   - ${e}`).join('\n')}`;
  });
  return `You write the innings summary for a cricket app. Write 3 sentences, one for each highlight below, in the same order, each 30 to 85 characters.
The highlight's "number" is printed in large type just before your sentence, so don't repeat it.
Under each highlight are examples about other players. Match their plain, warm tone, but find your own words.

${parts.join('\n')}

That data is ALL you know. Copy names exactly and in full. Use no other name or number. Use plain, everyday words.
Never mention anything the data does not hold: shots, speed, how well anyone played, pressure, feelings, the crowd, the result, or why anything happened. No he, she, his, her or their.
End each sentence with a full stop.`;
}

/**
 * When an innings ends, words its summary, saves it and sends it, once. The
 * last ball is already out by then and nothing waits for this. AI is only
 * asked while someone is watching, and any sentence it gets wrong, or can't
 * give in time, is ours instead. Never throws.
 */
export function createSummaries(opts: { db: Db; hub: WsHub; ask?: AskGeminiLines; daily: number; now?: () => number; timeLimitMs?: number }): OnBallSent {
  const { db, hub, ask } = opts;
  // A server that stopped, or a save that failed, may have left the last innings without one.
  let mayHaveMissedOne = true;

  async function wordedByAi(matchId: string, seq: number, facts: Fact[]): Promise<(string | null)[]> {
    const none = facts.map(() => null);
    if (!ask || !hub.isWatched(matchId)) return none;
    try {
      const id = await takeRequest(db, { matchId, seq, purpose: 'summary' }, { daily: opts.daily }, new Date(opts.now?.() ?? Date.now()));
      if (!id) return none;
      const signal = AbortSignal.timeout(opts.timeLimitMs ?? SUMMARY_TIME_LIMIT_MS);
      let lines: string[] = [];
      let outcome = 'used';
      let written: (string | null)[] = none;
      try {
        lines = (await ask(summaryPrompt(facts), signal)).map((l) => l.trim());
        const problems = facts.map((fact, i) => problemWithSummary(lines[i]!, fact));
        written = lines.map((line, i) => (problems[i] === null ? line : null));
        const refused = problems.flatMap((p, i) => (p === null ? [] : [`${facts[i]!.kind}: ${p}`]));
        if (refused.length > 0) outcome = `refused ${refused.length} of ${facts.length}: ${refused.join('; ')}`;
      } catch (err) {
        outcome = signal.aborted ? 'too slow' : `failed: ${err instanceof Error ? err.message : 'unknown'}`;
      }
      // eslint-disable-next-line no-console
      if (outcome !== 'used') console.warn(`[summary] ball ${seq}: ${outcome}`);
      await db.update(geminiRequests).set({ outcome, line: lines.join('\n') || null }).where(eq(geminiRequests.id, id)).catch(() => {});
      return written;
    } catch (err) {
      // eslint-disable-next-line no-console
      console.warn(`[summary] ball ${seq}: ${err instanceof Error ? err.message : 'failed'}`);
      return none;
    }
  }

  async function make(matchId: string, innings: FinishedInnings, useAi: boolean): Promise<void> {
    const facts = pickFacts(innings);
    const last = innings.balls.at(-1)!;
    const summary = buildSummary(innings, facts, useAi ? await wordedByAi(matchId, last.seq, facts) : []);
    const { round, innings: number, seq } = summary;
    const [saved] = await db.insert(inningsSummaries).values({ matchId, round, innings: number, seq, summary }).onConflictDoNothing().returning({ id: inningsSummaries.id });
    // Only whoever saved it sends it, so nobody can see one that isn't the saved one.
    if (saved) hub.broadcastSummary(matchId, summary);
  }

  return async (sent) => {
    const { matchId, ball, inningsEnded, inningsBalls, battingTeam, bowlingTeam, target } = sent;
    try {
      if (inningsEnded) {
        mayHaveMissedOne = false;
        await make(matchId, { balls: inningsBalls, battingTeam, bowlingTeam, target }, true);
      } else if (mayHaveMissedOne) {
        mayHaveMissedOne = false;
        const missed = await inningsBefore(db, sent);
        if (missed) await make(matchId, missed, false);
      }
    } catch (err) {
      mayHaveMissedOne = true;
      // eslint-disable-next-line no-console
      console.warn(`[summary] ball ${ball.seq}: ${err instanceof Error ? err.message : 'failed'}`);
    }
  };
}

/** The innings before this ball's, or null if there's none or it was cut short (the team lists or overs changed). */
async function inningsBefore(db: Db, sent: SentBall): Promise<FinishedInnings | null> {
  const { matchId, ball, inningsBalls, battingTeam, bowlingTeam, oversLimit } = sent;
  const rows = (await db
    .select()
    .from(balls)
    .where(and(eq(balls.matchId, matchId), gte(balls.round, ball.round - 1), lt(balls.seq, inningsBalls[0]!.seq)))
    .orderBy(asc(balls.seq))) as BallRow[];
  const last = rows.at(-1);
  if (!last) return null;
  const before = rows.filter((b) => b.round === last.round && b.innings === last.innings);
  const target = last.innings === 1 ? null : computeScorecard(rows.filter((b) => b.round === last.round && b.innings === 1)).runs + 1;
  const { runs, wickets, legalBalls } = computeScorecard(before);
  if (wickets < 10 && legalBalls < oversLimit * 6 && (target === null || runs < target)) return null;
  // The openers are the same every innings, so sharing one with this innings means the same team.
  const sameTeam = [before[0]!.batsman, before[0]!.nonStriker].includes(inningsBalls[0]!.batsman);
  return { balls: before, battingTeam: sameTeam ? battingTeam : bowlingTeam, bowlingTeam: sameTeam ? bowlingTeam : battingTeam, target };
}

/** Always on. Without GEMINI_API_KEY every sentence is ready-made. */
export function summariesFromEnv(env: NodeJS.ProcessEnv, deps: { db: Db; hub: WsHub }): OnBallSent {
  const apiKey = env.GEMINI_API_KEY?.trim();
  const model = env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  const daily = limitFrom(env.GEMINI_SUMMARY_DAILY_LIMIT, 150);
  // eslint-disable-next-line no-console
  console.log(apiKey ? `Innings summaries: ${model}, up to ${daily} a day` : 'Innings summaries: ready-made (no GEMINI_API_KEY)');
  return createSummaries({ ...deps, ask: apiKey ? createGeminiLines({ apiKey, model }, 3) : undefined, daily });
}
