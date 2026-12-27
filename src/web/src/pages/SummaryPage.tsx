import { Link } from 'react-router-dom';
import { DEMO_MATCH_CONFIG } from '../../../shared/roster.js';
import type { Highlight } from '../../../shared/summary.js';
import { CricketBall } from '../components/CricketBall.js';
import { HeaderPill, PILL } from '../components/HeaderPill.js';
import { LaptopPage } from '../components/LaptopPage.js';
import { PlainPage } from '../components/PlainPage.js';
import { ScoreBar } from '../components/ScoreBar.js';
import { ErrorState, LoadingState } from '../components/states.js';
import { useInningsSummary } from '../lib/useInningsSummary.js';
import { useMatchResult } from '../lib/useMatchResult.js';
import { isLastMatch } from '../lib/summaryHeading.js';
import { useIsLaptop } from '../lib/useIsLaptop.js';
import { useLiveMatch } from '../lib/useLiveMatch.js';

const MATCH_ID = 'demo';

const { teamA, teamB } = DEMO_MATCH_CONFIG;
const otherTeam = (team: string) => (team === teamA.name ? teamB.name : teamA.name);

function TeamScore({ team, score, won }: { team: string; score: { runs: number; wickets: number; oversDisplay?: string }; won: boolean }) {
  return (
    <div className={`flex items-baseline justify-between gap-3 border-t border-[#3F7D88] py-2.5 ${won ? 'text-champagne' : ''}`}>
      <dt className="text-[19px] font-semibold">{team}</dt>
      <dd className="m-0 flex items-baseline gap-2.5 whitespace-nowrap font-khand">
        {score.oversDisplay && <span className="text-[20px] font-semibold leading-none">{score.oversDisplay} ov</span>}
        <span className="text-[48px] font-bold leading-none">
          {score.runs}/{score.wickets}
        </span>
      </dd>
    </div>
  );
}

/** "From 19 balls faced" adds nothing under a sentence that says "off 19 balls". */
function alreadySaid({ text, source }: Highlight): boolean {
  const balls = /^From (\d+ balls?) faced$/.exec(source)?.[1];
  return balls !== undefined && new RegExp(`\\boff ${balls}\\b`).test(text);
}

export function SummaryPage() {
  const live = useLiveMatch(MATCH_ID);
  const isLaptop = useIsLaptop();
  const { summary, status } = useInningsSummary(MATCH_ID, live);
  const result = useMatchResult(MATCH_ID, summary, live.allRoundBalls);

  // Until the match has loaded we can't tell whether this is about the last one.
  if (!summary || live.status === 'loading') {
    return (
      <PlainPage>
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
      </PlainPage>
    );
  }

  const byAi = summary.highlights.filter((h) => h.ai).length;
  const credit =
    byAi === 0
      ? 'Taken from the scorecard.'
      : byAi === summary.highlights.length
        ? 'Written by AI, checked against the scorecard.'
        : 'Partly written by AI, checked against the scorecard.';

  const page = (
    <div
      className="mx-auto flex h-full w-full flex-col overflow-y-auto font-mukta text-[15px] leading-[1.4] text-white lg:grid lg:min-h-0 lg:max-w-none lg:flex-1 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:grid-rows-[1fr_auto] lg:rounded-panel"
      style={{ background: 'linear-gradient(165deg, #052630 0%, #0F5C69 85%)' }}
    >
      <header className="relative z-10 box-border min-h-[290px] flex-none px-side-6 py-5 lg:row-span-2">
        <CricketBall size={400} className="-right-[235px] -top-[50px] lg:-bottom-[150px] lg:-left-[90px] lg:right-auto lg:top-auto" />
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-2">
          <p className="text-[17px] font-semibold">{isLastMatch(summary, live) ? 'Last match' : summary.innings === 1 ? 'Innings break' : 'Match over'}</p>
          <div className="flex items-center gap-2">
            <Link to="/" className={`${PILL} bg-peacock-deep`}>
              Back to live
            </Link>
            {!isLaptop && <HeaderPill />}
          </div>
        </div>
        {summary.innings === 2 ? (
          <>
            <h1 className="relative mt-5 font-khand text-[44px] font-bold leading-none">{summary.heading}</h1>
            <dl className="relative mt-6 max-w-[420px]">
              {result && <TeamScore team={otherTeam(summary.team)} score={result.first} won={result.first.runs > summary.runs} />}
              <TeamScore team={summary.team} score={{ ...summary, oversDisplay: result?.second.oversDisplay }} won={result !== null && summary.runs > result.first.runs} />
            </dl>
          </>
        ) : (
          <>
            <h1 className="relative mt-2.5 text-[20px] font-semibold leading-[1.2]">{summary.heading}</h1>
            <div className="relative mt-[18px] font-khand text-[128px] font-bold leading-[0.9]">
              {summary.runs}/{summary.wickets}
            </div>
            <p className="relative mt-1.5 text-[18px]">{summary.detail}</p>
          </>
        )}
      </header>

      <main className="flex flex-1 flex-col px-side-6 lg:justify-center lg:py-5 lg:pl-10">
        <h2 className="font-khand text-[23px] font-bold leading-[1.1]">How they got there</h2>
        <ol className="mt-1">
          {summary.highlights.map((h) => (
            <li key={h.kind} className="grid grid-cols-[112px_minmax(0,1fr)] items-center gap-3.5 border-b border-[#3F7D88] py-4">
              <span className="whitespace-nowrap font-khand text-[52px] font-bold leading-[0.9] text-champagne">{h.figure}</span>
              <span className="text-[17px] leading-[1.35]">
                {h.text}
                {!alreadySaid(h) && <span className="block text-[14px] text-[#DCEBEC]">{h.source}</span>}
              </span>
            </li>
          ))}
        </ol>
        <p className="my-3.5 text-[14px] text-[#DCEBEC]">{credit}</p>
      </main>

      <div className="flex-none px-side-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] lg:pl-10">
        <Link to="/predict" className="flex h-[52px] items-center justify-center rounded-xl bg-champagne px-5 font-khand text-[23px] font-bold leading-none text-ink">
          {live.openOver ? `Call over ${live.openOver.over}` : 'Call the next over'}
        </Link>
      </div>
    </div>
  );
  return isLaptop ? <LaptopPage scoreBar={<ScoreBar live={live} />}>{page}</LaptopPage> : page;
}
