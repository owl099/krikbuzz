import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ASK_MAX_LENGTH, ASK_SUGGESTIONS, type AskAnswer } from '../../../shared/ask.js';
import { MatchPage } from '../components/MatchPage.js';
import { apiFetch, ApiError } from '../lib/api.js';
import { useAuth } from '../lib/auth-context.js';
import { useLiveMatch } from '../lib/useLiveMatch.js';

const MATCH_ID = 'demo';

interface Asked {
  id: number;
  question: string;
  /** Null while it's being looked up. */
  answer: AskAnswer | null;
}

export function AskPage() {
  const { auth } = useAuth();
  const live = useLiveMatch(MATCH_ID);
  const [asked, setAsked] = useState<Asked[]>([]);
  const [draft, setDraft] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const askingRef = useRef(false); // set at once, so a double tap can't beat the re-render

  const listRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [asked]);

  /** Whatever goes wrong, a typed question goes back in the box. */
  async function ask(question: string, typed: boolean) {
    if (!question || askingRef.current) return;
    askingRef.current = true;
    setAsking(true);
    setProblem(null);
    const id = Date.now();
    setAsked((list) => [...list, { id, question, answer: null }]);
    if (typed) setDraft('');
    try {
      const answer = await apiFetch<AskAnswer>(`/api/matches/${MATCH_ID}/ask`, { method: 'POST', token: auth?.token, body: { question } });
      setAsked((list) => list.map((a) => (a.id === id ? { ...a, answer } : a)));
    } catch (err) {
      setAsked((list) => list.filter((a) => a.id !== id));
      if (typed) setDraft(question);
      const known = err instanceof ApiError && (err.status === 429 || err.status === 400);
      setProblem(known ? err.message : 'No answer. Check your connection and try again.');
    } finally {
      askingRef.current = false;
      setAsking(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void ask(draft.trim(), true);
  }

  return (
    <MatchPage title="Ask the match" live={live}>
      <main ref={listRef} role="log" aria-label="Questions and answers" className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto px-4 pb-1 pt-4 lg:px-[140px]">
        {asked.length === 0 && <p className="m-0 text-[17px] text-muted">Ask about the score, a player or an over, in English, Hindi or Hinglish.</p>}
        {asked.map(({ id, question, answer }) => (
          <div key={id} className="flex flex-none flex-col gap-3.5">
            <div className="max-w-[318px] self-end rounded-[14px_14px_4px_14px] bg-ink px-3.5 py-[9px] text-white [overflow-wrap:anywhere]">{question}</div>
            {answer === null ? (
              <p className="m-0 text-[17px] text-muted">Looking it up…</p>
            ) : (
              <div className="max-w-[320px]">
                {answer.figure !== null && <div className="font-khand text-[44px] font-bold leading-none text-peacock">{answer.figure}</div>}
                <div className="text-[17px]">{answer.answer}</div>
                <div className="mt-0.5 text-muted">{answer.source}</div>
              </div>
            )}
          </div>
        ))}
      </main>

      <div role="group" aria-label="Suggested questions" className="flex flex-none flex-wrap gap-2 px-4 pt-2 lg:px-[140px]">
        {ASK_SUGGESTIONS.map((question) => (
          <button
            key={question}
            type="button"
            disabled={asking}
            onClick={() => void ask(question, false)}
            className="min-h-[44px] rounded-full border-[1.5px] border-ink bg-white px-3.5 font-mukta text-[15px] font-semibold text-ink disabled:opacity-50"
          >
            {question}
          </button>
        ))}
      </div>
      <p aria-live="polite" className={`m-0 flex-none px-4 font-semibold text-wicket lg:px-[140px] ${problem ? 'pt-1.5' : ''}`}>
        {problem}
      </p>
      <form onSubmit={submit} className="flex flex-none gap-2 px-4 py-2.5 lg:px-[140px]">
        <input
          type="text"
          aria-label="Your question"
          placeholder="Ask about this match"
          autoComplete="off"
          enterKeyHint="send"
          maxLength={ASK_MAX_LENGTH}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          className="h-[50px] w-full min-w-0 flex-1 rounded-input border-[1.5px] border-[#74878C] bg-white px-3.5 font-mukta text-[16px] text-ink placeholder:text-[#655357]"
        />
        <button
          type="submit"
          aria-label="Ask"
          disabled={asking}
          className="flex h-[50px] w-[50px] flex-none items-center justify-center rounded-input border-0 bg-peacock text-white disabled:opacity-50"
        >
          <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 12h14M13 6l6 6-6 6" />
          </svg>
        </button>
      </form>
    </MatchPage>
  );
}
