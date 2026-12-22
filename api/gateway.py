"""Forward only documented JSON operations to the shared Krikbuzz match service."""
import json
from urllib.parse import parse_qs

import aiohttp

BASE = "https://krikbuzz-live-t20-jn.dancingchick16.chatgpt.site/api/"
MATCH = "matches/demo/"
GETS = {"health", "matches", *(MATCH + s for s in ("balls", "chat", "leaderboard", "summary", "picks", "me"))}
POSTS = {"auth/signup", "auth/login", *(MATCH + s for s in ("ask", "predictions", "chat", "simulate"))}
HEADERS = [(b"content-type", b"application/json"), (b"cache-control", b"private, no-store")]


async def app(scope, receive, send):
    if scope["type"] == "lifespan":
        while True:
            event = await receive()
            await send({"type": event["type"] + ".complete"})
            if event["type"] == "lifespan.shutdown":
                return
    if scope["type"] != "http":
        return

    async def error(status, message):
        await send({"type": "http.response.start", "status": status, "headers": HEADERS})
        await send({"type": "http.response.body", "body": json.dumps({"error": message}).encode()})

    method = scope["method"]
    query = parse_qs(scope["query_string"].decode("ascii", "replace"))
    path = scope["path"].removeprefix("/api/")
    route = path if path in GETS | POSTS else query.get("route", [""])[0]
    if route not in GETS | POSTS:
        return await error(404, "Unknown match route.")
    if route not in {"GET": GETS, "POST": POSTS}.get(method, set()):
        return await error(405, "Unsupported method.")

    headers = {"Accept": "application/json"}
    incoming = dict(scope["headers"])
    auth = incoming.get(b"authorization", b"")
    if auth.startswith(b"Bearer ") and route in {MATCH + s for s in ("me","picks","chat","predictions","simulate")}:
        headers["Authorization"] = auth.decode("latin1")
    body = bytearray()
    if method == "POST":
        headers["Content-Type"] = "application/json"
        while True:
            msg = await receive()
            if msg["type"] == "http.disconnect":
                return
            body.extend(msg.get("body", b""))
            if len(body) > 8192:
                return await error(413, "Request too large.")
            if not msg.get("more_body"):
                break
    params = {"since": query.get("since", ["0"])[0]} if route == MATCH + "balls" else {}
    try:
        async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=8)) as client:
            async with client.request(method, BASE + route, headers=headers, params=params,
                                      data=bytes(body) if method == "POST" else None,
                                      allow_redirects=False) as upstream:
                if upstream.content_type != "application/json":
                    return await error(502, "The match service did not return JSON.")
                data = await upstream.read()
                status = upstream.status
    except (aiohttp.ClientError, TimeoutError):
        return await error(503, "The match service is temporarily unavailable.")
    await send({"type": "http.response.start", "status": status, "headers": HEADERS})
    await send({"type": "http.response.body", "body": data})
