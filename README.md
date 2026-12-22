# Krikbuzz Live

[Open the match centre](https://krikbuzz-live-t20-jn.dancingchick16.chatgpt.site) · [Architecture and data model](ARCHITECTURE.md) · [Hosted service](hosted/README.md)

Follow an India–Australia T20 simulation, inspect each delivery, predict the next over and ask questions about the current innings. The match ID is `demo`. The scoreboard advances every 2.4 seconds.

![Cricket at night](web/stadium.webp)

## Feature status

| Feature | Python reference server | Public Worker |
| --- | --- | --- |
| Fan signup, login and role checks | SQLite and bearer sessions | D1, bearer sessions and optional site profile |
| Ball storage | One row per delivery | Persisted cycle and clock with deterministic replay |
| Live delivery | WebSocket hub and HTTP fallback | WebSocket handler and HTTP fallback. External WebSocket latency remains unverified |
| Predictions | One pick per over, score on completion | Same buckets and points. Settles on leaderboard reads or a connected over end |
| Fan chat | Live messages, rate limit, optional model moderation | Stored messages, rate limit and keyword filter |
| Commentary, Q&A, three highlights | Optional external model with data constraints | Templates and computed facts. No external LLM |
| Interface | Scorecard, analytics, dark mode, offline cache | Scorecard, analytics and dark mode |
| Voice and alerts | Browser support and notification permission required | Browser voice and in-page alerts while open |
| Redis and background Web Push | Not implemented | Not implemented |

## Quick start

On Windows, install Python 3.12, extract the entire ZIP and double-click Start-Krikbuzz.bat. Keep its window open. The first run needs internet to install dependencies.

Python 3.12, aiohttp, SQLite and browser JavaScript. One simulated India vs Australia T20 at /api/matches/demo. No frontend build.

## Live match centre

The demo is a simulation. It updates every 2.4 seconds. Tap Commentary to filter for wickets, boundaries or dots. Scorecard and Analytics recompute the current innings from the stored delivery log. The asterisk on the player strip marks the next batter on strike. The last bowler’s figures use wickets–runs. In a chase, RRR is the runs still needed divided by remaining legal balls, multiplied by six.

Use the moon button for dark mode, bell for wicket alerts and the speaker for live spoken commentary on compatible devices. Microphone input depends on browser support. If the connection drops, the app keeps the most recent score visible and catches up in order. The local Python service includes fan signup and optional external AI. The public Worker uses a shared, timed simulation with template commentary.

## Start on Windows PowerShell

Extract the zip, open its folder in VS Code and run

    py -m venv .venv
    .\.venv\Scripts\python -m pip install -r requirements.txt
    .\.venv\Scripts\python test_match.py
    .\.venv\Scripts\python server.py

Open http://localhost:8000. Choose Sign in → Create account. Predictions and chat need an account. Try two browser profiles. On Linux use python3 and .venv/bin/python.

## Test logins

For a normal fan account, choose **Sign in → Create account**. Use a unique test email and a new password of at least eight characters. Sign out and log back in to verify persistence. No shared admin credentials are published.

For local role testing run `python demo_accounts.py` inside the virtual environment. It prints temporary passwords for `fan@example.org` and `admin@example.org` and starts an isolated service at http://127.0.0.1:8090. Closing it discards the database. These accounts do not exist on the public site.

## API contract

All request bodies are JSON. Use the returned token as `Authorization: Bearer <token>` on protected routes. Replace `:id` with `demo`.

| Method | Path | Request or response |
| --- | --- | --- |
| GET | `/api/health` | `{"status":"ok"}` |
| POST | `/api/auth/signup` | email, password and name → token and user |
| POST | `/api/auth/login` | email and password → token and user |
| GET | `/api/matches` | Array of latest match snapshots |
| GET | `/api/matches/:id/balls?since=41` | Object with a balls array in ascending order, excluding sequence 41 |
| WebSocket | `/ws?matchId=demo&since=41` | Replay, then live messages. Each ball has type ball and integer seq |
| POST | `/api/matches/:id/predictions` | Fan. Integer innings, one-based over and bucket `0-5`, `6-10` or `11+` |
| GET | `/api/matches/:id/leaderboard` | Ranked users with points |
| POST | `/api/matches/:id/chat` | Fan. text up to 280 characters. Abuse returns 422, rate limit returns 429 |
| POST | `/api/matches/:id/ask` | question → answer |
| POST | `/api/matches/:id/simulate` | Admin only. Advance one ball |

Run `python test_match.py` for isolated functional checks and three deliveries to 50 local WebSocket clients. To check an actual deployment without cookies, run `python check_link.py https://krikbuzz-live-t20-jn.dancingchick16.chatgpt.site`. This second test uses one connection. It reports a failure if only fallback HTTP polling works.

## Environment and AI

See [.env.example](.env.example) for names and sample values. The Python application reads process variables. It does not parse a dotenv file. `PORT` defaults to 8000 and `DB` defaults to match.db in the working directory.


Set these server environment variables before starting. Use the hosting provider's secret settings in production. Never put a token in web/ or commit it.

    $env:AI_KEY = Read-Host "Provider API key"
    $env:AI_MODEL = "gpt-4o-mini"
    $env:AI_URL = "https://api.openai.com/v1/chat/completions"

The URL and model are defaults. An equivalent chat completions endpoint may be substituted. Check model availability, budget and quota. One request per delivery means about 36,000 daily plus questions, moderation and highlights. The provider receives ball facts, fan questions and chat text. Without a key the app uses templates, keyword matching and a short abuse filter. That mode does not satisfy the AI requirement. With a configured key a moderation failure blocks the message. Other tasks fall back to stored facts. Check with a real key before judging.

## Hosting

Use a continuously running Docker web service with HTTPS, WebSocket upgrades, one replica and a persistent writable volume at /data (container user cricket, UID 1000 on the base image). Route traffic to PORT, default 8000. Health path /api/health. Disable sleeping. For a local Docker run use

    docker build -t krikbuzz .
    docker run --rm -p 8000:8000 -v cricket-data:/data -e AI_KEY krikbuzz

Check the public URL in two devices. Confirm live updates, then toggle network off and back on. Test moderation with an insult that is outside the local filter. Inspect WebSocket frames for commentary. Verify the provider dashboard for successful calls. Use HTTPS for service worker and microphone access. Increment the cache version in web/sw.js when releasing frontend changes.

All signups are fans. To provision an admin, verify ownership of the account yourself and run the following in the Python shell on the server with the same DB environment. Replace the example address.

    import server
    server.sql("UPDATE users SET role='admin' WHERE email=?", ("verified@example.org",))

POST /api/matches/demo/simulate adds one ball. Authorization uses Bearer followed by a space and the token. Sessions expire after seven days. Sign out removes the browser token locally. Before public exposure put request limits on signup, login and ask at the reverse proxy, cap AI spend and back up the database.

## AI usage log

| Date | Tool | Contribution and validation |
| --- | --- | --- |
| 21 Dec 2026 | ChatGPT / Codex | Generated application code, server logic, UI, test scripts and documentation from the challenge brief. Ran the local API, ordering, replay, scoring and role tests. |
| 21 Dec 2026 | Image generation | Created the cricket stadium and batter illustration used in the header. |
| 21 Dec 2026 | ChatGPT / Codex | Implemented the hosted Worker and a D1-compatible test harness. The harness uses SQLite and a controlled clock. |
| Runtime | Optional chat-completions provider | The Python server uses a configured provider for commentary wording, question intent, chat classification and highlight selection. Tests mock model outputs. Live provider behavior has not been verified. |

## Twenty-minute walkthrough

1. **0–4 minutes, score.** Read delivery in server.py. Sequence numbers count all events of type ball. Wides add a run but no legal ball. The overs string uses quotient and remainder, while run rate uses runs times six divided by legal balls. The simulator models ordinary runs, wides and wickets. Each innings ends at 120 legal deliveries, ten wickets or a successful chase. Odd innings bat first and even innings chase. Innings IDs keep increasing across games. The leaderboard is cumulative.
2. **4–8 minutes, reconnect.** Look at socket, broadcast and connect in web/app.js. The browser caches the current innings, initially displays twelve deliveries and reconnects with its latest sequence. SQLite returns larger keys in order. No await separates reading history and registering the live queue, so the event loop cannot slip a tick between them. Each writer drains history first. A slow fan gets disconnected at 256 queued messages and can replay. A new page loads the latest 200 deliveries and filters to the current innings. A stalled socket triggers REST recovery using the same sequence cursor.
3. **8–11 minutes, predictions.** Over numbers start at one. Only the next over accepts picks. The last over opens the following innings. The users, innings and over key prevents duplicates. A single transaction persists each delivery and settles the over. Adjacent buckets earn three points. A partial final over scores on actual runs. Picks for overs skipped by early termination remain unscored.
4. **11–15 minutes, AI and chat.** Show describe, answer, summarize and api. Broadcast happens before any model work. Commentary is generated with a narrow grammar and server-substituted values. The model selects a supported question category. Only Python formats the answer from the latest persisted snapshot. Unsupported categories receive a refusal. Highlights use validated indices. Moderation and rate limiting happen before saving a message, with a second count after asynchronous moderation.
5. **15–18 minutes, demo.** Run test_match.py. It starts a temporary in-memory server, checks API behavior and scores, tests mocked AI outputs, receives three deliveries on 50 sockets, then checks replay and innings rollover. This measures localhost only. Try the scorecard after an offline reload and the voice button in a supported browser. Notifications need an open connected page and permission. There is no background Web Push service.
6. **18–20 minutes, scale.** At 100,000 fans a single event loop, socket memory, outbound bandwidth and synchronous replay reads become bottlenecks. The append-only full snapshots also grow continuously. Use one elected simulation writer, Postgres with an indexed match and sequence key, a transactional outbox and Redis pub/sub for multiple hubs. Subscribe before reading the replay watermark, buffer newer events and deduplicate by sequence. Recover pub/sub gaps from storage. Paginate old replays, batch writes, monitor p99 latency and use shared rate counters. Redis scaling is not included in this build.
