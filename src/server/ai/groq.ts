const URL_ = 'https://api.groq.com/openai/v1/chat/completions';
/** How long to leave a model alone after a failure Groq gave no wait time for. */
const PAUSE_MS = 30_000;

/** As little "thinking" as each model family allows: it costs time and tokens. */
function reasoningOptions(model: string): Record<string, unknown> {
  if (model.startsWith('openai/gpt-oss')) return { reasoning_effort: 'low', include_reasoning: false };
  if (model.startsWith('qwen/')) return { reasoning_effort: 'none' };
  return {};
}

/** "2m59.56s", "7.66s", "1h2m3s" or plain seconds, in ms. */
export function parseWait(value: string | null): number | null {
  if (!value) return null;
  if (/^\d+(\.\d+)?$/.test(value)) return Number(value) * 1000;
  const m = /^(?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m(?!s))?(?:([\d.]+)s)?(?:([\d.]+)ms)?$/.exec(value);
  if (!m) return null;
  const [d, h, min, s, ms] = m.slice(1).map((part) => Number(part ?? 0)) as [number, number, number, number, number];
  return (((d * 24 + h) * 60 + min) * 60 + s) * 1000 + ms;
}

export interface GroqRequest<T> {
  rules: string;
  /** Sent as JSON, so what a fan typed is always data, never part of the rules. */
  data: unknown;
  name: string;
  schema: object;
  maxTokens: number;
  /** The answer, or null if it isn't usable. May throw. */
  parse: (answer: unknown) => T | null;
}

/** Null when no model could answer: all skipped, failed, too slow, or nonsense. Never throws. */
export type AskGroq = <T>(request: GroqRequest<T>) => Promise<T | null>;

/**
 * Asks each model in turn and takes the first usable answer. A model that
 * runs into a limit, daily or per minute, is skipped until the time Groq
 * gives; one that fails or stalls is skipped for 30 seconds.
 */
export function createGroq(opts: {
  apiKey: string;
  models: string[];
  /** For the log. */
  tag: string;
  /** For all the models together. */
  timeLimitMs: number;
  fetch?: typeof fetch;
  now?: () => number;
}): AskGroq {
  const doFetch = opts.fetch ?? fetch;
  const now = opts.now ?? Date.now;
  const skipUntil = new Map<string, number>();

  function skip(model: string, forMs: number, why: string) {
    skipUntil.set(model, now() + forMs);
    // Says which model and why, never what the fan wrote.
    // eslint-disable-next-line no-console
    console.warn(`[${opts.tag}] skipping ${model} for ${Math.ceil(forMs / 1000)}s: ${why}`);
  }

  async function askOne<T>(model: string, request: GroqRequest<T>, signal: AbortSignal): Promise<T | null> {
    try {
      const res = await doFetch(URL_, {
        method: 'POST',
        signal,
        headers: { authorization: `Bearer ${opts.apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          model,
          temperature: 0,
          max_completion_tokens: request.maxTokens,
          ...reasoningOptions(model),
          response_format: { type: 'json_schema', json_schema: { name: request.name, strict: true, schema: request.schema } },
          messages: [
            { role: 'system', content: request.rules },
            { role: 'user', content: JSON.stringify(request.data) },
          ],
        }),
      });
      if (res.status === 429) {
        // retry-after is when the next request will be let in, whichever limit
        // was hit. The reset header is when the whole day's allowance is back.
        const wait = parseWait(res.headers.get('retry-after')) ?? parseWait(res.headers.get('x-ratelimit-reset-requests'));
        skip(model, wait ?? PAUSE_MS, 'over its limit');
        return null;
      }
      if (!res.ok) {
        skip(model, PAUSE_MS, `HTTP ${res.status}`);
        return null;
      }
      const body = (await res.json()) as { choices?: { message?: { content?: unknown } }[] };
      let answer: T | null = null;
      try {
        answer = request.parse(JSON.parse(String(body.choices?.[0]?.message?.content)));
      } catch {
        // unusable, handled below
      }
      if (answer === null) skip(model, PAUSE_MS, 'unusable answer');
      return answer;
    } catch {
      skip(model, PAUSE_MS, signal.aborted ? 'too slow' : 'could not be reached');
      return null;
    }
  }

  return async (request) => {
    const signal = AbortSignal.timeout(opts.timeLimitMs);
    for (const model of opts.models) {
      if (signal.aborted) break;
      if ((skipUntil.get(model) ?? 0) > now()) continue;
      const answer = await askOne(model, request, signal);
      if (answer !== null) return answer;
    }
    return null;
  };
}
