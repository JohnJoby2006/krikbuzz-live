"""Read-only WebSocket feed for Vercel. The existing match service owns all state."""
import asyncio
import json
from urllib.parse import parse_qs

import aiohttp

ORIGIN = "https://krikbuzz-live-t20-jn.dancingchick16.chatgpt.site"


async def feed(cursor, send):
    """Relay public events. Recover via ordered HTTP if the upstream upgrade fails."""
    async def deliver(event):
        nonlocal cursor
        if event.get("type") == "ball":
            seq = event["seq"]
            if seq <= cursor:
                return
            if seq != cursor + 1:
                raise ValueError("Unordered replay")
            cursor = seq
        await send({"type": "websocket.send", "text": json.dumps(event, separators=(",", ":"))})

    async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=8)) as client:
        try:
            async with client.ws_connect(
                ORIGIN + "/ws", params={"matchId": "demo", "since": str(cursor)}
            ) as stream:
                while True:
                    event = await stream.receive_json(timeout=7)
                    await deliver(event)
        except (aiohttp.ClientError, TimeoutError, TypeError, ValueError):
            # Only public match data is read here. HTTP chat and picks go directly
            # through the API routes and never share state between connections.
            pass
        while True:
            async with client.get(ORIGIN + "/api/matches/demo/balls", params={"since": cursor},
                                  allow_redirects=False) as response:
                response.raise_for_status()
                rows = (await response.json())["balls"]
            for row in rows:
                await deliver(row)
            await asyncio.sleep(0.85)


async def app(scope, receive, send):
    if scope["type"] == "lifespan":
        while True:
            event = await receive()
            await send({"type": event["type"] + ".complete"})
            if event["type"] == "lifespan.shutdown":
                return
    if scope["type"] == "http":
        await send({"type": "http.response.start", "status": 426,
                    "headers": [(b"content-type", b"application/json")]})
        await send({"type": "http.response.body", "body": b'{"error":"WebSocket required"}'})
        return
    if scope["type"] != "websocket" or (await receive())["type"] != "websocket.connect":
        return
    params = parse_qs(scope.get("query_string", b"").decode("ascii", "replace"))
    raw = params.get("since", ["0"])[0]
    if (params.get("matchId") != ["demo"] or not raw.isascii() or not raw.isdigit()
            or len(raw) > 16 or int(raw) > 9007199254740991):
        await send({"type": "websocket.close", "code": 1008})
        return
    await send({"type": "websocket.accept"})
    stream = asyncio.create_task(feed(int(raw), send))
    inbound = asyncio.create_task(receive())
    try:
        done, _ = await asyncio.wait([stream, inbound], return_when=asyncio.FIRST_COMPLETED)
        if inbound in done and inbound.result()["type"] == "websocket.disconnect":
            return
        await send({"type": "websocket.close", "code": 1011 if stream in done else 1008})
    finally:
        for task in (stream, inbound):
            task.cancel()
        await asyncio.gather(stream, inbound, return_exceptions=True)
