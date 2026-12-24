import { and, asc, eq, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { balls, matches, predictions } from '../db/schema.js';
import type { BallRow } from '../matches/types.js';
import { toBallMessage } from '../matches/types.js';
import type { WsHub } from '../ws/hub.js';
import { bucketFor, pointsFor } from '../matches/predictions.js';
import { getLeaderboard } from '../matches/leaderboard.js';
import { decideOutcome, type MatchConfig, type MatchSimState, type OverEnded } from './reducer.js';
import { applyDelivery } from './reducer.js';
import { rebuildRoundState } from './rebuild.js';

const LEADERBOARD_BROADCAST_LIMIT = 50;

export class MatchNotFoundError extends Error {
  constructor(matchId: string) {
    super(`Match not found: ${matchId}`);
    this.name = 'MatchNotFoundError';
  }
}

/**
 * Bowls exactly one ball for `matchId` — the same path whether it's the
 * periodic simulator tick or an admin's manual `/simulate` call, both call
 * this directly. Correctness across concurrent callers (including across
 * processes) comes from the `matches` row lock (`FOR UPDATE`) taken inside
 * the transaction, not from the simulator's advisory lock: that lock only
 * decides who auto-ticks on a timer. The next seq is always MAX(seq)+1 over
 * the whole match, computed fresh under the lock, so no caller — timer or
 * manual simulate, on any process — can ever produce a duplicate.
 */
export async function bowlNextBall(opts: {
  db: Db;
  hub: WsHub;
  matchId: string;
  config: MatchConfig;
  /** Test-only hook: runs right after the row lock is acquired, before the insert. */
  onLocked?: () => Promise<void>;
}): Promise<void> {
  const { db, hub, matchId, config } = opts;

  const result = await db.transaction(async (tx) => {
    const [matchRow] = await tx.select().from(matches).where(eq(matches.id, matchId)).for('update');
    if (!matchRow) throw new MatchNotFoundError(matchId);

    if (opts.onLocked) await opts.onLocked();

    // Only this round's balls — not the whole match's history.
    const roundBalls = await tx
      .select()
      .from(balls)
      .where(and(eq(balls.matchId, matchId), eq(balls.round, matchRow.round)))
      .orderBy(asc(balls.seq));

    const [maxSeqRow] = await tx
      .select({ maxSeq: sql<number>`coalesce(max(${balls.seq}), 0)::int` })
      .from(balls)
      .where(eq(balls.matchId, matchId));
    const maxSeq = maxSeqRow?.maxSeq ?? 0;

    const roundState = rebuildRoundState(config, matchRow.round, roundBalls as unknown as BallRow[]);
    const state: MatchSimState = { ...roundState, seq: maxSeq };

    const delivery = decideOutcome();
    const { state: nextState, ball, overEnded } = applyDelivery(state, delivery);

    const [inserted] = await tx.insert(balls).values({ matchId, ...ball }).returning();

    await tx
      .update(matches)
      .set({ innings: nextState.innings, target: nextState.target, round: nextState.round, status: 'live' })
      .where(eq(matches.id, matchId));

    if (overEnded) {
      await scoreOver(tx, matchId, overEnded);
    }

    return { inserted, overEnded };
  });

  // Save first, then send: the transaction above already committed by now.
  if (result.inserted) {
    hub.broadcast(matchId, toBallMessage(result.inserted as unknown as BallRow));
  }
  if (result.overEnded) {
    const leaderboard = await getLeaderboard(db, matchId);
    hub.broadcastLeaderboard(matchId, leaderboard.slice(0, LEADERBOARD_BROADCAST_LIMIT));
  }
}

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

async function scoreOver(tx: Tx, matchId: string, overEnded: OverEnded): Promise<void> {
  const [runsRow] = await tx
    .select({ overRuns: sql<number>`coalesce(sum(${balls.batterRuns} + ${balls.extraRuns}), 0)::int` })
    .from(balls)
    .where(
      and(
        eq(balls.matchId, matchId),
        eq(balls.round, overEnded.round),
        eq(balls.innings, overEnded.innings),
        eq(balls.over, overEnded.over), // balls.over is 0-indexed
      ),
    );
  const actualBucket = bucketFor(runsRow?.overRuns ?? 0);

  // predictions.over is 1-indexed (the contract's "over starts at 1"),
  // while balls.over above is the reducer's internal 0-indexed value.
  const predictionsOver = overEnded.over + 1;

  // One UPDATE for every prediction on this over, not a loop: points
  // depend only on each row's own bucket vs. the over's actual bucket.
  await tx.execute(sql`
    update ${predictions}
    set points = case ${predictions.bucket}
        when '0-5' then ${pointsFor('0-5', actualBucket)}::int
        when '6-10' then ${pointsFor('6-10', actualBucket)}::int
        when '11+' then ${pointsFor('11+', actualBucket)}::int
      end,
      scored_at = now()
    where ${predictions.matchId} = ${matchId}
      and ${predictions.round} = ${overEnded.round}
      and ${predictions.innings} = ${overEnded.innings}
      and ${predictions.over} = ${predictionsOver}
      and ${predictions.scoredAt} is null
  `);
}

export async function ensureMatchRow(db: Db, matchId: string, config: MatchConfig): Promise<void> {
  await db
    .insert(matches)
    .values({
      id: matchId,
      teamA: config.teamA.name,
      teamB: config.teamB.name,
      oversLimit: config.oversLimit,
      status: 'live',
      innings: 1,
      target: null,
      round: 0,
    })
    .onConflictDoNothing({ target: matches.id });
}
