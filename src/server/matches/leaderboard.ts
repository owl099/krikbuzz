import { eq, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { matches } from '../db/schema.js';

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  points: number;
}

export interface LeaderboardResult {
  entries: LeaderboardEntry[];
  /** This user's own rank/points, even if outside `entries` -- null if they have no prediction this round, or no userId was given. */
  me: LeaderboardEntry | null;
}

/**
 * The current round's leaderboard: every fan with at least one prediction
 * this round, including ones stuck on 0 points (a wrong bucket, or an over
 * not scored yet) — never dropped just because their total is zero. Ranks
 * are computed in SQL (`rank()` over total points only, so a tie shares a
 * rank — 1, 1, 3, not 1, 1, 2 — rather than being broken by name); `limit`
 * only bounds how many of the full ranked set are returned as `entries`,
 * it never affects the rank numbers themselves. `meUserId`'s rank/points
 * come from the same ranked set regardless of `limit`, so "me" is correct
 * even outside it.
 */
export async function getLeaderboard(
  db: Db,
  matchId: string,
  opts: { limit?: number; meUserId?: string } = {},
): Promise<LeaderboardResult> {
  const limit = opts.limit ?? 100;
  const matchRow = await db.query.matches.findFirst({ where: eq(matches.id, matchId) });
  if (!matchRow) return { entries: [], me: null };

  const rows = (await db.execute(sql`
    with ranked as (
      select
        p.user_id as user_id,
        u.name as name,
        coalesce(sum(coalesce(p.points, 0)), 0)::int as points,
        rank() over (order by coalesce(sum(coalesce(p.points, 0)), 0) desc) as rank
      from predictions p
      inner join users u on u.id = p.user_id
      where p.match_id = ${matchId} and p.round = ${matchRow.round}
      group by p.user_id, u.name
    )
    select user_id, name, points, rank::int from ranked order by rank asc, name asc
  `)) as unknown as { user_id: string; name: string; points: number; rank: number }[];

  const entries: LeaderboardEntry[] = rows
    .slice(0, limit)
    .map((row) => ({ rank: row.rank, userId: row.user_id, name: row.name, points: row.points }));

  let me: LeaderboardEntry | null = null;
  if (opts.meUserId) {
    const meRow = rows.find((row) => row.user_id === opts.meUserId);
    me = meRow ? { rank: meRow.rank, userId: meRow.user_id, name: meRow.name, points: meRow.points } : null;
  }

  return { entries, me };
}
