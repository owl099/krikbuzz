import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BottomNav } from '../components/BottomNav.js';
import { OverAndCommentary } from '../components/Commentary.js';
import { CricketBall } from '../components/CricketBall.js';
import { HeaderPill } from '../components/HeaderPill.js';
import { LAPTOP_PANEL, LaptopPage } from '../components/LaptopPage.js';
import { SimulatedLabel } from '../components/SimulatedLabel.js';
import { ShortScorecard } from '../components/ShortScorecard.js';
import { apiFetch } from '../lib/api.js';
import { pluralize } from '../lib/format.js';
import { useIsLaptop } from '../lib/useIsLaptop.js';
import { useLiveMatch, type LiveMatchView } from '../lib/useLiveMatch.js';

const MATCH_ID = 'demo';

interface Match {
  id: string;
  teamA: string;
  teamB: string;
}

function MatchCard({ match, live }: { match: Match; live: LiveMatchView }) {
  return (
    <Link
      to="/"
      className="relative block overflow-hidden rounded-[18px] p-[18px] text-white no-underline"
      style={{ background: 'linear-gradient(120deg, #052630 0%, #0F5C69 85%)' }}
    >
      <CricketBall size={250} seam={false} className="-right-[90px] -top-10" />
      <span className="relative flex flex-wrap items-center gap-2 text-[14px] font-semibold">
        <span className="h-2 w-2 rounded-full bg-champagne" aria-hidden="true" />
        Live{live.innings && `, ${live.innings === 1 ? '1st' : '2nd'} innings`}
        <SimulatedLabel />
      </span>
      <h2 className="relative m-0 mt-2.5 text-[18px] font-semibold">
        {match.teamA} v {match.teamB}
      </h2>
      {live.scorecard && (
        <>
          <span className="relative block text-[16px]">
            {live.battingTeamName} in {live.scorecard.oversDisplay} ov
          </span>
          <span className="relative block font-khand text-[72px] font-bold leading-[0.95]">
            {live.scorecard.runs}/{live.scorecard.wickets}
          </span>
        </>
      )}
      {live.chaseStatus && (
        <span className="relative block text-[17px] font-semibold text-champagne">
          {live.chaseStatus.runsNeeded} needed off {pluralize(live.chaseStatus.ballsRemaining, 'ball')}
        </span>
      )}
      <span className="relative mt-4 flex h-[52px] items-center justify-center rounded-xl bg-champagne font-khand text-[23px] font-bold leading-none text-ink">Open match centre</span>
    </Link>
  );
}

export function MatchesPage() {
  // Follows the match, so the score here is the one on its own page. The simulator only ever runs this one.
  const live = useLiveMatch(MATCH_ID);
  const isLaptop = useIsLaptop();
  const [matches, setMatches] = useState<Match[] | null>(null);
  const [failed, setFailed] = useState(false);

  function load() {
    setFailed(false);
    apiFetch<{ matches: Match[] }>('/api/matches').then(
      (data) => setMatches(data.matches),
      () => setFailed(true),
    );
  }
  useEffect(load, []);

  const body = (
    <>
      {failed && (
        <p role="alert" className="m-0 text-muted">
          Could not load the matches.{' '}
          <button type="button" onClick={load} className="border-0 bg-transparent p-0 font-semibold text-peacock underline">
            Retry
          </button>
        </p>
      )}
      {!failed && matches === null && (
        <p role="status" className="m-0 text-muted">
          Loading…
        </p>
      )}
      {matches?.length === 0 && <p className="m-0 text-muted">No matches right now.</p>}
      <main className="grid gap-4">{matches?.map((match) => <MatchCard key={match.id} match={match} live={live} />)}</main>
    </>
  );

  if (isLaptop) {
    return (
      <LaptopPage>
        <h1 className="m-0 flex-none font-khand text-[30px] font-bold leading-none">Matches</h1>
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_340px] grid-rows-[minmax(0,1fr)] gap-4">
          <div className="flex min-h-0 flex-col gap-4 overflow-y-auto">
            <div className="flex-none">{body}</div>
            {live.status === 'ready' && (
              <div className={`${LAPTOP_PANEL} flex min-h-[260px] flex-1 flex-col`}>
                <OverAndCommentary live={live} />
              </div>
            )}
          </div>
          {live.status === 'ready' && <ShortScorecard live={live} />}
        </div>
      </LaptopPage>
    );
  }
  return (
    <div className="mx-auto flex h-full max-w-[390px] flex-col bg-white font-mukta text-[15px] leading-[1.4] text-ink">
      <header className="relative z-10 flex flex-none flex-wrap items-center justify-between gap-x-2 px-5 pb-3 pt-4">
        <h1 className="m-0 font-khand text-[40px] font-bold leading-[1.1]">Matches</h1>
        <HeaderPill />
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5">{body}</div>
      <BottomNav />
    </div>
  );
}
