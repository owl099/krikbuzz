import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Bucket, OpenOver } from '../../../shared/predictions.js';
import { useAuth } from '../lib/auth-context.js';
import { apiFetch, ApiError } from '../lib/api.js';
import { clearPendingPick, readPendingPick, savePendingPick } from '../lib/pendingPick.js';

interface MyPick {
  round: number;
  innings: number;
  over: number;
  bucket: Bucket;
  points: number | null;
}

const BUCKETS: Bucket[] = ['0-5', '6-10', '11+'];

export function PredictWidget({ matchId, openOver }: { matchId: string; openOver: OpenOver | null }) {
  const { auth } = useAuth();
  const navigate = useNavigate();
  const [selected, setSelected] = useState<Bucket | null>(null);
  const [myPicks, setMyPicks] = useState<MyPick[]>([]);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const retriedRef = useRef(false);
  const prevOpenOverKeyRef = useRef<string | null>(null);

  const openOverKey = openOver ? `${openOver.round}-${openOver.innings}-${openOver.over}` : null;

  useEffect(() => {
    if (!auth) {
      setMyPicks([]);
      return;
    }
    let cancelled = false;
    apiFetch<{ picks: MyPick[] }>(`/api/matches/${matchId}/predictions/mine`, { token: auth.token })
      .then((data) => {
        if (!cancelled) setMyPicks(data.picks);
      })
      .catch(() => {
        // Non-fatal: "already picked" just won't be pre-filled this time.
      });
    return () => {
      cancelled = true;
    };
  }, [auth, matchId, openOverKey]);

  useEffect(() => {
    if (openOverKey !== prevOpenOverKeyRef.current) {
      prevOpenOverKeyRef.current = openOverKey;
      setSelected(null);
      setSavedMessage(null);
      setErrorMessage(null);
    }
  }, [openOverKey]);

  async function submitPick(bucket: Bucket) {
    if (!openOver) return;
    if (!auth) {
      savePendingPick({ matchId, round: openOver.round, innings: openOver.innings, over: openOver.over, bucket });
      navigate('/login');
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
      setSavedMessage('Pick saved.');
      setMyPicks((prev) => [...prev, { round: openOver.round, innings: openOver.innings, over: openOver.over, bucket, points: null }]);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        savePendingPick({ matchId, round: openOver.round, innings: openOver.innings, over: openOver.over, bucket });
        navigate('/login');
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

  const savedPick = myPicks.find((p) => p.round === openOver.round && p.innings === openOver.innings && p.over === openOver.over) ?? null;
  const displayBucket = savedPick?.bucket ?? selected;

  return (
    <section aria-label="Predict the next over" className="mx-4 rounded-panel bg-champagne px-3.5 pb-3.5 pt-3 font-mukta">
      <div className="flex items-baseline justify-between">
        <h2 className="m-0 font-khand text-[23px] font-bold leading-[1.1] text-ink">Runs in over {openOver.over}?</h2>
        <span className="text-[14px] font-semibold text-ink">
          {savedPick
            ? 'Saved'
            : openOver.ballsToLock > 0
              ? `Locks in ${openOver.ballsToLock} ball${openOver.ballsToLock === 1 ? '' : 's'}`
              : 'Locking…'}
        </span>
      </div>

      <div className="mt-2 grid grid-cols-3 gap-2">
        {BUCKETS.map((bucket) => (
          <button
            key={bucket}
            type="button"
            aria-pressed={displayBucket === bucket}
            disabled={!!savedPick}
            onClick={() => setSelected(bucket)}
            className={`h-12 rounded-input border-2 border-ink font-khand text-[23px] font-bold leading-none disabled:opacity-80 ${
              displayBucket === bucket ? 'bg-ink text-white' : 'bg-transparent text-ink'
            }`}
          >
            {bucket}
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
      {savedMessage && !errorMessage && <p className="mt-2 font-mukta text-[14px] font-semibold text-ink">{savedMessage}</p>}
    </section>
  );
}
