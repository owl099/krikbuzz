import type { FastifyInstance } from 'fastify';
import { and, asc, eq } from 'drizzle-orm';
import { ASK_MAX_LENGTH, ASK_SUGGESTIONS, type AskAnswer } from '../../shared/ask.js';
import type { MatchConfig } from '../../shared/reducer.js';
import type { BallRow } from '../../shared/types.js';
import { createRateLimiter } from '../chat/rate-limit.js';
import type { Db } from '../db/client.js';
import { balls, matches } from '../db/schema.js';
import type { PickLookup, Picked } from './ai.js';
import { lookUp, sourceOf, viewMatch } from './lookups.js';
import { ABOUT_ONE_INNINGS, findInnings, findNumber, findPlayers, findTeam, understand, wordsOf, type Understood } from './understand.js';
import { visitorAddress } from './visitor.js';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** Questions a minute, and questions a day that may use the AI. */
export const LIMITS = { guest: { minute: 6, aiDay: 5 }, fan: { minute: 10, aiDay: 20 } };
const REMEMBERED = 2_000;

const REFUSAL = "I can't answer that. I only know what has happened in this match: balls, runs, wickets and players.";
const TRY = `Try "${ASK_SUGGESTIONS[0]}" or "${ASK_SUGGESTIONS[1]}"`;

/** Trimmed, with control characters gone; null if that leaves nothing to ask, or too much. */
function cleanQuestion(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').trim();
  return /[\p{L}\p{N}]/u.test(text) && text.length <= ASK_MAX_LENGTH ? text : null;
}

/** The AI's choice, with players, team and number read from the question by us, never by the AI. */
function complete(picked: Picked, question: string, config: MatchConfig): Understood {
  if (picked === 'not_in_data' || picked === 'unknown_player') return { refuse: picked };
  const words = wordsOf(question);
  const { players } = findPlayers(words, config);
  let lookup = picked;
  if (players.length > 0) {
    if (lookup === 'fours' || lookup === 'sixes' || lookup === 'boundaries' || lookup === 'score') lookup = 'player_batting';
    if (lookup === 'wickets') lookup = 'player_bowling';
  } else if (['player_batting', 'strike_rate', 'how_out', 'player_bowling'].includes(lookup)) {
    return { refuse: 'unknown_player' };
  }
  return { lookup, players, team: findTeam(words, config), number: findNumber(words), ...(ABOUT_ONE_INNINGS.includes(lookup) ? findInnings(lookup, words) : {}) };
}

export function registerAskRoutes(
  app: FastifyInstance,
  opts: { db: Db; matchConfigs: Map<string, MatchConfig>; pick?: PickLookup; behindRailway?: boolean },
) {
  const { db, matchConfigs, pick } = opts;
  const allow = {
    guest: { minute: createRateLimiter(LIMITS.guest.minute, MINUTE), ai: createRateLimiter(LIMITS.guest.aiDay, DAY) },
    fan: { minute: createRateLimiter(LIMITS.fan.minute, MINUTE), ai: createRateLimiter(LIMITS.fan.aiDay, DAY) },
  };
  // Which lookup a question needs, never its answer: that changes with every ball.
  const remembered = new Map<string, Picked>();

  // Questions are never saved or logged.
  app.post<{ Params: { id: string }; Body: { question?: unknown } | null }>(
    '/api/matches/:id/ask',
    { preHandler: app.tryAuthenticate },
    async (request, reply): Promise<AskAnswer | { error: string }> => {
      const matchId = request.params.id;
      const question = cleanQuestion(request.body?.question);
      if (question === null) return reply.code(400).send({ error: `Ask a question of 1 to ${ASK_MAX_LENGTH} characters` });

      const config = matchConfigs.get(matchId);
      const [match] = config ? await db.select({ round: matches.round }).from(matches).where(eq(matches.id, matchId)) : [];
      if (!config || !match) return reply.code(404).send({ error: 'Match not found' });

      const kind = request.user ? 'fan' : 'guest';
      const who = request.user?.sub ?? visitorAddress(request, opts.behindRailway ?? false);
      if (!allow[kind].minute(who)) {
        return reply.code(429).send({ error: `Up to ${LIMITS[kind].minute} questions a minute${kind === 'guest' ? `, or ${LIMITS.fan.minute} if you log in` : ''}. Wait a moment.` });
      }

      const say = (answer: string, source: string, usedAi = false): AskAnswer => ({ answer, source, figure: null, usedAi });

      let usedAi = false;
      let understood = understand(question, config);
      if (!understood) {
        const key = wordsOf(question).join(' ');
        let picked: Picked | null = remembered.get(key) ?? null;
        if (!picked && pick) {
          if (!allow[kind].ai(who)) {
            return say(`That one needs the AI, and you've used your ${LIMITS[kind].aiDay} for today. ${TRY}: common questions always work.`, 'No answer looked up');
          }
          picked = await pick(question, [...config.teamA.battingOrder, ...config.teamB.battingOrder]);
          usedAi = picked !== null;
        }
        if (!picked) return say(`I can't work that one out right now. ${TRY}: common questions always work.`, 'No answer looked up');
        remembered.set(key, picked);
        if (remembered.size > REMEMBERED) remembered.delete(remembered.keys().next().value!);
        understood = complete(picked, question, config);
      }

      if ('refuse' in understood) {
        if (understood.refuse === 'weather') return say(REFUSAL, 'No weather data stored', usedAi);
        if (understood.refuse === 'not_in_data') return say(REFUSAL, 'Not in the match data', usedAi);
        return say(`I can't find that player in this match. ${config.teamA.name} and ${config.teamB.name} are playing.`, 'From the team lists', usedAi);
      }

      // Read after the AI has answered, so the numbers are from now.
      const [now] = await db.select({ round: matches.round }).from(matches).where(eq(matches.id, matchId));
      const round = now?.round ?? match.round;
      const roundBalls = await db.select().from(balls).where(and(eq(balls.matchId, matchId), eq(balls.round, round))).orderBy(asc(balls.seq));
      const view = viewMatch(config, round, roundBalls as BallRow[]);
      if (!view) {
        return say(`A new match between ${config.teamA.name} and ${config.teamB.name} has only just started. Ask again after the first ball.`, 'No balls bowled yet', usedAi);
      }
      return { ...lookUp(understood, view), source: sourceOf(view), usedAi };
    },
  );
}
