import { Link } from 'react-router-dom';
import type { InningsSummary } from '../../../shared/summary.js';

/** On Live once an innings has ended, until the next one does. One line, so it never pushes the balls away. */
export function SummaryCard({ summary }: { summary: InningsSummary }) {
  const score = `${summary.runs}/${summary.wickets}`;
  return (
    <Link to="/summary" className="flex min-h-11 flex-none items-center gap-3 bg-peacock-deep px-5 py-2 text-white" aria-label={`Innings summary: ${summary.heading}${summary.innings === 1 ? ` ${score}` : ''}`}>
      <span className="min-w-0 flex-1 truncate font-semibold">
        {summary.heading}
        {summary.innings === 1 && ` ${score}`}
      </span>
      <span className="whitespace-nowrap font-semibold text-champagne">How they got there ›</span>
    </Link>
  );
}
