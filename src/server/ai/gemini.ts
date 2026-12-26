/** One question, one line of text back. Throws on any failure, including `signal` running out. */
export type AskGemini = (prompt: string, signal: AbortSignal) => Promise<string>;

export class GeminiHttpError extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}

/**
 * Uses generateContent, not the newer interactions API: for the same model
 * and prompt it answered in about 1 second against 3 to 4 (2026-12-26).
 */
export function createGemini(opts: { apiKey: string; model: string; fetch?: typeof fetch }): AskGemini {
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
          responseSchema: { type: 'object', properties: { line: { type: 'string' } }, required: ['line'] },
        },
      }),
    });
    if (!res.ok) throw new GeminiHttpError(res.status);
    const body = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
    const text = body.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
    let line: unknown;
    try {
      line = (JSON.parse(text) as { line?: unknown }).line;
    } catch {
      // handled below
    }
    if (typeof line !== 'string') throw new Error('no line in the answer');
    return line;
  };
}
