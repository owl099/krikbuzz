import type { InningsSummary } from '../../../shared/summary.js';
import type { LiveMatchView } from './useLiveMatch.js';

type Now = Pick<LiveMatchView, 'round' | 'hasAnyBallThisRound'>;

/** True once the summary is about an earlier match, which is from the new match's first ball. */
export function isLastMatch(summary: InningsSummary, live: Now): boolean {
  return live.round !== null && live.hasAnyBallThisRound && summary.round < live.round;
}

export function summaryHeading(summary: InningsSummary, live: Now): string {
  return isLastMatch(summary, live) ? `Last match: ${summary.heading}` : summary.heading;
}
