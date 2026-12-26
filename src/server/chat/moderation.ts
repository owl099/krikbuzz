import { createGroqClassifier, DEFAULT_CHAT_MODELS, type Classifier } from './groq.js';
import { isAbusive } from './word-list.js';

/** Resolves true when a message must be refused. Never throws. */
export type Moderator = (text: string) => Promise<boolean>;

const REMEMBERED = 5_000;

/** "Come on!!" and "come on" are the same question. */
const cacheKey = (text: string) => text.trim().toLowerCase().replace(/\s+/g, ' ').replace(/[\s.!?…]+$/u, '');

/**
 * The word list judges every message; the AI, if there is one, only sees
 * what passed it. With no AI, or none answering, the word list decides.
 */
export function createModerator(classify?: Classifier): Moderator {
  const remembered = new Map<string, Promise<boolean | null>>();

  function askAi(text: string): Promise<boolean | null> {
    const key = cacheKey(text);
    let answer = remembered.get(key);
    if (answer) {
      remembered.delete(key); // re-added below, so the oldest entry is the least recently used
    } else {
      answer = classify!([text]).then(
        (answers) => answers?.[0] ?? null,
        () => null,
      );
      // No answer isn't worth remembering: the next one may get through.
      void answer.then((value) => value === null && remembered.delete(key));
    }
    remembered.set(key, answer);
    if (remembered.size > REMEMBERED) remembered.delete(remembered.keys().next().value!);
    return answer;
  }

  return async (text) => {
    if (isAbusive(text)) return true;
    return classify ? (await askAi(text)) === true : false;
  };
}

/** GROQ_API_KEY turns the AI on; CHAT_MODELS is a comma-separated list, tried in order. */
export function moderatorFromEnv(env: NodeJS.ProcessEnv): Moderator {
  const apiKey = env.GROQ_API_KEY?.trim();
  const models = (env.CHAT_MODELS?.trim() || DEFAULT_CHAT_MODELS).split(',').map((m) => m.trim()).filter(Boolean);
  // eslint-disable-next-line no-console
  console.log(apiKey ? `Chat moderation: word list, then ${models.join(', then ')}` : 'Chat moderation: word list only (no GROQ_API_KEY)');
  return createModerator(apiKey ? createGroqClassifier({ apiKey, models }) : undefined);
}
