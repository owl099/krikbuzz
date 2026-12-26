import type { InningsSummary } from '../../../shared/summary.js';
import type { LiveMatchView } from './useLiveMatch.js';

/** Says so once the summary is about an earlier match, which is from the new match's first ball. */
export function summaryHeading(summary: InningsSummary, live: Pick<LiveMatchView, 'round' | 'hasAnyBallThisRound'>): string {
  const isOld = live.round !== null && live.hasAnyBallThisRound && summary.round < live.round;
  return isOld ? `Last match: ${summary.heading}` : summary.heading;
}
