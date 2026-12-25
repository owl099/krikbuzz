export type Bucket = '0-5' | '6-10' | '11+';

const BUCKET_ORDER: Bucket[] = ['0-5', '6-10', '11+'];

export function isBucket(value: unknown): value is Bucket {
  return value === '0-5' || value === '6-10' || value === '11+';
}

export function bucketFor(runs: number): Bucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

/** 10 for the right bucket, 3 for a bucket directly beside it, 0 otherwise. */
export function pointsFor(picked: Bucket, actual: Bucket): number {
  const diff = Math.abs(BUCKET_ORDER.indexOf(picked) - BUCKET_ORDER.indexOf(actual));
  if (diff === 0) return 10;
  if (diff === 1) return 3;
  return 0;
}

export interface OpenOver {
  round: number;
  innings: number;
  over: number;
  /** Legal balls remaining before the currently in-progress over finishes and this one locks. */
  ballsToLock: number;
}

export interface MatchForOpenOver {
  round: number;
  innings: number;
  oversLimit: number;
}

export interface BallForOpenOver {
  over: number;
  isLegal: boolean;
}

/**
 * The single over a fan can predict right now, derived purely from this
 * innings' saved balls — never from in-memory state. An over locks the
 * instant ANY ball of it exists, wide/no-ball included, so this counts
 * every ball touching an over, not just legal ones.
 *
 * During the last over of either innings — once its first ball (including
 * a wide) has been bowled — the open over jumps ahead early: innings 1's
 * last over opens innings 2 over 1, and innings 2's last over opens over 1
 * of the NEXT round. Without this, fans would only get the ~2.5s between
 * that over ending and the match moving on to make a pick.
 */
export function computeOpenOver(match: MatchForOpenOver, currentInningsBalls: BallForOpenOver[]): OpenOver | null {
  if (match.oversLimit <= 0) return null;

  const maxOver0 = currentInningsBalls.length === 0 ? -1 : Math.max(...currentInningsBalls.map((b) => b.over));
  const legalInMaxOver =
    maxOver0 === -1 ? 0 : currentInningsBalls.filter((b) => b.over === maxOver0 && b.isLegal).length;
  const ballsToLock = maxOver0 === -1 ? 0 : Math.max(0, 6 - legalInMaxOver);
  const candidate0 = maxOver0 + 1;

  if (candidate0 < match.oversLimit) {
    return { round: match.round, innings: match.innings, over: candidate0 + 1, ballsToLock };
  }
  if (match.innings === 1) {
    return { round: match.round, innings: 2, over: 1, ballsToLock };
  }
  return { round: match.round + 1, innings: 1, over: 1, ballsToLock };
}

/**
 * True when a still-unscored pick's over can now never be scored: the
 * innings it was for ended (overs ran out, all out, or the target was
 * reached) before that over was ever bowled, so `overEnded` never fired
 * for it. Compares strictly by (round, innings) order — a pick for the
 * innings/round still in progress, or for one not reached yet (the open
 * over), is never orphaned; only one the match has moved past is.
 */
export function isPickOrphaned(
  pick: { round: number; innings: number; points: number | null },
  current: { round: number; innings: number },
): boolean {
  if (pick.points !== null) return false;
  if (pick.round < current.round) return true;
  if (pick.round === current.round && pick.innings < current.innings) return true;
  return false;
}
