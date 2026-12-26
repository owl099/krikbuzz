import { useCallback, useEffect, useRef, useState } from 'react';

export const SPEECH_LANGUAGES = [
  { code: 'en-IN', label: 'English (India)' },
  { code: 'hi-IN', label: 'Hindi' },
] as const;
export type SpeechLanguage = (typeof SPEECH_LANGUAGES)[number]['code'];

/** The part of the browser's SpeechRecognition used here; TypeScript doesn't know it. */
interface Recognition {
  lang: string;
  interimResults: boolean;
  onstart: (() => void) | null;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

function findRecognition(): (new () => Recognition) | undefined {
  const w = window as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

const NOTHING_HEARD = 'Nothing was heard. Tap the mic and try again.';
const PROBLEMS: Record<string, string> = {
  'not-allowed': 'The microphone is blocked. Allow it in your browser’s settings, or type your question.',
  'service-not-allowed': 'Speech isn’t allowed here. Type your question instead.',
  'audio-capture': 'No microphone was found. Type your question instead.',
  'no-speech': NOTHING_HEARD,
  network: 'Couldn’t reach the speech service. Check your connection, or type your question.',
  'language-not-supported': 'This browser can’t listen in that language. Try the other one, or type your question.',
};
const OTHER_PROBLEM = 'The mic stopped working. Try again, or type your question.';

/** Browsers stop by themselves after a pause; this is for one that doesn't. */
const GIVE_UP_MS = 15_000;

const LANGUAGE_KEY = 'krikbuzz:speech-language';
function savedLanguage(): SpeechLanguage {
  try {
    const saved = localStorage.getItem(LANGUAGE_KEY);
    return SPEECH_LANGUAGES.find(({ code }) => code === saved)?.code ?? 'en-IN';
  } catch {
    return 'en-IN';
  }
}

/** 'starting' lasts until the browser is really listening, e.g. while it asks for permission. */
export type SpeechStatus = 'off' | 'starting' | 'listening';

/** The browser's own speech recognition. `onWords` gets everything heard so far, each time there's more. */
export function useSpeech(onProblem: (message: string) => void) {
  const [status, setStatus] = useState<SpeechStatus>('off');
  const [language, setLanguageState] = useState(savedLanguage);
  /** Ends the current session at once: nothing it says afterwards counts. */
  const endRef = useRef<(() => void) | null>(null);
  const stopRef = useRef<(() => void) | null>(null);

  const cancel = useCallback(() => endRef.current?.(), []);
  useEffect(() => cancel, [cancel]);

  function start(onWords: (words: string) => void) {
    const Recognition = findRecognition();
    if (!Recognition) return;
    cancel();
    const recognition = new Recognition();
    recognition.lang = language;
    recognition.interimResults = true;
    let heard = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    function end(problem: string | null) {
      clearTimeout(timer);
      recognition.onstart = recognition.onresult = recognition.onerror = recognition.onend = null;
      endRef.current = stopRef.current = null;
      setStatus('off');
      recognition.abort();
      if (problem) onProblem(problem);
    }
    const giveUpLater = () => {
      clearTimeout(timer);
      timer = setTimeout(() => end(heard ? null : NOTHING_HEARD), GIVE_UP_MS);
    };
    recognition.onstart = () => {
      setStatus('listening');
      giveUpLater();
    };
    recognition.onresult = ({ results }) => {
      const words = Array.from(results, (result) => result[0]?.transcript.trim() ?? '').filter(Boolean).join(' ');
      if (!words) return;
      heard = true;
      giveUpLater();
      onWords(words);
    };
    recognition.onerror = ({ error }) => end(PROBLEMS[error] ?? OTHER_PROBLEM);
    recognition.onend = () => end(heard ? null : NOTHING_HEARD);

    endRef.current = () => end(null);
    // The last words can still arrive after this, until the browser says it has ended.
    stopRef.current = () => {
      setStatus('off');
      recognition.stop();
    };
    setStatus('starting');
    try {
      recognition.start();
    } catch {
      end(OTHER_PROBLEM);
    }
  }

  function stop() {
    if (status === 'starting') cancel();
    else stopRef.current?.();
  }

  function setLanguage(next: SpeechLanguage) {
    setLanguageState(next);
    try {
      localStorage.setItem(LANGUAGE_KEY, next);
    } catch {
      // Storage is off: the choice lasts until the page is left.
    }
  }

  return { supported: findRecognition() !== undefined, status, language, setLanguage, start, stop, cancel };
}
