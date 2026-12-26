import { Link } from 'react-router-dom';
import { ErrorState, LoadingState } from '../components/states.js';
import { useInningsSummary } from '../lib/useInningsSummary.js';
import { summaryHeading } from '../lib/summaryHeading.js';
import { useLiveMatch } from '../lib/useLiveMatch.js';

const MATCH_ID = 'demo';

export function SummaryPage() {
  const live = useLiveMatch(MATCH_ID);
  const { summary, status } = useInningsSummary(MATCH_ID, live);

  // Until the match has loaded we can't tell whether this is about the last one.
  if (!summary || live.status === 'loading') {
    return (
      <div className="mx-auto flex h-full max-w-[390px] lg:max-w-[720px] flex-col bg-white">
        {(status === 'loading' || (summary && live.status === 'loading')) && <LoadingState />}
        {status === 'error' && <ErrorState message="Could not load the innings summary." />}
        {status === 'ready' && !summary && (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center font-mukta">
            <p className="font-khand text-[23px] font-bold text-ink">No innings has ended yet</p>
            <p className="text-muted">The summary appears here as soon as one does.</p>
          </div>
        )}
        <Link to="/" className="flex h-[52px] flex-none items-center justify-center font-mukta font-semibold text-peacock">
          Back to live
        </Link>
      </div>
    );
  }

  const byAi = summary.highlights.filter((h) => h.ai).length;
  const credit =
    byAi === 0
      ? 'Taken from the scorecard.'
      : byAi === summary.highlights.length
        ? 'Written by AI, checked against the scorecard.'
        : 'Partly written by AI, checked against the scorecard.';

  return (
    <div
      className="mx-auto flex h-full max-w-[390px] lg:max-w-[720px] flex-col overflow-y-auto font-mukta text-[15px] leading-[1.4] text-white"
      style={{ background: 'linear-gradient(165deg, #052630 0%, #0F5C69 85%)' }}
    >
      <header className="relative box-border min-h-[290px] flex-none overflow-hidden px-6 py-5">
        <svg aria-hidden="true" width="400" height="400" viewBox="0 0 300 300" className="pointer-events-none absolute -right-[235px] -top-[50px]">
          <defs>
            <linearGradient id="summary-ball-grad" x1="0.15" y1="0.1" x2="0.85" y2="0.9">
              <stop offset="0" stopColor="#B8384A" />
              <stop offset="1" stopColor="#4E0F20" />
            </linearGradient>
          </defs>
          <circle cx="150" cy="150" r="150" fill="url(#summary-ball-grad)" />
          <path d="M88 14C140 90 140 210 88 286" fill="none" stroke="#E08A94" strokeWidth="2" />
          <path d="M78 18C130 92 130 208 78 282M98 10C150 88 150 212 98 290" fill="none" stroke="#F3D9DD" strokeWidth="7" strokeDasharray="2.5 8" opacity="0.75" />
        </svg>
        <div className="relative flex items-center justify-between">
          <p className="text-[17px] font-semibold">{summary.innings === 1 ? 'Innings break' : 'Match over'}</p>
          <Link to="/" className="-my-2 flex min-h-11 items-center rounded-full bg-peacock-deep px-4 font-semibold">
            Back to live
          </Link>
        </div>
        <h1 className="relative mt-2.5 text-[20px] font-semibold leading-[1.2]">{summaryHeading(summary, live)}</h1>
        <div className="relative mt-[18px] font-khand text-[128px] font-bold leading-[0.9]">
          {summary.runs}/{summary.wickets}
        </div>
        <p className="relative mt-1.5 text-[18px]">
          {summary.innings === 2 && `${summary.team}, `}
          {summary.detail}
        </p>
      </header>

      <main className="flex flex-1 flex-col px-6">
        <h2 className="font-khand text-[23px] font-bold leading-[1.1]">How they got there</h2>
        <ol className="mt-1">
          {summary.highlights.map((h) => (
            <li key={h.kind} className="grid grid-cols-[112px_minmax(0,1fr)] items-center gap-3.5 border-b border-[#3F7D88] py-4">
              <span className="whitespace-nowrap font-khand text-[52px] font-bold leading-[0.9] text-champagne">{h.figure}</span>
              <span className="text-[17px] leading-[1.35]">
                {h.text}
                <br />
                <span className="text-[14px] text-[#DCEBEC]">{h.source}</span>
              </span>
            </li>
          ))}
        </ol>
        <p className="my-3.5 text-[14px] text-[#DCEBEC]">{credit}</p>
      </main>

      <div className="flex-none px-6 pb-6">
        <Link to="/predict" className="flex h-[52px] items-center justify-center rounded-xl bg-champagne px-5 font-khand text-[23px] font-bold leading-none text-ink">
          {live.openOver ? `Call over ${live.openOver.over}` : 'Call the next over'}
        </Link>
      </div>
    </div>
  );
}
