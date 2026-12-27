import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { Bucket, OpenOver } from '../../../shared/predictions.js';
import { useAuth } from '../lib/auth-context.js';
import { apiFetch, ApiError } from '../lib/api.js';
import { bucketLabel, pluralize } from '../lib/format.js';
import type { MyPicks } from '../lib/useMyPicks.js';
import { clearPendingPick, readPendingPick, savePendingPick } from '../lib/pendingPick.js';

const BUCKETS: Bucket[] = ['0-5', '6-10', '11+'];

export function PredictWidget({
  matchId,
  openOver,
  myPicks,
  large = false,
  className = '',
}: {
  matchId: string;
  openOver: OpenOver | null;
  myPicks: MyPicks;
  /** The Predict screen's bigger version of the same panel. */
  large?: boolean;
  className?: string;
}) {
  const { auth } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [selected, setSelected] = useState<Bucket | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const retriedRef = useRef(false);
  const prevOpenOverKeyRef = useRef<string | null>(null);

  const openOverKey = openOver ? `${openOver.round}-${openOver.innings}-${openOver.over}` : null;

  useEffect(() => {
    if (openOverKey !== prevOpenOverKeyRef.current) {
      prevOpenOverKeyRef.current = openOverKey;
      setSelected(null);
      setErrorMessage(null);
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

  if (!openOver) return null;

  const savedPick = myPicks.picks.find((p) => p.round === openOver.round && p.innings === openOver.innings && p.over === openOver.over) ?? null;
  const displayBucket = savedPick?.bucket ?? selected;

  return (
    <section aria-label="Predict the next over" className={`flex-none bg-champagne font-mukta ${large ? 'rounded-[16px] px-4 pb-4 pt-3.5' : 'rounded-panel px-3.5 pb-3.5 pt-3'} ${className}`}>
      <div className="flex items-baseline justify-between">
        <h2 className={`m-0 font-khand font-bold leading-[1.1] text-ink ${large ? 'text-[28px]' : 'text-[23px]'}`}>Runs in over {openOver.over}?</h2>
        <span className={`font-semibold text-ink ${large ? 'text-[15px]' : 'text-[14px]'}`}>
          {openOver.ballsToLock > 0 ? `Locks in ${pluralize(openOver.ballsToLock, 'ball')}` : 'Locking…'}
        </span>
      </div>

      <div className={`grid grid-cols-3 gap-2 ${large ? 'mt-2.5' : 'mt-2'}`}>
        {BUCKETS.map((bucket) => (
          <button
            key={bucket}
            type="button"
            aria-pressed={displayBucket === bucket}
            disabled={!!savedPick}
            onClick={() => setSelected(bucket)}
            className={`border-2 border-ink font-khand font-bold leading-none ${large ? 'h-14 rounded-btn text-[27px]' : 'h-12 rounded-input text-[23px]'} ${
              displayBucket === bucket ? 'bg-ink text-white' : 'bg-transparent text-ink'
            }`}
          >
            {bucketLabel(bucket)}
          </button>
        ))}
      </div>

      {!savedPick && (
        <button
          type="button"
          disabled={!selected || saving}
          onClick={() => selected && submitPick(selected)}
          className="mt-2.5 h-11 w-full rounded-btn border-0 bg-ink font-mukta text-[15px] font-bold text-white disabled:opacity-50"
        >
          {saving ? 'Saving…' : 'Save pick'}
        </button>
      )}

      {errorMessage && (
        <p role="alert" className="mt-2 font-mukta text-[14px] font-semibold text-wicket">
          {errorMessage}
        </p>
      )}
      <p aria-live="polite" className={`m-0 font-semibold text-ink ${savedPick ? (large ? 'mt-2.5 text-[15px]' : 'mt-2 text-[14px]') : ''}`}>
        {savedPick && `${bucketLabel(savedPick.bucket)} saved. 10 points if right, 3 if one bucket out.`}
      </p>
    </section>
  );
}
