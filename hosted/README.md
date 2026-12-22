# Public match service

The hosted service runs in a JavaScript Worker with a D1 database. The Worker in this directory is the server source for the public link. The generated entry file embeds the same frontend assets used by the Python version. No external provider key, account-specific hosting metadata or production database is included.

Run these commands in this directory with Node.js 24.

    node build.mjs
    node scripts/check-match.mjs

The first command writes `dist/index.mjs`. The second uses an in-memory SQLite adapter and a controlled clock. It checks replay, scoring, chat limits, account creation and admin enforcement. It does not open a live WebSocket. For a compatible deployment, bind D1 as DB and apply the ordered SQL migrations under drizzle once per database. Serve the generated module as the Worker entry point. The hosting layer must control the optional Sites identity header. On an unrelated host, remove the Sites identity fallback or ensure client-supplied identity headers are stripped.

## Why the servers differ

The hosted environment runs request handlers. A shared start time and an encoded cycle of simulated innings determine the current sequence even when nobody is watching. The server stores this cycle and start time in D1. It reconstructs the same snapshot for each sequence, including wides and wickets. An admin advance adds a time-stamped extra delivery. Every open socket schedules the next boundary and replays events in order. If the edge does not pass the WebSocket upgrade, the UI switches to HTTP recovery. Chat and standings also refresh over HTTP.

D1 holds fans, login digests, chat, picks, manual advances and the timeline. The public service supports bearer signup and login, and signed-in site visitors can use their existing site profile. Picks settle on a standings read or a connected over-end update. Public questions and summaries use computed facts, commentary uses templates and filtering uses a word list. The external AI integration and offline service worker are in the Python build. The two databases are independent.
