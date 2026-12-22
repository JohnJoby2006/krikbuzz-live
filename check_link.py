"""Read-only checks of the match service from a client without login cookies."""
import argparse
import asyncio
from urllib.parse import urlsplit

from aiohttp import ClientSession, ClientTimeout


async def verify(base):
    base = base.rstrip("/")
    url = urlsplit(base)
    if url.scheme not in ("https", "http") or not url.hostname or url.username or url.query or url.fragment:
        raise ValueError("Provide the app URL, without credentials or parameters.")
    async with ClientSession(timeout=ClientTimeout(total=15)) as client:
        async def get(path):
            async with client.get(base + path, allow_redirects=False) as response:
                if response.status != 200 or response.content_type != "application/json":
                    raise ValueError(f"{path} returned {response.status} {response.content_type}. Check access and redirects.")
                return await response.json()

        if await get("/api/health") != {"status": "ok"}:
            raise ValueError("Unexpected health response.")
        matches = await get("/api/matches")
        match = next((m for m in matches if m.get("id") == "demo"), None)
        if not match or not isinstance(match.get("seq"), int):
            raise ValueError("Missing demo match or sequence number.")
        start = match["seq"]
        cursor = max(0, start - 2)
        replay = await get(f"/api/matches/demo/balls?since={cursor}")
        if [b["seq"] for b in replay["balls"] if b["seq"] <= start] != list(range(cursor + 1, start + 1)):
            raise ValueError("REST replay has a gap.")
        scheme = "wss" if url.scheme == "https" else "ws"
        endpoint = url._replace(scheme=scheme).geturl() + f"/ws?matchId=demo&since={cursor}"
        async with client.ws_connect(endpoint) as socket:
            async with asyncio.timeout(15):
                while cursor < start + 2:
                    event = await socket.receive_json()
                    if event.get("type") != "ball":
                        continue
                    if event.get("seq") != cursor + 1:
                        raise ValueError("WebSocket replay had a gap or duplicate.")
                    cursor += 1
        print(f"PASS anonymous health, demo, REST replay and WebSocket through seq {cursor}.")
        print("This check does not verify signups, the AI provider, uptime or 50-client latency.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("url")
    try:
        asyncio.run(verify(parser.parse_args().url))
    except Exception as exc:
        raise SystemExit(f"CHECK FAILED ({type(exc).__name__}) {exc}") from None
