# Krikbuzz Live on Vercel

[Open the public match centre](https://krikbuzz-live-theta.vercel.app/)

Vercel serves the match centre and the WebSocket endpoint. The production files come from this repository. The match clock, fan accounts, chat, predictions and standings continue to use the original [Worker and D1 database](hosted/README.md). Keep that service published and public. The two websites use separate browser storage, so sign in again on the Vercel domain with an existing fan account.

## Deployment

Use the repository root, the Other preset and the settings in `vercel.json`. The build runs `node build-vercel.mjs` and copies only the seven web assets into `public/`. The Python functions share `api/requirements.txt`. No local database, provider keys or extra environment variables are needed on Vercel.

An upload deploys a snapshot. Further commits reach production only after another deployment or after the repository has been connected to the Vercel project for automatic deployment.

## Request flow

- The browser reads and writes through same-origin `/api/health`, `/api/auth/*` and `/api/matches` routes. The Python gateway forwards only supported routes and the game bearer token where required. Cookies and browser identity headers stay out of the upstream requests.
- The browser connects to `/ws?matchId=demo&since=<seq>`. The Python function in `api/live.py` forwards public events and switches to ordered HTTP replay if the upstream socket drops. Only the match ID and delivery cursor are used for this stream.
- Function timeouts can close a socket. The app reconnects from its last sequence and requests missing deliveries over HTTP. Chat and standings refresh separately.
- If the Worker URL changes, update the API base in `api/gateway.py` and the origin in `api/live.py` together. Vercel does not run `server.py` or enable its optional external AI integration.

## Verification

Run the local checks in [README.md](README.md), then run the following from the repository root with the Python requirements installed.

    python check_link.py https://krikbuzz-live-theta.vercel.app

Also open a private browser window. Confirm that the score changes, open Scorecard, and select Run rate under Ask the match. A working scoreboard alone cannot confirm the WebSocket path because HTTP recovery can keep it moving.

## AI usage log

On 22 December 2026, ChatGPT and Codex prepared the Vercel configuration, web asset build, Python API gateway and stream relay and deployment notes. Local checks used a simulated upstream to test sequential delivery, reconnects and HTTP recovery.
