import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { Bucket, OpenOver } from '../../../shared/predictions.js';
import { useAuth } from '../lib/auth-context.js';
import { apiFetch, ApiError } from '../lib/api.js';
import { bucketLabel, pluralize } from '../lib/format.js';
import type { MyPicks } from '../lib/useMyPicks.js';
import { clearPendingPick, readPendingPick, savePendingPick } from '../lib/pendingPick.js';

const BUCKETS: Bucket[] = ['0-5', '6-10', '11+'];
const RULE = 'Right range 10 points, next to it 3.';

export function PredictWidget({
  matchId,
  openOver,
  myPicks,
  large = false,
  compact = false,
  className = '',
}: {
  matchId: string;
  openOver: OpenOver | null;
  myPicks: MyPicks;
  /** The Predict screen's bigger version of the same panel. */
  large?: boolean;
  /** Live on a phone: the ranges stay hidden until asked for, and again once one is saved, to leave room for the balls. */
  compact?: boolean;
  className?: string;
}) {
  const { auth } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [selected, setSelected] = useState<Bucket | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [opened, setOpened] = useState(false);
  const [askedToChoose, setAskedToChoose] = useState(false);
  const rangesRef = useRef<HTMLDivElement>(null);
  const retriedRef = useRef(false);
  const prevOpenOverKeyRef = useRef<string | null>(null);

  const openOverKey = openOver ? `${openOver.round}-${openOver.innings}-${openOver.over}` : null;

  useEffect(() => {
    if (openOverKey !== prevOpenOverKeyRef.current) {
      prevOpenOverKeyRef.current = openOverKey;
      setSelected(null);
      setErrorMessage(null);
      setAskedToChoose(false);
    }
  }, [openOverKey]);

  async function submitPick(bucket: Bucket) {
    if (!openOver) return;
    if (!auth) {
      savePendingPick({ matchId, round: openOver.round, innings: openOver.innings, over: openOver.over, bucket });
      navigate('/login', { state: { from: pathname } });
      return;
    }
    setSaving(true);
    setErrorMessage(null);
    try {
      await apiFetch(`/api/matches/${matchId}/predictions`, {
        method: 'POST',
        token: auth.token,
        body: { innings: openOver.innings, over: openOver.over, bucket },
      });
      setOpened(false);
      myPicks.addSaved({ round: openOver.round, innings: openOver.innings, over: openOver.over, bucket, points: null, actualRuns: null });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        savePendingPick({ matchId, round: openOver.round, innings: openOver.innings, over: openOver.over, bucket });
        navigate('/login', { state: { from: pathname } });
        return;
      }
      setErrorMessage(err instanceof ApiError ? err.message : 'Could not save your pick. Try again.');
    } finally {
      setSaving(false);
    }
  }

  // Returning from login: retry the stashed pick only if it still matches
  // the currently open over; otherwise tell the fan it moved on.
  useEffect(() => {
    if (!auth || !openOver || retriedRef.current) return;
    const pending = readPendingPick();
    if (!pending || pending.matchId !== matchId) return;
    retriedRef.current = true;
    clearPendingPick();
    if (pending.round === openOver.round && pending.innings === openOver.innings && pending.over === openOver.over) {
      setSelected(pending.bucket);
      void submitPick(pending.bucket);
    } else {
      setErrorMessage(`That over has already started — pick again for over ${openOver.over}.`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth, openOver, matchId]);

  // "Choose a range" takes the fan to the ranges, which may only just have appeared.
  useEffect(() => {
    if (askedToChoose) rangesRef.current?.querySelector('button')?.focus();
  }, [askedToChoose]);

  if (!openOver) return null;

  const savedPick = myPicks.picks.find((p) => p.round === openOver.round && p.innings === openOver.innings && p.over === openOver.over) ?? null;
  const displayBucket = savedPick?.bucket ?? selected;
  const showRanges = !compact || (!savedPick && (opened || selected !== null));
  const small = large ? 'text-[15px] max-[359px]:text-[14px]' : 'text-[14px]';

  function tapButton() {
    if (saving) return;
    if (selected) void submitPick(selected);
    else if (!auth) navigate('/login', { state: { from: pathname } });
    else {
      setOpened(true);
      setAskedToChoose(true);
      rangesRef.current?.querySelector('button')?.focus();
    }
  }

  return (
    <section aria-label="Predict the next over" className={`flex-none bg-champagne font-mukta text-ink ${large ? 'rounded-[16px] px-4 pb-4 pt-3.5' : compact ? 'rounded-panel px-3.5 py-2.5' : 'rounded-panel px-3.5 pb-3.5 pt-3'} ${className}`}>
      <div className="flex items-baseline justify-between gap-2">
        <h2 className={`m-0 font-khand font-bold leading-[1.1] ${large ? 'text-[28px] max-[359px]:text-[24px]' : 'text-[23px]'}`}>
          {compact && savedPick ? `Over ${openOver.over}: ${bucketLabel(savedPick.bucket)} saved` : `Runs in over ${openOver.over}?`}
        </h2>
        <span className={`whitespace-nowrap font-semibold ${small}`}>
          {openOver.ballsToLock > 0 ? `Locks in ${pluralize(openOver.ballsToLock, 'ball')}` : 'Locking…'}
        </span>
      </div>
      {!compact && <p className={`m-0 mt-0.5 ${small}`}>{RULE}</p>}

      {showRanges && (
        <div ref={rangesRef} role="group" aria-label="Ranges" className="mt-2 grid grid-cols-3 gap-2">
          {BUCKETS.map((bucket) => (
            <button
              key={bucket}
              type="button"
              aria-pressed={displayBucket === bucket}
              disabled={!!savedPick}
              onClick={() => setSelected(bucket)}
              className={`border-2 border-ink font-khand font-bold leading-none ${large ? 'h-14 rounded-btn text-[27px]' : compact ? 'h-11 rounded-input text-[23px]' : 'h-12 rounded-input text-[23px]'} ${
                displayBucket === bucket ? 'bg-ink text-white' : 'bg-transparent text-ink'
              }`}
            >
              {bucketLabel(bucket)}
            </button>
          ))}
        </div>
      )}

      {!savedPick && (
        <div className={compact ? 'mt-1.5 flex items-center justify-between gap-3' : 'mt-2.5'}>
          {compact && <p className="m-0 text-[14px] leading-[1.3] [text-wrap:balance]">{RULE}</p>}
          <button
            type="button"
            onClick={tapButton}
            className={`h-11 rounded-btn border-0 bg-ink px-4 font-mukta text-[15px] font-bold text-white ${compact ? 'flex-none' : 'w-full'}`}
          >
            {saving ? 'Saving…' : !auth ? 'Log in to play' : selected ? 'Save pick' : 'Choose a range'}
          </button>
        </div>
      )}

      {errorMessage && (
        <p role="alert" className="m-0 mt-2 text-[14px] font-semibold text-wicket">
          {errorMessage}
        </p>
      )}
      <p aria-live="polite" className={`m-0 font-semibold empty:hidden ${small} ${compact ? '' : 'mt-2'} ${compact && savedPick ? 'sr-only' : ''}`}>
        {savedPick ? `${bucketLabel(savedPick.bucket)} saved for over ${openOver.over}.` : askedToChoose && !selected ? 'Tap 0–5, 6–10 or 11+.' : ''}
      </p>
    </section>
  );
}
