import { SLOW_MS, type SendTimes } from '../ws/hub.js';

export interface BallTiming {
  matchId: string;
  seq: number;
  round: number;
  /** Getting a connection, opening the transaction and winning the match row's lock. */
  lockMs: number;
  /** Everything from holding the lock to the commit. */
  saveMs: number;
  /** From the commit to each client's send being written out. */
  send: SendTimes;
  overScored: boolean;
  newRound: boolean;
  archive: boolean;
}

/** Explains a ball that took over 200ms from start to its last client. Quiet otherwise. */
export function logIfSlow(t: BallTiming): void {
  const total = t.lockMs + t.saveMs + t.send.slowestMs;
  if (total <= SLOW_MS) return;
  const yesNo = (value: boolean) => (value ? 'yes' : 'no');
  // eslint-disable-next-line no-console
  console.warn(
    `[slow-ball] match ${t.matchId} seq ${t.seq} round ${t.round}: ${Math.round(total)}ms total = ` +
      `lock wait ${Math.round(t.lockMs)}ms + save ${Math.round(t.saveMs)}ms + send ${Math.round(t.send.slowestMs)}ms; ` +
      `${t.send.slowClients} of ${t.send.clients} clients over ${SLOW_MS}ms to send; ` +
      `over scored: ${yesNo(t.overScored)}, new round: ${yesNo(t.newRound)}, archive running: ${yesNo(t.archive)}`,
  );
}

// The latest archive per match. One runs after the ball that started a new
// round, so it can overlap that ball's sends, or a later ball entirely.
const archives = new Map<string, { endedAt: number | null }>();

export async function trackArchive(matchId: string, archive: Promise<void>): Promise<void> {
  const entry: { endedAt: number | null } = { endedAt: null };
  archives.set(matchId, entry);
  try {
    await archive;
  } finally {
    entry.endedAt = performance.now();
  }
}

/** Was an archive running at any point since `startedAt`? */
export function archiveRanDuring(matchId: string, startedAt: number): boolean {
  const last = archives.get(matchId);
  return last !== undefined && (last.endedAt === null || last.endedAt >= startedAt);
}
