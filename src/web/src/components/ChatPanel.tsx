import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { CHAT_MAX_LENGTH, CHAT_REFUSED, type ChatMessage } from '../../../shared/chat.js';
import { apiFetch, ApiError } from '../lib/api.js';
import { useAuth } from '../lib/auth-context.js';
import { buildFeed, type Marker } from '../lib/chatFeed.js';
import { useChatRefresh, type ChatMessages } from '../lib/useChat.js';
import type { LiveMatchView } from '../lib/useLiveMatch.js';

const LIMIT_NOTE = 'Up to 5 messages every 10 seconds';
const NEAR_BOTTOM_PX = 80;

const MARKER_COLOURS: Record<Marker['kind'], string> = {
  '4': 'bg-four text-white',
  '6': 'bg-champagne text-ink',
  W: 'bg-wicket text-white',
};

function MarkerPill({ marker }: { marker: Marker }) {
  return (
    <div className="flex flex-none items-center gap-2 self-center rounded-full bg-soft py-1 pl-[5px] pr-3.5 font-semibold">
      <span
        aria-hidden="true"
        className={`flex h-7 w-7 flex-none items-center justify-center rounded-full font-khand text-[19px] font-bold leading-none ${MARKER_COLOURS[marker.kind]}`}
      >
        {marker.kind}
      </span>
      {marker.text}
    </div>
  );
}

function Message({ message, own }: { message: ChatMessage; own: boolean }) {
  if (own) {
    return (
      <div className="max-w-[318px] flex-none self-end rounded-[14px_14px_4px_14px] bg-ink px-3.5 py-[9px] text-white [overflow-wrap:anywhere]">
        {message.text}
      </div>
    );
  }
  return (
    <div className="flex-none [overflow-wrap:anywhere]">
      <b className="font-bold">{message.name}</b>
      <div>{message.text}</div>
    </div>
  );
}

/** The whole of the Chat screen, and one of Live's panels on a laptop. The page owns the one WebSocket and passes in what came over it. */
export function ChatPanel({ matchId, live, chat }: { matchId: string; live: LiveMatchView; chat: ChatMessages }) {
  const { auth, logout } = useAuth();
  const { pathname } = useLocation();
  const { messages, status, apply, refresh } = chat;
  useChatRefresh(live.connection, refresh);

  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false); // set at once, so a double tap can't beat the re-render
  const [refused, setRefused] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const [openedAt] = useState(() => new Date().toISOString());
  const feed = useMemo(() => buildFeed(messages, live.allRoundBalls, openedAt), [messages, live.allRoundBalls, openedAt]);

  // Follow new messages, unless the fan has scrolled up to read.
  const listRef = useRef<HTMLDivElement>(null);
  const followRef = useRef(true);
  useEffect(() => {
    if (followRef.current && listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [feed, refused, live.status]);

  async function send(event: FormEvent) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || !auth || sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    setRefused(null);
    setProblem(null);
    followRef.current = true;
    try {
      apply(await apiFetch<ChatMessage>(`/api/matches/${encodeURIComponent(matchId)}/chat`, { method: 'POST', token: auth.token, body: { text } }));
      setDraft('');
    } catch (err) {
      // Whatever went wrong, the text stays in the box.
      const code = err instanceof ApiError ? err.status : null;
      if (code === 422) setRefused(text);
      else if (code === 401) {
        logout();
        setProblem('Your login has expired. Log in again to chat.');
      } else if (code === 429 || code === 400) setProblem((err as ApiError).message);
      else setProblem('Not sent. Check your connection and try again.');
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }

  return (
    <section aria-label="Fan chat" className="flex min-h-0 flex-1 flex-col">
      <div
        ref={listRef}
        role="log"
        aria-label="Messages"
        onScroll={(e) => {
          const el = e.currentTarget;
          followRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
        }}
        className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pb-1 pt-3.5"
      >
        {status === 'loading' && <p className="m-0 text-center text-muted">Loading messages…</p>}
        {status === 'error' && (
          <p role="alert" className="m-0 text-center text-muted">
            Could not load the chat.{' '}
            <button type="button" onClick={() => void refresh()} className="border-0 bg-transparent p-0 font-semibold text-peacock underline">
              Retry
            </button>
          </p>
        )}
        {status === 'ready' && messages.length === 0 && (
          <div className="m-auto max-w-[300px] py-4 text-center text-muted">
            <p className="m-0 font-semibold text-ink">No messages yet</p>
            <p className="m-0">Fans’ messages appear here, along with every four, six and wicket. {auth ? 'Write the first one below.' : 'Log in to write the first one.'}</p>
          </div>
        )}
        {feed.map((item) =>
          item.type === 'marker' ? (
            <MarkerPill key={item.marker.key} marker={item.marker} />
          ) : (
            <Message key={item.message.id} message={item.message} own={item.message.userId === auth?.user.id} />
          ),
        )}
        {refused !== null && (
          <div
            role="alert"
            className="max-w-[331px] flex-none self-end rounded-[14px_14px_4px_14px] border-[1.5px] border-dashed border-wicket px-3.5 py-[9px] [overflow-wrap:anywhere]"
          >
            <div>{refused}</div>
            <div className="mt-1 font-semibold text-wicket">{CHAT_REFUSED}</div>
          </div>
        )}
      </div>

      <p aria-live="polite" className={`m-0 flex-none px-4 pt-1.5 font-semibold ${problem ? 'text-wicket' : 'text-muted'}`}>
        {problem ?? (auth ? LIMIT_NOTE : 'Anyone can read. Log in to join in.')}
      </p>
      {auth ? (
        <form onSubmit={send} className="flex flex-none gap-2 px-4 py-2.5">
          <input
            type="text"
            aria-label="Your message"
            placeholder="Say something"
            autoComplete="off"
            enterKeyHint="send"
            maxLength={CHAT_MAX_LENGTH}
            value={draft}
            readOnly={sending}
            onChange={(e) => setDraft(e.target.value)}
            className="h-[50px] w-full min-w-0 flex-1 rounded-input border-[1.5px] border-[#74878C] bg-white px-3.5 font-mukta text-[16px] text-ink placeholder:text-[#655357]"
          />
          <button
            type="submit"
            aria-label="Send"
            disabled={sending}
            className="flex h-[50px] w-[50px] flex-none items-center justify-center rounded-input border-0 bg-peacock text-white disabled:opacity-50"
          >
            <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              <path d="M5 12h14M13 6l6 6-6 6" />
            </svg>
          </button>
        </form>
      ) : (
        <div className="flex-none px-4 py-2.5">
          <Link
            to="/login"
            state={{ from: pathname }}
            className="flex h-[50px] items-center justify-center rounded-input bg-peacock font-bold text-white no-underline"
          >
            Log in to chat
          </Link>
        </div>
      )}
    </section>
  );
}
