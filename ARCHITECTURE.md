# Krikbuzz Live: architecture

One Node server does everything: it serves the web app, the API (`/api`) and the
WebSocket (`/ws`), and it runs the demo match. All data is in one Postgres database.
Setup, test logins and feature status are in the [README](README.md).

## The parts

```mermaid
flowchart LR
  subgraph Browser
    Page["Web app (React)"]
    SW["Service worker (shows alerts)"]
  end

  subgraph Server["One server on Railway (Node, Fastify)"]
    API["API: auth, matches, predictions, chat, ask"]
    Hub["WebSocket hub"]
    Sim["Ball simulator: a ball every 2.5 s"]
    After["After each ball: fresh lines, summaries, alerts"]
  end

  DB[("Postgres")]
  Groq["Groq: checks chat, picks an Ask lookup"]
  Gemini["Gemini: words some lines and summaries"]
  Push["Push services: Google, Mozilla, Microsoft, Apple"]

  Page -->|"HTTP /api"| API
  Hub <-->|"WebSocket /ws"| Page
  Sim -->|"1. save the ball"| DB
  Sim -->|"2. send the ball"| Hub
  Sim -.->|"3. not waited for"| After
  Hub -->|"read missed balls"| DB
  API --> DB
  API -->|"new and deleted chat"| Hub
  API --> Groq
  After --> DB
  After --> Gemini
  After --> Push
  After -->|"fresh line, summary"| Hub
  Push --> SW
```

The browser never talks to Groq or Gemini. Chat goes to Groq only, and nothing about
fans or chat goes to Gemini. If either is slow or off, the app carries on without it.

## How a ball travels

```mermaid
sequenceDiagram
  participant S as Simulator
  participant D as Postgres
  participant H as WebSocket hub
  participant F as Every fan
  participant A as AI and alerts
  S->>D: Lock the match row, read this round's balls
  S->>D: Save the ball with seq = highest + 1, and score the over if it ended
  D-->>S: Saved
  S->>H: Send the ball with its ready-made line
  H->>F: type "ball", through each fan's own queue
  S-)A: Start the extras, without waiting
  A--)F: Maybe a fresh line, a summary or an alert, later
```

1. A timer bowls every 2.5 seconds. A Postgres advisory lock lets only one process run
   the timer. ([runner.ts](src/server/simulator/runner.ts))
2. `bowlNextBall` locks the match row, rebuilds the state from this round's saved balls
   and picks the result. The row lock is what keeps `seq` free of gaps and repeats, even
   if an admin bowls a ball at the same moment. ([bowl.ts](src/server/simulator/bowl.ts))
3. The ball is **saved first**. If it ends an over, that over's predictions are scored in
   the same transaction, so points are given exactly once.
4. **Only then** is it sent. Each fan has their own queue, so a slow phone holds up nobody
   else. ([hub.ts](src/server/ws/hub.ts))
5. The browser works out the score from the balls, with the same code as the server.
   ([src/shared](src/shared))

Chat is sent outside the ball queues, and has its own small pool of database connections.

## How a reconnecting fan catches up

1. The page remembers the last `seq` it has. On reconnecting it opens
   `/ws?matchId=demo&since=<seq>`.
2. The hub adds the fan to the list **before** reading the database, so a ball bowled
   meanwhile waits in that fan's queue.
3. It sends every saved ball after `since`, in order, then the waiting ones, then live
   balls. It never sends a `seq` twice.
4. Before each live ball, the hub checks that the fan has the one before it. If not, it
   reads the missing balls from the database first.
5. If that first read fails, the hub closes the connection and the page tries again. Waits
   grow up to 15 seconds and are random, so fans don't all return together.
6. If WebSockets stay down for 5 seconds, the page asks
   `GET /api/matches/demo/balls?since=<seq>` every 3 seconds until they're back.
7. If no ball comes for 10 seconds, the page treats the connection as dead and reconnects.

**Limit:** only the latest 5 rounds can be replayed, about 45 minutes. (A round is one full
demo match.) A fan with an older `since` gets everything from the oldest kept ball.

## Data model

```mermaid
erDiagram
  users ||--o{ predictions : makes
  users ||--o{ chat : writes
  users ||--o{ push_subscriptions : "turns on"
  matches ||--o{ balls : has
  matches ||--o{ predictions : has
  matches ||--o{ chat : has
  matches ||--o{ innings_summaries : has

  users {
    uuid id PK
    text email UK
    text password_hash
    text role "fan or admin"
  }
  matches {
    text id PK "demo"
    int round "goes up at each restart"
    int innings
    int target
    int overs_limit
  }
  balls {
    uuid id PK
    text match_id FK
    int seq "unique in a match"
    int round
    int innings
    int over "starts at 0"
    bool is_legal
    int batter_runs
    int extra_runs
    bool is_wicket
    text commentary
  }
  predictions {
    uuid id PK
    text match_id FK
    uuid user_id FK
    int round
    int innings
    int over "starts at 1"
    text bucket
    int points "empty until scored"
  }
  chat {
    uuid id PK
    text match_id FK
    uuid user_id FK
    text text
  }
  innings_summaries {
    uuid id PK
    text match_id FK
    int round
    int innings
    jsonb summary
  }
  push_subscriptions {
    uuid id PK
    uuid user_id FK
    text match_id "not a foreign key"
    int round
    text endpoint
    bool wickets
    bool sixes
  }
  balls_archive {
    uuid id PK
    text match_id "not a foreign key"
    int seq
    timestamp archived_at
  }
  gemini_requests {
    uuid id PK
    text match_id "not a foreign key"
    int seq
    text purpose "line or summary"
    text outcome
  }
```

| Table | What it holds | Rule the database enforces |
|---|---|---|
| `users` | Accounts. Passwords are hashed with scrypt | One account per email |
| `matches` | The demo match: its round, innings, target and team lists | |
| `balls` | Every ball of the latest 5 rounds, also with batter, bowler, non-striker and how a batter got out | One ball per `(match_id, seq)` |
| `balls_archive` | The same columns for older rounds | One ball per `(match_id, seq)` |
| `predictions` | One pick, and its points once the over ends | One pick per match, round, fan, innings and over |
| `chat` | Messages that passed the checks | |
| `innings_summaries` | Three highlights for a finished innings | One per match, round and innings |
| `push_subscriptions` | A browser that wants alerts, for this round only | One per match and browser |
| `gemini_requests` | One row per request to Gemini, kept a week, to count the limits | |

- `round` ties balls, picks and summaries to one playing of the demo match. A pick belongs
  to an over by round, innings and over number, not by a foreign key.
- `push_subscriptions` has no foreign key to `matches` on purpose: checking one would lock
  the row that each new ball needs.
- The score isn't stored. It is always worked out from the balls.
- Schema: [schema.ts](src/server/db/schema.ts). Migrations: [drizzle](drizzle).

## How the AI is kept from inventing stats

Our code works out every number; the AI only chooses words or picks from a list.

- **Commentary.** About 300 lines were written by AI in advance, checked, and are filled in
  from each ball's data. Some wickets and sixes then get a fresh line from Gemini. It's
  refused if it holds a number, a name or a word that isn't allowed.
- **Ask the match.** Common questions need no AI. For the rest, Groq picks one lookup from a
  fixed list. The answer comes from the saved balls, in our own sentences.
- **Summaries.** Our code picks the three highlights. A sentence that fails the check is
  replaced by a ready-made one.

The check is a word list, so an odd sentence made only of allowed words can still get through.

## Trade-offs

| What we chose | Why | What it costs |
|---|---|---|
| Save a ball, then send it | A fan never sees a ball that could be lost | Every ball waits for one database save |
| One rising `seq` for the whole match | Catching up is one question: what came after this? | The match row is locked for every ball |
| Work out the score from the balls | It can't disagree with them, even after a restart | The same sums are repeated |
| Plain `ws`, not Socket.IO | We control order and replay | We wrote our own reconnect code |
| Ready-made commentary first, AI after | A ball never waits for AI, and the free AI limits last | Most balls don't get a line written for that moment |
| The AI picks a lookup, never writes an answer | It can't invent a number | Questions outside the list are refused |
| Word list, then AI, for chat | Chat still has a check when Groq is down | The word list alone misses more abuse |
| Keep 5 rounds for replay | The `balls` table stays small | Older balls can't be replayed |
| Alerts are sent once, never retried | Late news is no use, and nothing piles up | A fan can miss one |
| One server, no Redis | Simple, and enough for 50 fans in our tests | It must change before a big crowd |

## What breaks first at 100,000 fans

We have tested with 50 connected fans, so this is reasoning, not a measurement.

| Order | What breaks | Why | How to fix it |
|---|---|---|---|
| 1 | Sending balls | One process would make about 40,000 sends a second (100,000 fans, a ball every 2.5 s), and it builds the message again for each fan. Balls would arrive late | Build each message once. Run many servers behind a load balancer, with Redis pub/sub passing each ball to all of them |
| 2 | Everyone reconnecting at once, as after a deploy | Each fan needs two database reads to catch up, and the main pool has 10 connections | Keep the latest balls in memory or Redis, and restart servers a few at a time |
| 3 | Busy chat | Every message goes to every fan: 10 messages a second would be a million sends a second | Send chat in small batches, show each fan only part of a very busy chat, or split it into rooms |
| 4 | Predictions just before an over | Picks and balls lock the same match row, so a rush of picks could hold up a ball | Take picks through a queue, and lock the over with a separate row |
| 5 | Limits kept in memory | With several servers, each would count chat and Ask limits separately | Count them in Redis |
| 6 | Alerts | One server encrypts and sends each alert, 20 at a time, so late ones would be stale | Move alerts to separate workers with a queue |

Part of this is ready for several servers: only one process can run the match timer, and the
hub fills any gap from the database. Redis itself isn't built.
