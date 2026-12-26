# Krikbuzz Live — backend, step 1

Database, auth, the always-live "demo" ball simulator, and the WebSocket
replay-then-live hub. No screens, no AI, no chat/predictions API yet — see
"Deferred" below.

## Stack

TypeScript, Fastify, `ws` (via `@fastify/websocket`), Drizzle + Postgres,
Vitest. Redis is provisioned in `docker-compose.yml` for the future
multi-instance scale-out but isn't wired into anything yet.

This machine has neither Docker nor a system Postgres install, so local dev
and the test suite both run a real Postgres via `embedded-postgres` (actual
Postgres binaries, no server install, no Docker) instead. `docker-compose.yml`
is kept for deploy targets that do have Docker — same schema, same
`DATABASE_URL` shape either way.

## Running locally

```bash
npm install
npm run dev:db       # starts a local Postgres on :5433, runs migrations, leave it running
cp .env.example .env # then edit if needed (it already matches dev:db's defaults)
npm run db:seed      # creates the admin user from ADMIN_EMAIL/ADMIN_PASSWORD
npm run dev          # starts the API + WS + demo-match simulator on :3000
```

`GET /api/health`, `GET /api/matches`, `GET /api/matches/demo/balls?since=0`
should all respond once `npm run dev` is up; the demo match ticks a new ball
every 2.5s forever.

## Commentary

The commentary lines were written by AI in advance, checked, and are filled in
from each ball's own data (who bowled, who faced, who is out, the runs). A ball
is sent with its line at once: no AI is asked. The check refuses anything the
data doesn't hold, such as the shot, the fielder or the crowd.

## Testing

```bash
npm test
```

Boots a fresh, isolated embedded Postgres for the run (separate port/data
dir from the dev one), migrates it, and tears it down after. 27 tests across
8 files, see `tests/`.

## What's implemented

- **Schema** (`src/server/db/schema.ts`): `users`, `matches`, `balls`,
  `predictions`, `chat`. `balls` and `predictions` carry a `round` (bumped
  every time the demo match restarts); predictions are unique on
  `(match_id, round, user_id, innings, over)`.
- **Auth** (`src/server/auth/`): signup/login, async scrypt hashing,
  lowercased emails, 409 on duplicate signup, password hash never
  serialized. JWT carries `role`; `requireAdmin` enforces it server-side
  (proven by `GET /api/admin/ping`, the only route that uses it right now).
- **Scorecard math** (`src/server/matches/scorecard.ts`): a pure function
  that derives runs/wickets/overs/run-rate from the ordered ball sequence —
  extras add runs and a seq but never advance the legal-ball/over count.
- **Simulator** (`src/server/simulator/`): `reducer.ts` is the single source
  of truth for match progression (strike rotation on odd batter-runs and at
  over-end, bowler rotation capped at 4 overs each, innings 2 also ending the
  instant the target is reached). `rebuild.ts` replays a round's saved balls
  back through that same reducer on boot, so a restart reconstructs state
  from data, not memory. `runner.ts` ticks every 2.5s via recursive
  `setTimeout` (never overlapping), and takes a Postgres advisory lock on a
  dedicated connection so only one process ever ticks the demo match.
- **WS hub** (`src/server/ws/hub.ts`): save-then-broadcast ordering from the
  simulator; a reconnecting client's `since` triggers replay-then-live
  (queues anything broadcast mid-replay, flushes it de-duplicated, then goes
  live); omitting `since` means live-only, per the contract.

## Deferred (not in this step)

Chat/predictions/ask API routes, rate limiting, AI (commentary, moderation,
ask-the-match), `POST /api/matches/:id/simulate`, Redis pub/sub multi-instance
fan-out, any React/Vite screens.
