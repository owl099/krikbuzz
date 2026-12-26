/** One question, one line of text back. Throws on any failure, including `signal` running out. */
export type AskGemini = (prompt: string, signal: AbortSignal) => Promise<string>;

export class GeminiHttpError extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}

interface GeminiOptions {
  apiKey: string;
  model: string;
  fetch?: typeof fetch;
}

/**
 * Uses generateContent, not the newer interactions API: for the same model
 * and prompt it answered in about 1 second against 3 to 4 (2026-12-26).
 */
function askForJson(opts: GeminiOptions, properties: Record<string, unknown>): (prompt: string, signal: AbortSignal) => Promise<Record<string, unknown>> {
  const doFetch = opts.fetch ?? fetch;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(opts.model)}:generateContent`;
  return async (prompt, signal) => {
    const res = await doFetch(url, {
      method: 'POST',
      signal,
      headers: { 'content-type': 'application/json', 'x-goog-api-key': opts.apiKey },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          thinkingConfig: { thinkingLevel: 'minimal' },
          responseMimeType: 'application/json',
          responseSchema: { type: 'object', properties, required: Object.keys(properties) },
        },
      }),
    });
    if (!res.ok) throw new GeminiHttpError(res.status);
    const body = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
    const text = body.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
    try {
      return (JSON.parse(text) as Record<string, unknown> | null) ?? {};
    } catch {
      return {};
    }
  };
}

export function createGemini(opts: GeminiOptions): AskGemini {
  const ask = askForJson(opts, { line: { type: 'string' } });
  return async (prompt, signal) => {
    const { line } = await ask(prompt, signal);
    if (typeof line !== 'string') throw new Error('no line in the answer');
    return line;
  };
}

/** Several lines from one request, in order. */
export type AskGeminiLines = (prompt: string, signal: AbortSignal) => Promise<string[]>;

export function createGeminiLines(opts: GeminiOptions, howMany: number): AskGeminiLines {
  const ask = askForJson(opts, { lines: { type: 'array', items: { type: 'string' }, minItems: howMany, maxItems: howMany } });
  return async (prompt, signal) => {
    const { lines } = await ask(prompt, signal);
    if (!Array.isArray(lines) || lines.length !== howMany || !lines.every((l) => typeof l === 'string')) throw new Error(`not ${howMany} lines in the answer`);
    return lines;
  };
}
