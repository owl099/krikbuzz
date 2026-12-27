import { useEffect, useRef, useState } from 'react';
import type { AlertChoices, SavedAlerts } from '../../../shared/alerts.js';
import { ApiError } from '../lib/api.js';
import { useAuth } from '../lib/auth-context.js';
import { alertsProblem, getPublicKey, getSavedAlerts, turnOffAlerts, turnOnAlerts, type AlertsProblem } from '../lib/push.js';

const TOO_LONG_MS = 10_000;

/** "Alert me" on Live, for fans who are logged in. Not there at all when the server has no push keys. */
export function AlertButton({ matchId, round }: { matchId: string; round: number | null }) {
  const { auth } = useAuth();
  const token = auth?.token ?? null;
  const [publicKey, setPublicKey] = useState<string | null>(null);
  const [saved, setSaved] = useState<SavedAlerts | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!token) return;
    let current = true;
    getPublicKey().then((key) => current && setPublicKey(key), () => {});
    getSavedAlerts(matchId, token).then((alerts) => current && setSaved(alerts), () => {});
    return () => {
      current = false;
      setPublicKey(null);
      setSaved(null);
    };
  }, [matchId, token]);

  if (!token || !publicKey) return null;
  // Alerts end with their match. The server can be a moment ahead of this page.
  const on = saved !== null && round !== null && saved.round >= round ? saved : null;
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className={`relative ml-auto whitespace-nowrap rounded-full border-0 px-3 py-1 font-mukta text-[14px] font-semibold after:absolute after:-inset-2 after:content-[''] ${on ? 'bg-peacock-deep text-white' : 'bg-champagne text-ink'}`}
      >
        {on ? 'Alerts on' : 'Alert me'}
      </button>
      {open && <AlertDialog matchId={matchId} token={token} publicKey={publicKey} on={on} onChange={setSaved} onClose={() => setOpen(false)} />}
    </>
  );
}

const PROBLEMS: Record<Exclude<AlertsProblem, null>, string> = {
  'add-to-home-screen': '',
  unsupported: 'This browser can’t show alerts. Try a recent version of Chrome, Edge, Firefox or Safari.',
  blocked: 'Notifications are blocked for this site. Allow them in your browser’s site settings (on an iPhone: Settings, then Notifications), then come back and try again.',
};

function AlertDialog(props: { matchId: string; token: string; publicKey: string; on: SavedAlerts | null; onChange: (saved: SavedAlerts | null) => void; onClose: () => void }) {
  const { matchId, token, publicKey, on, onChange, onClose } = props;
  const ref = useRef<HTMLDialogElement>(null);
  const [choices, setChoices] = useState<AlertChoices>(on ? { wickets: on.wickets, sixes: on.sixes } : { wickets: true, sixes: false });
  const [problem, setProblem] = useState(alertsProblem);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [slow, setSlow] = useState(false);
  const lastTry = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => ref.current?.showModal(), []);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    // They may have just allowed it in the settings.
    const check = () => setProblem(alertsProblem());
    window.addEventListener('focus', check);
    return () => window.removeEventListener('focus', check);
  }, []);

  /** The browser gives no way to stop a slow try, so it's left running: if it gets there after all, that counts, unless a newer try has begun. */
  async function run(tooLong: string, work: (stillWanted: () => boolean) => Promise<SavedAlerts | null>) {
    const thisTry = ++lastTry.current;
    const isLatest = () => lastTry.current === thisTry;
    setBusy(true);
    setSlow(false);
    setError(null);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      setBusy(false);
      setSlow(true);
      setError(tooLong);
    }, TOO_LONG_MS);
    try {
      const saved = await work(isLatest);
      if (!isLatest()) return;
      onChange(saved);
      onClose();
    } catch (err) {
      if (!isLatest()) return;
      setSlow(false);
      if (err instanceof ApiError) setError(err.status === 401 ? 'Your login has ended. Log in again to change alerts.' : err.message);
      else setError(alertsProblem() === 'blocked' ? null : 'Couldn’t reach the alert service. Check your connection and try again.');
    } finally {
      if (isLatest()) {
        clearTimeout(timer.current);
        setProblem(alertsProblem());
        setBusy(false);
      }
    }
  }

  function save() {
    void run('This is taking too long. If your browser is asking about notifications, choose Allow. Otherwise check your connection and try again.', async (stillWanted) => {
      // Asked first, straight from the tap: Safari refuses otherwise.
      const permission = await Notification.requestPermission();
      if (permission === 'default') throw new ApiError(0, 'Alerts need your permission. Tap the button again and choose Allow.');
      if (permission === 'denied') throw new Error('blocked');
      return turnOnAlerts(matchId, token, publicKey, choices, stillWanted);
    });
  }

  const row = (name: keyof AlertChoices, label: string) => (
    <label className="flex min-h-11 items-center gap-3 text-[17px] font-semibold">
      <input type="checkbox" className="h-5 w-5 accent-peacock" checked={choices[name]} disabled={busy} onChange={(e) => setChoices({ ...choices, [name]: e.target.checked })} />
      {label}
    </label>
  );

  return (
    <dialog
      ref={ref}
      aria-labelledby="alerts-title"
      onClose={onClose}
      onClick={(e) => e.target === ref.current && ref.current?.close()}
      className="m-auto w-[calc(100%-32px)] max-w-[358px] rounded-panel border-0 bg-white p-0 font-mukta text-[15px] leading-[1.4] text-ink backdrop:bg-black/50"
    >
      <div className="flex flex-col gap-3 p-5">
        <h2 id="alerts-title" className="m-0 font-khand text-[23px] font-bold leading-none">
          Match alerts
        </h2>
        {problem === 'add-to-home-screen' ? (
          <>
            <p className="m-0">On an iPhone or iPad, alerts work once Krikbuzz Live is on your Home Screen:</p>
            <ol className="m-0 flex list-decimal flex-col gap-1.5 pl-5">
              <li>Tap the Share button in your browser.</li>
              <li>Choose “Add to Home Screen”, then “Add”.</li>
              <li>Open Krikbuzz from the new icon, log in, and tap “Alert me” again.</li>
            </ol>
            <p className="m-0 text-muted">Needs iOS 16.4 or later.</p>
          </>
        ) : problem ? (
          <p role="alert" className="m-0 font-semibold">
            {PROBLEMS[problem]}
          </p>
        ) : (
          <>
            <p className="m-0 text-muted">For this match only, even when the app is closed.</p>
            <div>
              {row('wickets', 'Wickets')}
              {row('sixes', 'Sixes')}
            </div>
            {error && (
              <p role="alert" className="m-0 font-semibold text-wicket">
                {error}
              </p>
            )}
            <button type="button" onClick={save} disabled={busy || !(choices.wickets || choices.sixes)} className="min-h-11 rounded-btn border-0 bg-champagne font-khand text-[20px] font-bold text-ink disabled:opacity-50">
              {busy ? 'One moment…' : slow ? 'Try again' : on ? 'Save' : 'Turn on alerts'}
            </button>
          </>
        )}
        {on && (
          <button type="button" disabled={busy} onClick={() => void run('Turning alerts off is taking too long. Check your connection and try again.', async () => (await turnOffAlerts(matchId, token), null))} className="min-h-11 rounded-btn border border-solid border-line bg-white font-semibold text-ink disabled:opacity-50">
            Turn off alerts
          </button>
        )}
        <button type="button" onClick={() => ref.current?.close()} className="min-h-11 border-0 bg-transparent font-semibold text-peacock">
          Close
        </button>
      </div>
    </dialog>
  );
}
