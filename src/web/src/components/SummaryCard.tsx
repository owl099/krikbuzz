import { Link } from 'react-router-dom';
import type { InningsSummary } from '../../../shared/summary.js';

/** On Live once an innings has ended, until the next one does. Two lines at most, so it never pushes the balls away. */
export function SummaryCard({ summary, heading }: { summary: InningsSummary; heading: string }) {
  const score = `${summary.runs}/${summary.wickets}`;
  return (
    <Link to="/summary" className="flex min-h-11 flex-none items-center gap-3 bg-peacock-deep px-5 py-2 text-white" aria-label={`Innings summary: ${heading}${summary.innings === 1 ? ` ${score}` : ''}`}>
      <span className="min-w-0 flex-1 font-semibold leading-[1.3]">
        {heading}
        {summary.innings === 1 && ` ${score}`}
      </span>
      <span className="whitespace-nowrap font-semibold text-champagne">How they got there ›</span>
    </Link>
  );
}
