import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { ChatMessage } from '../../../shared/chat.js';
import { MatchPage } from '../components/MatchPage.js';
import { PlainPage } from '../components/PlainPage.js';
import { apiFetch, ApiError } from '../lib/api.js';
import { useAuth } from '../lib/auth-context.js';
import { useChatMessages, useChatRefresh } from '../lib/useChat.js';
import { useLiveMatch } from '../lib/useLiveMatch.js';

const MATCH_ID = 'demo';
/** Balls come every 2.5s. */
const STOPPED_AFTER_MS = 10_000;

/**
 * The server decides who is an admin: it's asked before anything is shown,
 * and it checks again on every action, whatever this page believes.
 */
export function AdminPage() {
  const { auth, logout } = useAuth();
  const [access, setAccess] = useState<'checking' | 'yes' | 'no' | 'error'>('checking');
  const token = auth?.token;

  useEffect(() => {
    if (!token) return;
    let current = true;
    setAccess('checking');
    apiFetch('/api/admin/ping', { token }).then(
      () => current && setAccess('yes'),
      (err) => {
        if (!current) return;
        if (err instanceof ApiError && err.status === 401) logout();
        else setAccess(err instanceof ApiError && err.status === 403 ? 'no' : 'error');
      },
    );
    return () => {
      current = false;
    };
  }, [token, logout]);

  if (token && access === 'yes') return <AdminTools token={token} />;
  return (
    <PlainPage>
      <div className="mx-auto flex max-w-[390px] flex-1 flex-col items-center justify-center gap-3 p-6 text-center font-mukta text-ink">
        <p role="status" className="m-0 text-[17px]">
          {!token
            ? 'Log in as an admin to open this page.'
            : { checking: 'Checking…', no: 'Only admins can open this page.', error: 'Could not check your login. Try again.', yes: '' }[access]}
        </p>
        {!token && (
          <Link to="/login" state={{ from: '/admin' }} className="font-semibold text-peacock">
            Log in
          </Link>
        )}
        <Link to="/" className="font-semibold text-peacock">
          Back to live
        </Link>
      </div>
    </PlainPage>
  );
}

function AdminTools({ token }: { token: string }) {
  const { messages, status, apply, refresh } = useChatMessages(MATCH_ID);
  const live = useLiveMatch(MATCH_ID, apply);
  useChatRefresh(live.connection, refresh);
  const [chosen, setChosen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);

  const lastSeq = live.allRoundBalls.at(-1)?.seq;
  const [stopped, setStopped] = useState(false);
  useEffect(() => {
    setStopped(false);
    const timer = setTimeout(() => setStopped(true), STOPPED_AFTER_MS);
    return () => clearTimeout(timer);
  }, [lastSeq]);

  async function act(method: 'POST' | 'DELETE', path: string, done: (data: { deleted?: number }) => string) {
    setBusy(true);
    setNote(null);
    try {
      const data = await apiFetch<{ deleted?: number }>(`/api/matches/${MATCH_ID}/${path}`, { method, token });
      setNote({ text: done(data), bad: false });
      setChosen(null);
      if (method === 'DELETE') void refresh();
    } catch (err) {
      setNote({ text: err instanceof ApiError ? `Refused by the server: ${err.message}` : 'Not done. Check your connection and try again.', bad: true });
    } finally {
      setBusy(false);
    }
  }
  const remove = (m: ChatMessage) => act('DELETE', `chat/${m.id}`, () => 'Message deleted.');
  const removeAll = (m: ChatMessage) => act('DELETE', `chat?userId=${m.userId}`, ({ deleted }) => `Deleted everything from ${m.name}: ${deleted}.`);

  const button = 'min-h-11 rounded-btn border-0 px-4 font-semibold disabled:opacity-50';
  return (
    <MatchPage title="Match controls" live={live} wide>
      <p aria-live="polite" className={`m-0 min-h-[30px] flex-none px-side-5 pt-2 font-semibold ${note?.bad ? 'text-wicket' : 'text-peacock'}`}>
        {note?.text}
      </p>
      <main className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-side-5 pb-4 lg:grid lg:grid-cols-2 lg:items-start lg:gap-8">
        <section aria-label="Simulator" className="flex-none">
          <h2 className="m-0 font-khand text-[23px] font-bold">Simulator</h2>
          <div className="flex justify-between border-b border-line py-2">
            <span>Bowling by itself</span>
            <b>{lastSeq === undefined && !stopped ? 'Checking…' : stopped ? 'Stopped' : 'Yes, every 2.5 s'}</b>
          </div>
          <div className="flex justify-between border-b border-line py-2">
            <span>Last ball saved</span>
            <b>{lastSeq === undefined ? '–' : `No. ${lastSeq}`}</b>
          </div>
          <button type="button" disabled={busy} onClick={() => void act('POST', 'simulate', () => 'Ball bowled.')} className={`${button} mt-3 h-[52px] w-full bg-ink text-white`}>
            Bowl a ball now
          </button>
          <p className="m-0 mt-2 text-[14px] text-muted">The simulator starts with the server and keeps going. This bowls one extra ball.</p>
        </section>

        <section aria-label="Chat messages" className="flex-none">
          <h2 className="m-0 font-khand text-[23px] font-bold">Chat messages</h2>
          {status === 'loading' && <p className="m-0 text-muted">Loading…</p>}
          {status === 'error' && <p className="m-0 text-wicket">Could not load the chat.</p>}
          {status === 'ready' && messages.length === 0 && <p className="m-0 text-muted">No messages.</p>}
          <ul className="m-0 list-none p-0">
            {[...messages].reverse().map((m) => (
              <li key={m.id} className="border-b border-line py-2 [overflow-wrap:anywhere]">
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <b>{m.name}</b>
                    <div>{m.text}</div>
                  </div>
                  <button type="button" aria-expanded={chosen === m.id} onClick={() => setChosen(chosen === m.id ? null : m.id)} className={`${button} bg-soft text-ink`}>
                    {chosen === m.id ? 'Cancel' : 'Delete'}
                  </button>
                </div>
                {chosen === m.id && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button type="button" disabled={busy} onClick={() => void remove(m)} className={`${button} bg-wicket text-white`}>
                      Delete this message
                    </button>
                    <button type="button" disabled={busy} onClick={() => void removeAll(m)} className={`${button} bg-wicket text-white`}>
                      Delete all from {m.name}
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      </main>
    </MatchPage>
  );
}
