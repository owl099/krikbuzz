import { useRef, useState, type FormEvent } from 'react';
import { ASK_MAX_LENGTH, ASK_SUGGESTIONS, type AskAnswer } from '../../../shared/ask.js';
import { MatchPage } from '../components/MatchPage.js';
import { apiFetch, ApiError } from '../lib/api.js';
import { useAuth } from '../lib/auth-context.js';
import { keepKeyboard, useKeyboard } from '../lib/useKeyboard.js';
import { useLiveMatch } from '../lib/useLiveMatch.js';
import { useNewest } from '../lib/useNewest.js';
import { SPEECH_LANGUAGES, useSpeech, type SpeechLanguage } from '../lib/useSpeech.js';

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

  const speech = useSpeech(setProblem);

  const { listRef, goToNewest } = useNewest(asked);
  // While a phone's keyboard is open, the suggestions and the language make room for the answers.
  const keyboard = useKeyboard();
  const typing = keyboard !== null;
  const micRow = speech.supported && !(typing && speech.status === 'off');

  /** Whatever goes wrong, a typed question goes back in the box. */
  async function ask(question: string, typed: boolean) {
    if (!question || askingRef.current) return;
    speech.cancel();
    askingRef.current = true;
    setAsking(true);
    setProblem(null);
    const id = Date.now();
    setAsked((list) => [...list, { id, question, answer: null }]);
    goToNewest();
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

  /** Spoken words go after whatever is already in the box, and wait there for the fan to press Ask. */
  function tapMic() {
    if (speech.status !== 'off') return speech.stop();
    setProblem(null);
    const before = draft.trim();
    speech.start((words) => setDraft(`${before} ${words}`.trim().slice(0, ASK_MAX_LENGTH)));
  }

  return (
    <MatchPage title="Ask the match" live={live} keyboard={keyboard}>
      {/* On a laptop, until something is asked, the prompt and the box sit together in the middle. */}
      <div className={`mx-auto flex min-h-0 w-full flex-1 flex-col lg:max-w-[760px] lg:pb-2 ${asked.length === 0 ? 'lg:justify-center' : ''}`}>
        <main ref={listRef} role="log" aria-label="Questions and answers" className={`flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto px-side-4 pb-1 pt-4 max-lg:overscroll-contain ${asked.length === 0 ? 'lg:flex-none lg:text-center' : ''}`}>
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

        <div role="group" aria-label="Suggested questions" className={`${typing ? 'hidden' : 'flex'} flex-none flex-wrap gap-2 px-side-4 pt-2 ${asked.length === 0 ? 'lg:justify-center' : ''}`}>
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
        <p aria-live="polite" className={`m-0 flex-none px-side-4 font-semibold text-wicket ${problem ? 'pt-1.5' : ''}`}>
          {problem}
        </p>
        {micRow && (
          <div className="flex h-11 flex-none items-center px-side-4 text-[15px]">
            <p role="status" className={`m-0 flex items-center gap-2 font-semibold ${speech.status === 'off' ? 'sr-only' : ''}`}>
              {speech.status === 'starting' && 'Starting the microphone…'}
              {speech.status === 'listening' && (
                <>
                  <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full bg-wicket motion-safe:animate-pulse" />
                  Listening… Tap the mic to stop.
                </>
              )}
            </p>
            {speech.status === 'off' && (
              <label className="flex items-center gap-1.5 text-muted">
                Speak in
                <select
                  value={speech.language}
                  onChange={(e) => speech.setLanguage(e.target.value as SpeechLanguage)}
                  className="h-11 border-0 bg-transparent font-mukta text-[16px] font-semibold text-ink"
                >
                  {SPEECH_LANGUAGES.map(({ code, label }) => (
                    <option key={code} value={code}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        )}
        <form onSubmit={submit} className={`flex flex-none gap-2 px-side-4 pb-2.5 ${micRow ? '' : 'pt-2.5'}`}>
          <input
            type="text"
            aria-label="Your question"
            placeholder="Ask about this match"
            autoComplete="off"
            enterKeyHint="send"
            maxLength={ASK_MAX_LENGTH}
            value={draft}
            onChange={(e) => {
              // Typing takes over, so late words can't undo a correction.
              speech.cancel();
              setDraft(e.target.value);
            }}
            className="h-[50px] w-full min-w-0 flex-1 rounded-input border-[1.5px] border-[#74878C] bg-white px-3.5 font-mukta text-[16px] text-ink placeholder:text-[#655357]"
          />
          {speech.supported && (
            <button
              type="button"
              aria-label={speech.status === 'off' ? 'Speak your question' : 'Stop listening'}
              disabled={asking}
              onClick={tapMic}
              className={`flex h-[50px] w-[50px] flex-none items-center justify-center rounded-input border-0 disabled:opacity-50 ${speech.status === 'off' ? 'bg-champagne text-ink' : 'bg-wicket text-white'}`}
            >
              <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                {speech.status === 'off' ? <path d="M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM6 11a6 6 0 0 0 12 0M12 17v4" /> : <rect x="7" y="7" width="10" height="10" rx="1.5" fill="currentColor" />}
              </svg>
            </button>
          )}
          <button
            type="submit"
            aria-label="Ask"
            disabled={asking}
            onMouseDown={typing ? keepKeyboard : undefined}
            className="flex h-[50px] w-[50px] flex-none items-center justify-center rounded-input border-0 bg-peacock text-white disabled:opacity-50"
          >
            <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              <path d="M5 12h14M13 6l6 6-6 6" />
            </svg>
          </button>
        </form>
      </div>
    </MatchPage>
  );
}
