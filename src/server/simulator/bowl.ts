import { and, asc, eq, lt, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { balls, ballsArchive, inningsSummaries, matches, predictions } from '../db/schema.js';
import type { BallRow } from '../../shared/types.js';
import { toBallMessage } from '../../shared/types.js';
import type { WsHub } from '../ws/hub.js';
import { bucketFor, pointsFor } from '../../shared/predictions.js';
import { getLeaderboard } from '../matches/leaderboard.js';
import { decideOutcome, type MatchConfig, type MatchSimState, type OverEnded } from '../../shared/reducer.js';
import { applyDelivery } from '../../shared/reducer.js';
import { rebuildRoundState } from '../../shared/rebuild.js';
import { commentaryFor } from '../commentary/commentary.js';
import { archiveRanDuring, logIfSlow, trackArchive } from './slow-ball.js';

const LEADERBOARD_BROADCAST_LIMIT = 50;
const KEEP_ROUNDS = 5;

export interface SentBall {
  matchId: string;
  ball: BallRow;
  battingTeam: string;
  bowlingTeam: string;
  /** True for the last ball of an innings. */
  inningsEnded: boolean;
  /** This innings up to and including the ball. */
  inningsBalls: BallRow[];
  /** Null in the first innings. */
  target: number | null;
  oversLimit: number;
}
/** Told about each ball once it has been sent. Not waited for, and must never throw. */
export type OnBallSent = (sent: SentBall) => Promise<void>;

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
  onBallSent?: OnBallSent;
  /** Test-only hook: runs right after the row lock is acquired, before the insert. */
  onLocked?: () => Promise<void>;
}): Promise<void> {
  const { db, hub, matchId, config } = opts;

  const startedAt = performance.now();
  let lockedAt = startedAt;

  const result = await db.transaction(async (tx) => {
    const [matchRow] = await tx.select().from(matches).where(eq(matches.id, matchId)).for('update');
    if (!matchRow) throw new MatchNotFoundError(matchId);
    lockedAt = performance.now();

    if (opts.onLocked) await opts.onLocked();

    const roundBefore = matchRow.round;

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

    const [inserted] = await tx.insert(balls).values({ matchId, ...ball, commentary: commentaryFor(ball, roundBalls) }).returning();

    await tx
      .update(matches)
      .set({ innings: nextState.innings, target: nextState.target, round: nextState.round, status: 'live' })
      .where(eq(matches.id, matchId));

    if (overEnded) {
      await scoreOver(tx, matchId, overEnded);
    }

    const inningsBalls = [...roundBalls.filter((b) => b.innings === state.innings), inserted!] as BallRow[];
    return { inserted, inningsBalls, battingTeam: state.battingTeam.name, bowlingTeam: state.bowlingTeam.name, inningsEnded: nextState.innings !== state.innings || nextState.round !== state.round, target: state.target, overEnded, roundStarted: nextState.round > roundBefore ? nextState.round : null };
  });

  // Save first, then send: the transaction above already committed by now.
  const savedAt = performance.now();
  if (result.inserted) {
    const { seq, round } = result.inserted;
    // Not awaited: the timing is only for the log.
    void hub.broadcast(matchId, toBallMessage(result.inserted as unknown as BallRow), savedAt).then((send) =>
      logIfSlow({
        matchId,
        seq,
        round,
        lockMs: lockedAt - startedAt,
        saveMs: savedAt - lockedAt,
        send,
        overScored: result.overEnded !== null,
        newRound: result.roundStarted !== null,
        archive: archiveRanDuring(matchId, startedAt),
      }),
    );
    void opts.onBallSent?.({ matchId, ball: result.inserted, battingTeam: result.battingTeam, bowlingTeam: result.bowlingTeam, inningsEnded: result.inningsEnded, inningsBalls: result.inningsBalls, target: result.target, oversLimit: config.oversLimit });
  }
  if (result.overEnded) {
    const { entries } = await getLeaderboard(db, matchId, { limit: LEADERBOARD_BROADCAST_LIMIT });
    hub.broadcastLeaderboard(matchId, entries);
  }

  // Outside the ball's own transaction, so archiving can never delay a
  // ball: a new round starting is exactly when the previous rounds stop
  // changing and become safe to move out of the hot table.
  if (result.roundStarted !== null) {
    await trackArchive(matchId, archiveOldRounds(db, matchId, result.roundStarted));
  }
}

/**
 * Keeps only the latest `KEEP_ROUNDS` rounds of a match in `balls`, moving
 * anything older into `balls_archive`, and deletes those rounds' innings
 * summaries. Never touches the current round.
 * `seq` is unaffected: it's always MAX(seq) over whatever remains in
 * `balls`, and archiving only ever removes the oldest (lowest-seq) rows, so
 * the running max never changes. Replay for a `since` older than anything
 * left in `balls` just naturally returns everything remaining, i.e. starts
 * from the oldest kept ball.
 */
async function archiveOldRounds(db: Db, matchId: string, newRound: number): Promise<void> {
  const keepFromRound = newRound - (KEEP_ROUNDS - 1);
  if (keepFromRound <= 0) return;

  await db.transaction(async (tx) => {
    await tx.delete(inningsSummaries).where(and(eq(inningsSummaries.matchId, matchId), lt(inningsSummaries.round, keepFromRound)));
    const toArchive = await tx
      .select()
      .from(balls)
      .where(and(eq(balls.matchId, matchId), lt(balls.round, keepFromRound)));
    if (toArchive.length === 0) return;

    await tx
      .insert(ballsArchive)
      .values(toArchive.map((row) => ({ ...row })))
      .onConflictDoNothing({ target: [ballsArchive.matchId, ballsArchive.seq] });
    await tx.delete(balls).where(and(eq(balls.matchId, matchId), lt(balls.round, keepFromRound)));
  });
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

/**
 * Creates the match row on its very first boot. If it already exists but
 * was saved with a different `oversLimit` or different team lists than the
 * current config, updates it and starts a fresh round: a round is replayed
 * with the config, so carrying on under a changed one would rewrite who
 * bowled and batted. The old round's balls stay right where they are, to be
 * archived in time like any other old round.
 */
const rosterOf = ({ teamA, teamB }: MatchConfig) => JSON.stringify([teamA, teamB].map((t) => [t.name, t.battingOrder, t.bowlers]));

export async function ensureMatchRow(db: Db, matchId: string, config: MatchConfig): Promise<void> {
  const existing = await db.query.matches.findFirst({ where: eq(matches.id, matchId) });

  if (!existing) {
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
        roster: rosterOf(config),
      })
      .onConflictDoNothing({ target: matches.id });
    return;
  }

  const roster = rosterOf(config);
  if (existing.oversLimit !== config.oversLimit || existing.roster !== roster) {
    await db
      .update(matches)
      .set({
        oversLimit: config.oversLimit,
        roster,
        innings: 1,
        target: null,
        round: sql`${matches.round} + 1`,
        status: 'live',
      })
      .where(eq(matches.id, matchId));
  }
}
