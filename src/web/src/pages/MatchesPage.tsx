import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { HeaderPill } from '../components/HeaderPill.js';
import { apiFetch } from '../lib/api.js';
import { pluralize } from '../lib/format.js';
import { useLiveMatch } from '../lib/useLiveMatch.js';

interface Match {
  id: string;
  teamA: string;
  teamB: string;
}

/** Follows the match live, so the score here is the one on its own page. */
function MatchCard({ match }: { match: Match }) {
  const live = useLiveMatch(match.id);
  return (
    <Link
      to="/"
      className="relative block overflow-hidden rounded-[18px] p-[18px] text-white no-underline"
      style={{ background: 'linear-gradient(120deg, #052630 0%, #0F5C69 85%)' }}
    >
      <svg aria-hidden="true" width="250" height="250" viewBox="0 0 300 300" className="pointer-events-none absolute -right-[90px] -top-10">
        <defs>
          <linearGradient id="matches-ball-grad" x1="0.15" y1="0.1" x2="0.85" y2="0.9">
            <stop offset="0" stopColor="#B8384A" />
            <stop offset="1" stopColor="#4E0F20" />
          </linearGradient>
        </defs>
        <circle cx="150" cy="150" r="150" fill="url(#matches-ball-grad)" />
        <path d="M78 18C130 92 130 208 78 282M98 10C150 88 150 212 98 290" fill="none" stroke="#F3D9DD" strokeWidth="7" strokeDasharray="2.5 8" opacity="0.75" />
      </svg>
      <span className="relative flex items-center gap-2 text-[14px] font-semibold">
        <span className="h-2 w-2 rounded-full bg-champagne" aria-hidden="true" />
        Live{live.innings && `, ${live.innings === 1 ? '1st' : '2nd'} innings`}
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

  return (
    <div className="mx-auto flex min-h-full max-w-[390px] flex-col px-5 py-5 font-mukta text-[15px] leading-[1.4] text-ink lg:max-w-[960px]">
      <header className="mb-4 flex flex-wrap items-center justify-between gap-x-2">
        <h1 className="m-0 font-khand text-[40px] font-bold leading-[1.1]">Matches</h1>
        <HeaderPill />
      </header>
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
      <main className="grid gap-4 lg:grid-cols-2">{matches?.map((match) => <MatchCard key={match.id} match={match} />)}</main>
    </div>
  );
}
