import { isPickOrphaned, type Bucket } from '../../../shared/predictions.js';

export interface MyPick {
  round: number;
  innings: number;
  over: number;
  bucket: Bucket;
  points: number | null;
  actualRuns: number | null;
}

type OverKey = Pick<MyPick, 'round' | 'innings' | 'over'>;

interface PickBall {
  round: number;
  innings: number;
  over: number;
  isLegal: boolean;
  batterRuns: number;
  extraRuns: number;
}

export type CurrentCard =
  | { kind: 'locked'; pick: MyPick; runsSoFar: number; ballsLeft: number }
  | { kind: 'not_bowled'; pick: MyPick };

export function samePick(a: OverKey, b: OverKey): boolean {
  return a.round === b.round && a.innings === b.innings && a.over === b.over;
}

function compareOvers(a: OverKey, b: OverKey): number {
  return a.round - b.round || a.innings - b.innings || a.over - b.over;
}

/**
 * The two cards under the predict panel. `current` is the pick for the over
 * being bowled now, its runs and balls left counted from the live balls on
 * the page; failing that, a pick for an over the innings ended before
 * reaching -- judged against `asOf`, where the match was when the picks were
 * requested, so one whose points just haven't arrived yet is never called
 * "not bowled". `lastScored` is the latest pick with points.
 */
export function derivePickCards(
  { picks, asOf }: { picks: MyPick[]; asOf: { round: number; innings: number } | null },
  live: { round: number; innings: number; allRoundBalls: PickBall[] },
): { current: CurrentCard | null; lastScored: MyPick | null } {
  const newestFirst = [...picks].sort((a, b) => compareOvers(b, a));
  const lastScored = newestFirst.find((p) => p.points !== null) ?? null;

  const lastBall = live.allRoundBalls[live.allRoundBalls.length - 1];
  if (lastBall && lastBall.round === live.round && lastBall.innings === live.innings) {
    // balls.over is 0-indexed, a pick's over is 1-indexed.
    const over = { round: live.round, innings: live.innings, over: lastBall.over + 1 };
    const pick = picks.find((p) => p.points === null && samePick(p, over));
    if (pick) {
      const overBalls = live.allRoundBalls.filter((b) => b.innings === live.innings && b.over === lastBall.over);
      return {
        current: {
          kind: 'locked',
          pick,
          runsSoFar: overBalls.reduce((sum, b) => sum + b.batterRuns + b.extraRuns, 0),
          ballsLeft: Math.max(0, 6 - overBalls.filter((b) => b.isLegal).length),
        },
        lastScored,
      };
    }
  }

  const orphan = asOf ? newestFirst.find((p) => isPickOrphaned(p, asOf) && p.actualRuns === null) : undefined;
  const stillNews = orphan && (!lastScored || compareOvers(orphan, lastScored) > 0);
  return { current: stillNews ? { kind: 'not_bowled', pick: orphan } : null, lastScored };
}
