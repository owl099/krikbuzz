import { and, eq, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { matches, predictions, users } from '../db/schema.js';

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  points: number;
}

/**
 * The current round's leaderboard: every fan with at least one prediction
 * this round, including ones stuck on 0 points (a wrong bucket, or an over
 * not scored yet) — never dropped just because their total is zero. Ties
 * share a rank (1, 1, 3 — not 1, 1, 2).
 */
export async function getLeaderboard(db: Db, matchId: string): Promise<LeaderboardEntry[]> {
  const matchRow = await db.query.matches.findFirst({ where: eq(matches.id, matchId) });
  if (!matchRow) return [];

  const rows = await db
    .select({
      userId: predictions.userId,
      name: users.name,
      points: sql<number>`coalesce(sum(coalesce(${predictions.points}, 0)), 0)::int`,
    })
    .from(predictions)
    .innerJoin(users, eq(predictions.userId, users.id))
    .where(and(eq(predictions.matchId, matchId), eq(predictions.round, matchRow.round)))
    .groupBy(predictions.userId, users.name);

  return rankEntries(rows);
}

function rankEntries(rows: { userId: string; name: string; points: number }[]): LeaderboardEntry[] {
  const sorted = [...rows].sort((a, b) => b.points - a.points || a.name.localeCompare(b.name));
  return sorted.map((row) => ({
    rank: 1 + sorted.filter((other) => other.points > row.points).length,
    userId: row.userId,
    name: row.name,
    points: row.points,
  }));
}
