import { Link, useLocation } from 'react-router-dom';
import type { LeaderboardView } from '../lib/useLeaderboard.js';
import type { LeaderboardEntry } from '../lib/useLiveMatch.js';

function Row({ entry, mine }: { entry: LeaderboardEntry; mine: boolean }) {
  return (
    <li
      aria-current={mine ? 'true' : undefined}
      className={`grid grid-cols-[34px_minmax(0,1fr)_auto] items-center px-3 py-2 ${
        mine ? 'sticky bottom-0 rounded-input bg-ink text-white' : 'border-b border-line'
      }`}
    >
      <span className="font-khand text-[21px] font-bold leading-none">{entry.rank}</span>
      <span className="truncate font-semibold">{mine ? 'You' : entry.name}</span>
      <span className="font-khand text-[23px] font-bold leading-none">{entry.points}</span>
    </li>
  );
}

/** `top` shows only that many rows, plus the fan's own, and links to the whole table on Predict. */
export function Leaderboard({ board, signedIn, top }: { board: LeaderboardView; signedIn: boolean; top?: number }) {
  const { pathname } = useLocation();
  const { me, failed, retry } = board;
  const entries = board.entries && top ? board.entries.slice(0, top) : board.entries;
  const meListed = me !== null && !!entries?.some((e) => e.userId === me.userId);

  return (
    <section aria-label="Leaderboard" className={top ? '' : 'pb-3.5'}>
      <div className="mb-1 flex items-baseline justify-between">
        <h2 className="m-0 font-khand text-[23px] font-bold leading-[1.1]">Leaderboard</h2>
        {top ? (
          <Link to="/predict" className="font-semibold text-peacock">
            Full table
          </Link>
        ) : (
          <span className="text-muted">Updates after each over</span>
        )}
      </div>

      {failed && (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-panel bg-soft py-1.5 pl-3.5 pr-1.5">
          <span className="font-semibold">Couldn’t load the leaderboard</span>
          <button type="button" onClick={retry} className="h-11 rounded-btn border-0 bg-ink px-4 font-bold text-white">
            Retry
          </button>
        </div>
      )}
      {!failed && entries === null && (
        <p role="status" className="m-0 py-2 text-muted">
          Loading…
        </p>
      )}
      {entries?.length === 0 && !me && (
        <div className="py-2 text-muted">
          <p className="m-0 font-semibold text-ink">No picks yet in this match</p>
          <p className="m-0">Fans who call an over appear here, and points are added when it ends. {signedIn ? 'Choose a range to be the first.' : 'Log in to be the first.'}</p>
        </div>
      )}

      {entries && (
        <ol className="m-0 list-none p-0">
          {entries.map((entry) => (
            <Row key={entry.userId} entry={entry} mine={entry.userId === me?.userId} />
          ))}
          {me && !meListed && <Row entry={me} mine />}
        </ol>
      )}

      {!signedIn && !top && (
        <Link
          to="/login"
          state={{ from: pathname }}
          className="sticky bottom-0 mt-1 flex min-h-11 items-center justify-center rounded-input bg-ink px-3 font-semibold text-white no-underline"
        >
          Log in to join the leaderboard
        </Link>
      )}
    </section>
  );
}
