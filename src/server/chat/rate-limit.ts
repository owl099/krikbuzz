/**
 * At most `max` per `windowMs` for each key, counted over a sliding window.
 * In memory, so per process; it moves to Redis with the scale-out step.
 */
export function createRateLimiter(max: number, windowMs: number, now: () => number = () => Date.now()) {
  const hits = new Map<string, number[]>();
  let lastSweep = now();

  return function allow(key: string): boolean {
    const t = now();
    const recent = (hits.get(key) ?? []).filter((at) => t - at < windowMs);
    const allowed = recent.length < max;
    // A turned-away attempt doesn't count, so waiting always works.
    if (allowed) recent.push(t);
    hits.set(key, recent);

    if (t - lastSweep > 60_000) {
      lastSweep = t;
      for (const [k, times] of hits) if (t - times[times.length - 1]! >= windowMs) hits.delete(k);
    }
    return allowed;
  };
}
