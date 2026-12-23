# Krikbuzz Live design handoff

Read this file first. Then open the PNG and the HTML for the screen you are building.
The PNG shows the target look. The HTML gives exact sizes, spacing and colours. It is a static reference, so rebuild it as components and do not paste it in.
Use the Figma links only when these files don't answer the question: the plan allows few Figma calls a month.

## Colours

| Token | Hex | Use |
|---|---|---|
| peacock | #0F5461 | Active tab, send button, key figures |
| peacock-deep | #083541 | Live badge on headers |
| header gradient | #052630 to #0F5C69 | 120deg, headers and match card; 165deg, full-screen pages |
| champagne | #F2D7A6 | Main buttons, prediction panel, runs-needed line, sixes |
| ink | #10242B | Text, selected buttons, own leaderboard row |
| muted | #53666C | Secondary text |
| soft | #F3F5F4 | Quiet panels |
| line | #DFE5E5 | Dividers |
| chip | #E7ECEB | Ordinary balls |
| wicket | #B3263F | Wickets and blocked messages only |
| four | #3A57A6 | Fours |
| ball gradient | #B8384A to #4E0F20 | Cricket ball drawing in headers |

## Type

- Khand 700: scores, headings, buttons. Khand 600: over numbers.
- Mukta 400, 600, 700: everything else. Body 15px, line height 1.4.
- Main score 84px. Section headings 23px. Nothing under 13px.

## Layout

- Designed at 390 x 844. Side padding 16 to 20px. Touch targets at least 44px.
- Corners: panels 14px, buttons 12px, inputs 10px.
- Bottom tabs: Live, Card, Predict, Chat, Ask.
- Desktop is not designed. Until it is, centre the phone layout.

## Screens

| Screen | Image | HTML | Figma |
|---|---|---|---|
| Sign up or log in | `screens/01-sign-up.png` | `html/01-sign-up.html` | [open](https://www.figma.com/design/p0wmKj9nt9XISpTKqhdERj/Krikbuzz-Live?node-id=2-124) |
| Matches | `screens/02-matches.png` | `html/02-matches.html` | [open](https://www.figma.com/design/p0wmKj9nt9XISpTKqhdERj/Krikbuzz-Live?node-id=2-153) |
| Live match centre | `screens/03-live.png` | `html/03-live.html` | [open](https://www.figma.com/design/p0wmKj9nt9XISpTKqhdERj/Krikbuzz-Live?node-id=2-191) |
| Predict and leaderboard | `screens/04-predict.png` | `html/04-predict.html` | [open](https://www.figma.com/design/p0wmKj9nt9XISpTKqhdERj/Krikbuzz-Live?node-id=2-294) |
| Fan chat | `screens/05-chat.png` | `html/05-chat.html` | [open](https://www.figma.com/design/p0wmKj9nt9XISpTKqhdERj/Krikbuzz-Live?node-id=2-371) |
| Ask the match | `screens/06-ask.png` | `html/06-ask.html` | [open](https://www.figma.com/design/p0wmKj9nt9XISpTKqhdERj/Krikbuzz-Live?node-id=2-437) |
| Scorecard | `screens/07-scorecard.png` | `html/07-scorecard.html` | [open](https://www.figma.com/design/p0wmKj9nt9XISpTKqhdERj/Krikbuzz-Live?node-id=2-498) |
| Innings summary | `screens/08-innings-summary.png` | `html/08-innings-summary.html` | [open](https://www.figma.com/design/p0wmKj9nt9XISpTKqhdERj/Krikbuzz-Live?node-id=2-633) |
| Loading | `screens/09-loading.png` | `html/09-loading.html` | [open](https://www.figma.com/design/p0wmKj9nt9XISpTKqhdERj/Krikbuzz-Live?node-id=2-665) |
| Before the first ball | `screens/10-empty.png` | `html/10-empty.html` | [open](https://www.figma.com/design/p0wmKj9nt9XISpTKqhdERj/Krikbuzz-Live?node-id=2-727) |
| Reconnected, balls replayed | `screens/11-reconnected.png` | `html/11-reconnected.html` | [open](https://www.figma.com/design/p0wmKj9nt9XISpTKqhdERj/Krikbuzz-Live?node-id=2-776) |
| Offline scorecard | `screens/12-offline.png` | `html/12-offline.html` | [open](https://www.figma.com/design/p0wmKj9nt9XISpTKqhdERj/Krikbuzz-Live?node-id=2-848) |
| Errors | `screens/13-errors.png` | `html/13-errors.html` | [open](https://www.figma.com/design/p0wmKj9nt9XISpTKqhdERj/Krikbuzz-Live?node-id=2-941) |
| Wicket alert | `screens/14-wicket-alert.png` | `html/14-wicket-alert.html` | [open](https://www.figma.com/design/p0wmKj9nt9XISpTKqhdERj/Krikbuzz-Live?node-id=2-998) |
| Admin simulator | `screens/15-admin-simulator.png` | `html/15-admin-simulator.html` | [open](https://www.figma.com/design/p0wmKj9nt9XISpTKqhdERj/Krikbuzz-Live?node-id=2-1015) |
| Final over, waiting to log in | `screens/16-final-over-queue.png` | `html/16-final-over-queue.html` | [open](https://www.figma.com/design/p0wmKj9nt9XISpTKqhdERj/Krikbuzz-Live?node-id=11-202) |

## Flows

| Flow | Image | Figma |
|---|---|---|
| Fan journey | `flows/fan-journey.png` | [open](https://www.figma.com/design/p0wmKj9nt9XISpTKqhdERj/Krikbuzz-Live?node-id=3-203) |
| How one ball reaches every fan | `flows/system.png` | [open](https://www.figma.com/design/p0wmKj9nt9XISpTKqhdERj/Krikbuzz-Live?node-id=3-317) |
| Reconnect and replay | `flows/reconnect.png` | [open](https://www.figma.com/design/p0wmKj9nt9XISpTKqhdERj/Krikbuzz-Live?node-id=3-391) |
| Prediction locking and scoring | `flows/prediction.png` | [open](https://www.figma.com/design/p0wmKj9nt9XISpTKqhdERj/Krikbuzz-Live?node-id=3-444) |
| AI guardrails | `flows/ai-guardrails.png` | [open](https://www.figma.com/design/p0wmKj9nt9XISpTKqhdERj/Krikbuzz-Live?node-id=3-516) |
| Final-over rush | `flows/final-over-rush.png` | [open](https://www.figma.com/design/p0wmKj9nt9XISpTKqhdERj/Krikbuzz-Live?node-id=11-278) |

## Behaviour the design depends on

- Save each ball first, then send it. AI commentary follows separately and never delays a ball.
- Overs count legal balls only. A wide adds a run and a new seq, not a legal ball.
- Reconnect: the client sends its last seq. The hub queues new live balls, replays the missed ones in order, sends the queue without repeats, then goes live.
- Predictions: picks for the next over are open during the current one and lock at its first ball, decided by the server. One pick per fan, match, innings and over, held by a unique key.
- Scoring: 10 for the right bucket, 3 for a bucket directly beside it, 0 otherwise. Score each over once only.
- Chat: 5 messages per 10 seconds. Abuse returns HTTP 422 and shows the "Not sent" message.
- Ask the match: the AI picks a lookup from a fixed list, the database runs it, the AI words the result, and every number is checked against the result. No data means a plain refusal.
- Anyone can watch the score as a guest. Login is needed only to predict, chat and ask.
- Reconnect retries wait a random time so fans don't all retry together.

Teams, players and scores in the images are sample data.
