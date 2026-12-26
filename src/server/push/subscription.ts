export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** The services Chrome (and Edge on Android, Samsung, Opera), Firefox, Edge and Safari use. */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/, /^([a-z0-9-]+\.)+notify\.windows\.com$/, /^([a-z0-9-]+\.)*push\.apple\.com$/];

/** The server sends requests to this address, so anything but a known push service is refused. */
export function isPushAddress(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 2_000 || !URL.canParse(value)) return false;
  const url = new URL(value);
  // Exactly as the browser gave it: no login, port, or spelling that could be read two ways.
  return url.protocol === 'https:' && url.port === '' && url.username === '' && url.password === '' && url.hash === '' && url.href === value && PUSH_HOSTS.some((host) => host.test(url.hostname));
}

function decodes(value: unknown, bytes: number): value is string {
  return typeof value === 'string' && value.length <= 200 && /^[\w-]+$/.test(value) && Buffer.from(value, 'base64url').length === bytes;
}

/** From a browser's `PushSubscription.toJSON()`; null if it isn't one we can send to. */
export function readTarget(value: unknown): PushTarget | null {
  const { endpoint, keys } = (value ?? {}) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } | null };
  if (!isPushAddress(endpoint)) return null;
  const { p256dh, auth } = keys ?? {};
  if (!decodes(p256dh, 65) || !decodes(auth, 16)) return null;
  return { endpoint, p256dh, auth };
}
