# Krikbuzz Live

A real-time cricket match centre: live score and ball-by-ball commentary, a
scorecard, over-by-over predictions with a leaderboard, fan chat, "Ask the
match" (typed or spoken), alerts for wickets and sixes, and a short summary when an
innings ends. A demo match between Jaipur and Kochi Tides runs all the time, one ball
every 2.5 seconds.

Live: https://krikbuzz-production-46bc22c7.up.railway.app

How it's built, the data model and the trade-offs: [ARCHITECTURE.md](ARCHITECTURE.md).

## Test logins

These are **public demo accounts** on the live site. Anyone can use them, so don't put
anything private in them.

| Role | Email | Password |
|---|---|---|
| Fan | `fan@demo.com` | `fan@demo` |
| Admin | `admin@krikbuzz.demo` | `admin@demo` |

You can watch, read chat and ask questions without logging in. On your own computer,
sign up for a fan account; the admin comes from `.env` (see Running locally).

## Feature status

As of 27 December 2026, against the assignment brief.

| | Feature | Status | Notes |
|---|---|---|---|
| M1 | Sign up, log in, fan and admin roles | Done | The server checks the role on every admin request |
| M2 | Every ball saved with a sequence number; runs, wickets, overs and run rate | Done | Only legal balls count towards overs |
| M3 | Every ball to every fan within 1 second | Done | In the last check we read in full (27 December, 3 runs of 60 s, 50 clients) the slowest took 365 ms, with none missing, repeated or out of order. In the same check on 26 December, one ball took 1.13 s |
| M3 | Catching up after losing the connection | Done | Goes back 5 rounds, about 45 minutes. Older balls are archived and can't be replayed |
| M4 | Predictions, locking, 10 and 3 points, live leaderboard | Done | An over locks at its first ball, wides included |
| M5 | Live chat, 5 messages in 10 seconds, abuse blocked with 422 | Done | A word list, then AI. If the AI is down or over its free limit, the word list decides alone |
| M6a | A line of AI commentary for every ball | Partly done | Every ball has a line, but most are filled in from about 300 lines AI wrote in advance. Only some wickets and sixes get a line written for that ball |
| M6b | Ask the match | Done | Answers come from the saved balls; what the data can't answer is refused |
| M7 | Mobile layout, loading, empty and error states, keyboard and screen-reader basics | Done | Has labels, announced updates and the browser's own focus outline. One loading error needs a reload: see Known problems |
| G1 | WebSocket hub on 2 servers with Redis | Not built | One server only |
| G2 | AI innings summary with 3 highlights | Done | Our code picks the highlights; AI words them |
| Bonus | Push notifications for wickets | Done | Sixes too. Confirmed on an Android phone and on a laptop; not tried on an iPhone |
| Bonus | Offline scorecard (PWA) | Not built | It can be added to the home screen, but needs a connection |
| Bonus | Voice for Ask the match | Done | English (India) and Hindi, where the browser has speech recognition |

## Stack

TypeScript, Fastify, `ws` (via `@fastify/websocket`), Postgres with Drizzle,
React + Vite + Tailwind, Vitest and Playwright. One server serves the web app,
`/api` and `/ws`.

## Running locally

```bash
npm install
npm run dev:db       # local Postgres on :5433 (real binaries, no Docker); leave it running
cp .env.example .env # set a real JWT_SECRET: the example one is refused
npm run db:seed      # creates the admin from ADMIN_EMAIL/ADMIN_PASSWORD
npm run dev          # API, WebSocket and the demo match on :3000; leave it running
npm run dev:web      # the web app on :5173, in a third terminal
```

`GROQ_API_KEY` and `GEMINI_API_KEY` are optional. Without them everything still
works: chat is checked by the word list, every ball keeps its ready-made line,
innings summaries are ready-made, and Ask the match answers the common questions.
Alerts need their own keys: see Alerts below.

## How it works

- **Balls.** Each ball is saved first, then sent. `seq` always goes up, so a
  client that reconnects with `since=<seq>` gets exactly what it missed.
  Nothing else (chat, AI, archiving) can hold a ball back.
- **State from data.** Score, strike, bowlers and target are always worked out
  from the saved balls, by the same code on the server and in the browser.
- **Bowling.** Each team has 6 bowlers: at most 4 overs each, never two in a row.
  A deploy that changes the team lists starts a new match.
- **Predictions.** An over locks the moment any ball of it is bowled, wides
  included. Points are given once, in the same transaction as the over's last ball.
- **Chat.** A word list checks every message, then an AI model on Groq.
- **Admins.** Instead of a name menu, admins have two buttons at the top of every page:
  Controls and Log out. Controls opens Match controls, which shows whether the match is
  running, bowls an extra ball and deletes chat messages. The server checks the
  role on every request, so a fan gets a 403 whatever their browser says. The
  demo match starts by itself with the server.
- **Screens.** Phones have tabs at the bottom and use the full width; on tablets, text
  and forms stay within 640 px. From 1024 px wide there's a bar at the top
  instead, with the score always in view, and Live shows the scorecard, the commentary
  (all balls, wickets or boundaries) and predictions, leaderboard and chat side by side.
  Each page uses one WebSocket. While a phone's keyboard is open, Chat and Ask fit the
  space above it.

## Commentary

The commentary lines were written by AI in advance, checked, and are filled in
from each ball's own data (who bowled, who faced, who is out, the runs). A ball
is sent with its line at once: no AI is asked. The check refuses anything the
data doesn't hold, such as the shot, the fielder or the crowd.

Wickets and sixes also get fresh lines from Gemini, but only while someone is
watching. Gemini is asked after the ball has been sent, and is told only that
ball and at most one more fact worked out by our code (the score, the batter's
runs, the bowler's figures or the runs needed), never anything about fans or
chat. Its line is refused if it holds any other number or name, uses a word
that isn't on our list of safe ones, or takes over 5 seconds; then the ready-made
line stays. Requests are limited to 25 an hour and 200 a day, and spread out so
one forgotten open tab can't use up the day.

## Innings summary

When an innings ends, a summary with three highlights appears on Live and stays
until the next one: the top scorer, the best bowling, and whichever stands out
most from the last three overs, the biggest over, the best partnership and a
spell of quick wickets. Our code picks them and works out every number. Gemini
only words the three sentences, in one request, and each must pass the same
kind of checks as the commentary; one that's refused, late or missing is
replaced by a ready-made sentence. The page says which it was. After a match it
also shows both teams' scores and who won.

It starts after the last ball has been sent, so it never delays one. It is saved
once per innings, then sent to everyone; pages also load it on opening, after a
reconnect, and every few seconds while WebSockets are blocked. Gemini is asked
only while someone is watching, up to 150 times a day, counted separately from
the commentary lines. Summaries go when their round's balls are archived.

We also tried Google's Gemma 4 for a fresh line on every ball (26 December 2026,
the same 20 simulated balls, free tier) and decided against it:

| | Gemma 4 26B | Gemma 4 31B |
|---|---|---|
| Requests | 71 | 112 |
| Lines that passed our checks | 11 | 2 |
| Refused | 8 | 1 |
| Failed | 52 | 109 |
| Typical time when it answered | 1.3 s | 23.7 s |

Most failures were Google being too busy. About one request in six gave a usable
line, and those were no better than the ready-made ones, so it wasn't worth the
extra code. This was one afternoon; other times may differ.

## Ask the match

`POST /api/matches/:id/ask {question}` returns the answer and where it comes
from, like "From the scorecard, up to ball 16.3". Common questions in English,
Hindi and Hinglish are understood without AI. For the rest, an AI model on Groq
picks one lookup from a fixed list, and that is all it does: the numbers come
from the saved balls and the sentences are ours. It also knows the best and biggest
over, the biggest partnership and the most economical bowler of an innings. If the
data can't answer, it says so. Questions are not saved.

A fan can also tap the microphone and speak in English (India) or Hindi. The words
go in the question box to be checked, and are never sent by themselves. This uses
the browser's own speech recognition, and the browser may send the audio to its own
speech service; our server never gets it. Where the browser has none, there is no
microphone button.

## Alerts

Fans who are logged in can tap "Alert me" on Live to get a notification for
wickets, sixes or both, even when the app is closed. Alerts are for the current
match only and can be turned off at any time. If turning them on fails, or one
step takes over 10 seconds, the page says which step it was, with a short code:
`SW` (the background script), `PUSH` (the browser's own sign-up, tried twice) or
`SAVE` (our server), such as `PUSH-AbortError`.

They use standard Web Push: a service worker, the `web-push` package and a table
of subscriptions. The server only sends to the known push services (Google,
Mozilla, Microsoft and Apple), saves at most 5 browsers for each fan, and deletes
the ones that are gone. Logging out turns alerts off on that device. The text comes
from the saved balls. The service worker
caches nothing.

An alert starts after its ball has been saved and sent, and nothing waits for it.
If one fails:

- The ball, the score and everyone else's alerts carry on as normal.
- It isn't tried again. A push service gets 5 seconds to answer, and the server
  logs how many failed, without saying whose.
- If the push service says a browser is gone (404 or 410), its subscription is
  deleted. After any other failure it's kept, for the next wicket.
- If a phone is off, the push service holds the alert for up to a minute, then
  drops it.

On an iPhone or iPad (iOS 16.4 or later) the app must first be added to the Home
Screen; the button shows how.

To turn alerts on, make a pair of keys with `npx web-push generate-vapid-keys`
and set `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`. Without them the button is
hidden. Changing the keys ends the alerts that are on.

## Testing

```bash
npm test
```

Starts its own Postgres and runs everything, browser tests included. The tests
use fake AIs, so they need no keys.

```bash
npm run live-check -- <url> [matchId] [seconds] [clients]
```

Opens many clients against a running server and reports missing, repeated or
out-of-order balls and how long delivery took. GitHub runs it every 6 hours.

## AI usage log

### How AI was used

- **Claude (Claude Code)** wrote most of the code and tests. It was also used for design,
  plan reviews and debugging.
- **Groq**, inside the app: checks chat messages after the word list, and picks a lookup for
  the less common questions in Ask the match.
- **Gemini**, inside the app: fresh lines for some wickets and sixes, and the wording of
  innings summaries.

### What I decided

- The stack: Fastify, plain `ws` instead of Socket.IO, Postgres and React, all on one server.
- A ball is saved before it's sent, and AI never delays one.
- Each restart of the demo match is a new round, and `seq` keeps going up through all of them.
- Any ball locks an over, wides and no-balls included.
- Commentary: ready-made lines for every ball, and fresh ones only for wickets and sixes,
  with hourly and daily limits so one open tab can't use them all.
- Ask: understand Hindi and Hinglish, answer in English, and let our code write every number.
- Chat: which models to use and in what order, and a word list that catches simple insults
  even when Groq is down.
- Summaries: our code picks the highlights, and AI only words them.
- Alerts were built on a separate branch and merged only after I had tried them.
- Not to use Gemma 4, after seeing the test results.

### Problems I found by testing

| Problem | Fix |
|---|---|
| On phones, "Create account" was below the screen and the page couldn't scroll | The page scrolls, and the form fits short phones |
| On phones, the keyboard covered the chat box or the latest messages | Chat and Ask fit the space above the keyboard |
| Ask couldn't answer "best over of the innings" | Added best over, biggest partnership and most economical bowler |
| The demo match scored far too much (168/1 after 13 overs) | New odds, tested over 500 simulated matches |
| The ball feed's over numbers didn't match the header's | Both use the same numbering |
| The last match's summary looked like the current one | It now starts with "Last match:" |
| Turning on alerts failed on my phone without saying why | Each step has its own message and code, and the browser's sign-up is tried twice |

### AI output we rejected or fixed

- **Gemma 4** for a fresh line on every ball: rejected. About one request in six gave a usable
  line (numbers under Innings summary).
- **Only 3 bowlers a team**, bowling 7, 7 and 6 overs, when a T20 allows 4 each. Now each team
  has 6, and tests check the limit over 500 simulated matches.
- **Made-up claims in commentary**, such as "searching for it", "a little mistake" or a cheer.
  Our data can't prove those, so the checks now refuse that kind of claim. We also replaced
  ready-made lines such as "Up it goes, and it is held!", because we don't store how a ball
  was hit.
- **"That will not count!"** for an extra: replaced, because the run does count.
- **Bugs in Claude's code**, found and fixed: at first, predictions were never scored, because balls
  count overs from 0 and predictions from 1; and a fan's own picks always came back without
  the over's runs.

## Not built yet

- Redis fan-out, so more than one server can send balls. Tested with 50 fans on one.
- Pausing the demo match or choosing the next ball from Match controls.
- Offline mode, including the scorecard.
- More than one match: the list shows the one demo match.

## Known problems

- The browser test "the service worker shows one alert at a time" sometimes fails: the
  notification isn't showing within the second the test allows. It passes when run again. We
  haven't found the cause.
- On some Android phones there is a small empty gap below the menu, by the gesture bar.
- If the connection drops while a match page is still loading, it shows "Something went
  wrong" and doesn't try again by itself. Reloading the page fixes it.
