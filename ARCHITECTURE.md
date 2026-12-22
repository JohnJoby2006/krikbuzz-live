# Krikbuzz Live architecture

The Python application serves a single simulated T20 match with ID `demo`. One process owns the simulator, database connection and live sockets. The browser and API share an origin.

## Delivery path

```mermaid
flowchart TD
  S["Simulator or admin"] --> T["Score the ball"]
  T --> C["Commit delivery and points"]
  C --> D[("SQLite in WAL mode")]
  C --> Q["One queue per socket"]
  Q --> B["Fan browsers"]
  B --> H["HTTP API and reconnect"]
  D --> H
  H --> B
  C --> A["Background commentary"]
  A --> D
  A --> Q
```

### Ordering and recovery

1. Every 2.4 seconds the simulator computes the next snapshot. A wide increments the global sequence and team total, leaving the legal-ball count untouched. A wicket counts as a legal ball. Strike rotates on odd runs and at the end of an over.
2. The server commits the snapshot and any points earned for that completed over in one transaction. It then sends the same serialized ball to each socket queue. A failed transaction rolls back before broadcast.
3. For example, a phone last saw sequence 41 and reconnects when the database holds 45. The server reads 42–45 and registers the socket queue without yielding control. Its writer sends 42–45 before draining queued deliveries starting at 46. A full queue disconnects the slow client so it can replay.
4. The browser discards duplicates, requests missing deliveries with the same cursor over HTTP and caches the current innings. The scoreboard uses the server snapshot. The scorecard and chart use the current innings log. A fresh load fetches a recent window of 200 deliveries, which can miss early player details in a pathological innings with more than 200 deliveries.
5. A model response can arrive late. The browser uses its sequence to update the matching line without incrementing the score. The score never depends on model latency.

## Data model

| Table | Key | Data and purpose |
| --- | --- | --- |
| users | id, unique email | Name, server-controlled role, random salt and scrypt password digest |
| sessions | key | Token digest, user ID and expiry in epoch seconds |
| balls | seq | JSON snapshot including innings, batter, bowler, result, runs, wickets, legal-ball count, batting totals and commentary |
| picks | uid, innings, over | Bucket and nullable points. The composite primary key rejects duplicates |
| chat | id | Author, message and timestamp. An index on author and time supports the rolling rate limit |
| summaries | innings | Ordered highlights for the completed innings |

User IDs link sessions, predictions and chat at the application level. This version has no database foreign key enforcement. Sequence and innings numbers increase across games. Odd innings bat first. Even innings chase. The leaderboard sums all settled predictions for the demo.

## Boundaries and trade-offs

- Run rate equals six times runs divided by legal balls. The displayed overs use integer division and remainder, so 7.4 means 46 legal deliveries.
- Only the next over accepts predictions. The bucket edges are 5/6 and 10/11. A correct pick earns 10 points, an adjacent pick earns 3 and an opposite pick earns 0. An early finish settles the partial over. An over that never starts remains unscored.
- Signup always produces a fan. Roles come from the user record on each protected request. Admin-only simulation follows the same scoring path. The browser keeps its bearer token in local storage. Signing out clears it on the device. Server sessions expire after seven days.
- A per-user chat count is checked before and after asynchronous moderation. With a configured model, failure to obtain approval blocks the message. Without a key, a basic keyword list is the only moderation.
- Commentary accepts only a limited sentence pattern. Code substitutes the actual batter, bowler and result. Q&A maps an intent to facts calculated from the latest stored snapshot. Invalid output cannot add a new statistic. Intent classification can still misinterpret ambiguous questions. Highlights select three validated entries from server-computed facts.
- The data store contains full snapshots to make replay and restart simple. It grows with the demo. A production service would separate events and checkpoints, rotate old data, apply request limits and monitor AI usage.

## Scaling to 100,000 fans

A single event loop must enqueue 100,000 messages per delivery. Per-connection memory, outbound bandwidth, synchronous SQLite calls and reconnect bursts are natural bottlenecks. A reconnect with a very old cursor reads the full backlog into memory. Fifty local clients do not establish internet-scale performance.

Keep one elected writer per match. Store ordered events and an outbox in Postgres. Relay committed events through Redis to multiple WebSocket hubs. Subscribe before reading the replay watermark, buffer newer events, stream the missing range in pages, then deduplicate and drain the buffer. Use shared rate limits, bounded queues and metrics for delivery latency and replay lag. No Redis cluster is included.

## Deployment distinction

This diagram covers the Python source. The separate hosted preview uses a Worker, a shared simulation clock, a persisted sequence of outcomes and D1 tables for the timeline, messages and predictions. It supports game bearer accounts and a fallback site profile. It uses deterministic commentary. See [hosted service details](hosted/README.md) for data and runtime differences. Verify the exact API contract on the host you plan to submit.
