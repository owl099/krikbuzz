import 'dotenv/config';
import type { ChatMessage } from '../src/shared/chat.js';

/**
 * Deletes chat as an admin. On this machine it logs in with ADMIN_EMAIL and
 * ADMIN_PASSWORD; anywhere else with LIVE_ADMIN_EMAIL and LIVE_ADMIN_PASSWORD,
 * so the local password is never sent to the live site. All from .env.
 *
 *   npm run chat:delete -- <baseUrl> user "Test Fan"     every message from one fan
 *   npm run chat:delete -- <baseUrl> user <userId>       the same, by id
 *   npm run chat:delete -- <baseUrl> message <id>...     just these messages
 */
const MATCH_ID = 'demo';
const UUID = /^[0-9a-f-]{36}$/i;

const [baseUrl, kind, ...targets] = process.argv.slice(2);

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${baseUrl!.replace(/\/+$/, '')}${path}`, init);
  const body = (await res.json()) as T & { error?: string };
  if (!res.ok) fail(`${init.method ?? 'GET'} ${path.split('?')[0]}: ${res.status} ${body.error ?? ''}`);
  return body;
}

/** Names aren't unique, so a name that fits two fans is refused rather than guessed. */
async function findUser(nameOrId: string): Promise<string> {
  if (UUID.test(nameOrId)) return nameOrId;
  const { messages } = await call<{ messages: ChatMessage[] }>(`/api/matches/${MATCH_ID}/chat`);
  const ids = [...new Set(messages.filter((m) => m.name === nameOrId).map((m) => m.userId))];
  if (ids.length === 0) fail(`No one called "${nameOrId}" in the latest 50 messages. Use their user id instead.`);
  if (ids.length > 1) fail(`${ids.length} fans are called "${nameOrId}". Use one of these ids instead:\n${ids.join('\n')}`);
  return ids[0]!;
}

async function main() {
  if (!baseUrl || !targets[0] || (kind !== 'user' && kind !== 'message')) {
    fail('Usage: npm run chat:delete -- <baseUrl> user "<name or id>"\n       npm run chat:delete -- <baseUrl> message <id>...');
  }
  const prefix = ['localhost', '127.0.0.1'].includes(new URL(baseUrl!).hostname) ? 'ADMIN' : 'LIVE_ADMIN';
  const email = process.env[`${prefix}_EMAIL`];
  const password = process.env[`${prefix}_PASSWORD`];
  if (!email || !password) fail(`Set ${prefix}_EMAIL and ${prefix}_PASSWORD in .env first.`);

  const paths = kind === 'user' ? [`?userId=${await findUser(targets[0])}`] : targets.map((id) => `/${id}`);
  const { token } = await call<{ token: string }>('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  let total = 0;
  for (const path of paths) {
    const { deleted } = await call<{ deleted: number }>(`/api/matches/${MATCH_ID}/chat${path}`, { method: 'DELETE', headers: { authorization: `Bearer ${token}` } });
    total += deleted;
  }
  console.log(`Deleted ${total} message${total === 1 ? '' : 's'}.`);
}

main().catch((err) => fail(String(err)));
