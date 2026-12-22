import os, asyncio, time
os.environ.update(DB=":memory:",AI_KEY="")
from aiohttp.test_utils import TestClient, TestServer
import server
from server import app, delivery, points, sql, tick, next_over, board

async def check():
    s = delivery({}, "Wd")
    assert (s["runs"],s["legal"],s["overs"])==(1,0,"0.0")
    for r in [4,6,0,1,2,"W"]:
        s=delivery(s,r)
    assert (s["runs"],s["wickets"],s["overs"],s["rate"])==(14,1,"1.0",14)
    assert [points(x,"0-5") for x in (5,6,10,11)]==[10,3,3,0]
    async with TestClient(TestServer(app)) as c:
        path="/api/matches/demo/"
        for route in ["/","/style.css","/stadium.webp","/app.js","/sw.js","/icon.svg","/manifest.webmanifest"]:
            response=await c.get(route)
            assert response.status==200 and await response.read()
        original=server.model
        async def invalid(*args):
            return "India scored 999 runs"
        server.model=invalid
        copy=server.last.copy()
        await server.describe(copy)
        assert copy==server.last and "999" not in await server.answer("Top scorer?")
        async def valid(*args):
            return "BATTER faces BOWLER — RESULT!"
        server.model=valid
        await server.describe(server.last)
        assert server.last["commentary"].endswith("!")
        server.model=original
        async def post(url,data,status):
            r=await c.post(url,json=data,headers=headers)
            assert r.status==status,(url,r.status,await r.text())
            return await r.json()
        headers={}
        assert await (await c.get("/api/health")).json()=={"status":"ok"}
        user=dict(email="fan@example.org",password="test-pass",name="Fan",role="admin")
        assert (await post("/api/auth/signup",user,200))["user"]["role"]=="fan"
        headers["Authorization"]="Bearer "+(await post("/api/auth/login",user,200))["token"]
        await post(path+"simulate",{},403)
        await post(path+"chat",dict(text="idiot"),422)
        for i in range(6):
            await post(path+"chat",dict(text="India!"),200 if i<5 else 429)
        assert "only" in (await post(path+"ask",dict(question="weather"),200))["answer"]
        n,o=next_over()
        pick=dict(innings=n,over=o,bucket="6-10")
        await post(path+"predictions",pick,200)
        assert (await (await c.get(path+"picks",headers=headers)).json())[0]["bucket"]==pick["bucket"]
        await post(path+"predictions",pick,409)
        while not board():
            tick()
        await post(path+"predictions",pick,409)
        sql("UPDATE users SET role='admin'")
        s=await post(path+"simulate",{},200)
        start=s["seq"]
        async def join(seq):
            return await c.ws_connect("/ws?matchId=demo&since="+str(seq))
        sockets=await asyncio.gather(*(join(start) for _ in range(50)))
        async def receive(ws,seq):
            while True:
                event=await ws.receive_json(timeout=4)
                if event["type"]=="ball":
                    assert event["seq"]==seq
                    return time.time()-event["ts"]
        worst=0
        for seq in range(start+1,start+4):
            worst=max(worst,*await asyncio.gather(*(receive(ws,seq) for ws in sockets)))
        assert worst<1
        await asyncio.gather(*(ws.close() for ws in sockets))
        for _ in range(4):
            tick()
        ws=await join(seq)
        tick()
        for i in range(1,6):
            await receive(ws,seq+i)
        replay=await (await c.get(path+"balls?since="+str(seq))).json()
        assert [r["seq"] for r in replay["balls"]][:5]==list(range(seq+1,seq+6))
        await ws.close()
        while not server.last["ended"]:
            tick()
        await asyncio.sleep(0)
        assert len((await (await c.get(path+"summary")).json())["highlights"])==3
        target=server.last["runs"]+1
        tick()
        assert server.last["target"]==target
        print("PASS 50 clients x 3 deliveries, worst %.1f ms. Replay and API passed."%(worst*1000))
asyncio.run(check())
