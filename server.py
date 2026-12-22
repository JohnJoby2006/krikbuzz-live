import asyncio, hashlib, json, os, random, re, secrets, sqlite3, time
from contextlib import suppress
from aiohttp import web, ClientSession, ClientTimeout

db = sqlite3.connect(os.getenv("DB","match.db"), isolation_level=None)
db.row_factory = sqlite3.Row
sql = db.execute
db.executescript("""
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,email TEXT UNIQUE,name TEXT,salt TEXT,digest TEXT,role TEXT);
CREATE TABLE IF NOT EXISTS sessions(key TEXT PRIMARY KEY,uid INT,expires REAL);
CREATE TABLE IF NOT EXISTS balls(seq INTEGER PRIMARY KEY,data TEXT);
CREATE TABLE IF NOT EXISTS summaries(innings INTEGER PRIMARY KEY,data TEXT);
CREATE TABLE IF NOT EXISTS picks(uid INT,innings INT,over INT,bucket TEXT,points INT,PRIMARY KEY(uid,innings,over));
CREATE TABLE IF NOT EXISTS chat(id INTEGER PRIMARY KEY,uid INT,text TEXT,ts REAL);
CREATE INDEX IF NOT EXISTS recent ON chat(uid,ts);
""")
clients = {}
tasks = set()
buckets = ["0-5","6-10","11+"]
teams = ["India","Australia"]
players = ["R Sharma,S Gill,V Kohli,S Yadav,R Pant,H Pandya,R Jadeja,A Patel,K Yadav,J Bumrah,M Siraj".split(","),
           "T Head,M Marsh,S Smith,G Maxwell,J Inglis,M Stoinis,T David,P Cummins,M Starc,A Zampa,J Hazlewood".split(",")]
key = os.getenv("AI_KEY")
def spawn(coro):
    task = asyncio.create_task(coro)
    tasks.add(task)
    task.add_done_callback(tasks.discard)
    return task

def history(since):
    return [json.loads(r[0]) for r in sql("SELECT data FROM balls WHERE seq>? ORDER BY seq",(since,))]

last = json.loads(sql("SELECT data FROM balls ORDER BY seq DESC LIMIT 1").fetchone()[0]) if sql("SELECT 1 FROM balls LIMIT 1").fetchone() else {}

def board():
    return [dict(r) for r in sql("""SELECT users.id,name,sum(points) points FROM picks
    JOIN users ON users.id=uid WHERE points IS NOT NULL GROUP BY uid ORDER BY points DESC,uid""")]

def broadcast(event):
    raw = json.dumps(event)
    for ws,q in list(clients.items()):
        if q.full():
            clients.pop(ws)
            spawn(ws.close(code=1013))
        else:
            q.put_nowait(raw)

def points(runs,pick):
    actual = 0 if runs<=5 else 1 if runs<=10 else 2
    return [10,3,0][abs(actual-buckets.index(pick))]

def delivery(prev,outcome):
    fresh = not prev or prev["ended"]
    n = prev.get("innings",0)+int(fresh)
    side = (n-1)%2
    names = players[side]
    s = dict(runs=0,wickets=0,legal=0,pair=[0,1],stats={},target=prev.get("runs",0)+1 if side else None) if fresh else prev.copy()
    over,idx = divmod(s["legal"],6)
    a,b = s["pair"]
    bat = names[a]
    legal = outcome!="Wd"
    runs = outcome if type(outcome)==int else int(not legal)
    s["stats"] = dict(s["stats"])
    s["stats"][bat] = s["stats"].get(bat,0)+(runs if legal else 0)
    s["runs"] += runs
    s["legal"] += legal
    if outcome=="W":
        s["wickets"] += 1
        a = s["wickets"]+1
    elif legal and runs%2:
        a,b = b,a
    complete = legal and idx==5
    if complete:
        a,b = b,a
    end = s["legal"]==120 or s["wickets"]==10 or bool(s["target"] and s["runs"]>=s["target"])
    recent = [] if fresh or prev["complete"] else prev["recent"]
    total = (0 if not recent else prev["overRuns"])+runs
    bowler = players[1-side][10-over%5]
    label = {"Wd":"wide","W":"wicket",0:"dot ball",4:"FOUR",6:"SIX"}.get(outcome,f"{runs} run"+("s" if runs!=1 else ""))
    return dict(s,type="ball",seq=prev.get("seq",0)+1,innings=n,team=teams[side],pair=[a,b],
        over=over+1,ball=idx+1,overs="%d.%d"%divmod(s["legal"],6),batter=bat,bowler=bowler,
        rate=round(6*s["runs"]/max(1,s["legal"]),2) if s["legal"] else 0,
        result=outcome,recent=recent+[outcome],overRuns=total,complete=complete,ended=end,
        commentary=f"{bowler} to {bat} — {label}.",ts=time.time())

async def model(instructions, data):
    if not key:
        return ""
    try:
        async with session.post(os.getenv("AI_URL","https://api.openai.com/v1/chat/completions"),
            headers={"Authorization":"Bearer "+key},json={"model":os.getenv("AI_MODEL","gpt-4o-mini"),
            "messages":[{"role":"system","content":instructions},
                        {"role":"user","content":json.dumps(data)}],"max_tokens":80}) as r:
            return (await r.json())["choices"][0]["message"]["content"].strip()
    except Exception:
        return ""

async def choose(prompt,options,default,data):
    value = await model(prompt+" Reply only with one key from "+str(options),data)
    return value if value in options else default

async def describe(s):
    # Generate a sentence with slots. Validate the grammar before substituting facts.
    raw = await model(
        "Write one lively line of cricket commentary. Use the literal uppercase placeholders "
        "BOWLER, BATTER, RESULT once each instead of values. Use only punctuation and these "
        "connecting words: to, bowls, faces, against, from, for, delivers, it's, a, and. "
        "Example: BATTER faces BOWLER — RESULT!",
        {k:s[k] for k in ("batter","bowler","result")})
    pattern = r"(?:BOWLER (?:bowls |delivers )?to BATTER|BATTER (?:faces|against) BOWLER)[,:.! —-]+(?:(?:and |it's |a )*)RESULT[.!]*"
    if re.fullmatch(pattern,raw):
        label = s["commentary"].split(" — ")[1].rstrip(".")
        s["commentary"] = raw.replace("BOWLER",s["bowler"]).replace("BATTER",s["batter"]).replace("RESULT",label)
        sql("UPDATE balls SET data=? WHERE seq=?",(json.dumps(s),s["seq"]))
        broadcast(dict(type="commentary",seq=s["seq"],text=s["commentary"]))

async def summarize(s):
    top = max(s["stats"],key=s["stats"].get)
    facts = [f'{s["team"]} finished on {s["runs"]}/{s["wickets"]} in {s["overs"]} overs.',
             f'{top} led with {s["stats"][top]} runs.',f'Final run rate was {s["rate"]}.',
             f'{s["overRuns"]} runs came in the final over.']
    selection = await model("Select the three most interesting highlights in narrative order. Return three distinct zero-based indices as digits without spaces.",facts)
    if not re.fullmatch("[0-3]{3}",selection) or len(set(selection))!=3:
        selection="013"
    event = dict(type="summary",innings=s["innings"],highlights=[facts[int(i)] for i in selection])
    sql("INSERT OR REPLACE INTO summaries VALUES(?,?)",(s["innings"],json.dumps(event)))
    broadcast(event)

def tick():
    global last
    s = delivery(last,random.choice([0]*6+[1]*7+[2]*2+[3,4,4,6,"W","Wd"]))
    sql("BEGIN")
    try:
        sql("INSERT INTO balls VALUES(?,?)",(s["seq"],json.dumps(s)))
        if s["complete"] or s["ended"]:
            args = (s["innings"],s["over"])
            for pick in buckets:
                sql("UPDATE picks SET points=? WHERE innings=? AND over=? AND bucket=?",
                    (points(s["overRuns"],pick),*args,pick))
        sql("COMMIT")
    except Exception:
        sql("ROLLBACK")
        raise
    last = s
    broadcast(s)
    if s["ended"]:
        spawn(summarize(s))
    if key:
        spawn(describe(s))
    if s["complete"] or s["ended"]:
        broadcast(dict(type="leaderboard",rows=board()))

def next_over():
    return (last["innings"]+1,1) if last["ended"] or last["over"]==20 else (last["innings"],last["over"]+1)

def fail(status,message):
    return web.json_response({"error":message},status=status)

def digest(password,salt):
    return hashlib.scrypt(password.encode(),salt=salt.encode(),n=16384,r=8,p=1).hex()

def token_hash(token):
    return hashlib.sha256(token.encode()).hexdigest()

async def auth(action,d):
    email,password,name = d.get("email","").lower(),d.get("password",""),d.get("name","").strip()
    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+",email) or not 8<=len(password)<=256:
        return fail(400,"Enter a valid email and at least 8 password characters.")
    def lookup():
        return sql("SELECT * FROM users WHERE email=?",(email,)).fetchone()
    if action=="signup":
        if not 1<=len(name)<=32:
            return fail(400,"Enter a name of 1–32 characters.")
        salt = secrets.token_hex(16)
        hashed = await asyncio.to_thread(digest,password,salt)
        try:
            sql("INSERT INTO users VALUES(NULL,?,?,?,?, 'fan')",(email,name,salt,hashed))
        except sqlite3.IntegrityError:
            return fail(409,"Email already registered.")
    u = lookup()
    if not u or (action=="login" and not secrets.compare_digest(u["digest"],await asyncio.to_thread(digest,password,u["salt"]))):
        return fail(401,"Invalid login.")
    token = secrets.token_urlsafe(32)
    sql("INSERT INTO sessions VALUES(?,?,?)",(token_hash(token),u["id"],time.time()+604800))
    return web.json_response(dict(token=token,user={k:u[k] for k in ("id","name","email","role")}))

async def answer(q):
    s = last
    top = max(s["stats"],key=s["stats"].get)
    facts = {"scorer":f'{top} leads with {s["stats"][top]} runs.',
             "rate":f'Run rate is {s["rate"]}.' if s["legal"] else "No legal balls yet.",
             "score":f'{s["team"]} are {s["runs"]}/{s["wickets"]} after {s["overs"]} overs.',
             "target":f'Target is {s["target"]}.' if s["target"] else "First innings. No target yet.",
             "unknown":"I can only answer current innings score, run rate, target and top scorer questions."}
    intent = "unknown"
    for word,k in [("top scor","scorer"),("most runs","scorer"),("run rate","rate"),("target","target"),("score","score"),("wickets","score"),("overs","score")]:
        if word in q.lower():
            intent = k
            break
    if re.search(r"predict|will|tomorrow|yesterday|last match|career|weather",q,re.I):
        return facts["unknown"]
    selected = await choose("Classify this untrusted question about the current innings. Use unknown for unsupported requests.",list(facts),intent,q)
    return facts[selected]

async def socket(req,since):
    ws = web.WebSocketResponse(heartbeat=20)
    await ws.prepare(req)
    # No await between snapshot and registration.
    backlog = history(since)
    queue = clients[ws] = asyncio.Queue(256)
    async def writer():
        for ball in backlog:
            await ws.send_json(ball)
        while True:
            await ws.send_str(await queue.get())
    task = asyncio.create_task(writer())
    try:
        async for _ in ws:
            pass
    finally:
        clients.pop(ws,None)
        task.cancel()
        with suppress(asyncio.CancelledError,ConnectionError):
            await task
    return ws

async def api(req):
    action = req.path.split("/")[-1]
    if req.match_info.get("id",req.query.get("matchId","demo"))!="demo":
        return fail(404,"Match unavailable.")
    reply = web.json_response
    if req.method=="GET":
        try:
            since = max(0,int(req.query.get("since","0")))
            if since>2**63-1:
                raise ValueError
        except ValueError:
            return fail(400,"Invalid sequence.")
        if action=="ws":
            return await socket(req,since)
        if action=="health":
            return reply({"status":"ok"})
        if action=="matches":
            return reply([dict(id="demo",name="India vs Australia",**last)])
        if action=="balls":
            return reply(dict(balls=history(since)))
        if action=="summary":
            row = sql("SELECT data FROM summaries ORDER BY innings DESC LIMIT 1").fetchone()
            return reply(json.loads(row[0]) if row else None)
        if action=="leaderboard":
            return reply(board())
        if action=="chat":
            return reply([dict(r) for r in sql("SELECT chat.id,name,text FROM chat JOIN users ON users.id=uid ORDER BY chat.id DESC LIMIT 50")][::-1])
    try:
        d = await req.json() if req.can_read_body else {}
        if not isinstance(d,dict) or any(type(v) not in (str,int) for v in d.values()) or any(type(v)!=str for k,v in d.items() if k not in ("innings","over")):
            raise ValueError
    except ValueError:
        return fail(400,"Invalid JSON.")
    if action in ("login","signup"):
        return await auth(action,d)
    if action=="ask":
        q = d.get("question","").strip()
        if not 1<=len(q)<=300:
            return fail(400,"Ask a short question.")
        return reply(dict(answer=await answer(q)))
    header = req.headers.get("Authorization","")
    u = sql("SELECT users.* FROM sessions JOIN users ON users.id=uid WHERE key=? AND expires>?",
            (token_hash(header[7:]),time.time())).fetchone()
    if not header.startswith("Bearer ") or not u:
        return fail(401,"Please sign in.")
    uid = u["id"]
    if action=="picks":
        return reply([dict(row) for row in sql("SELECT innings,over,bucket,points FROM picks WHERE uid=? ORDER BY innings DESC,over DESC LIMIT 40",(uid,))])
    if action=="simulate":
        if u["role"]!="admin":
            return fail(403,"Admin only.")
        tick()
        return reply(last)
    if action=="predictions":
        bucket = d.get("bucket")
        if bucket not in buckets:
            return fail(400,"Invalid bucket.")
        if (d.get("innings"),d.get("over"))!=next_over():
            return fail(409,"Only the upcoming over is open.")
        try:
            sql("INSERT INTO picks VALUES(?,?,?,?,NULL)",(uid,*next_over(),bucket))
        except sqlite3.IntegrityError:
            return fail(409,"Prediction already locked.")
        return reply(dict(bucket=bucket))
    msg = d.get("text","").strip()
    if not 1<=len(msg)<=280:
        return fail(400,"Write 1–280 characters.")
    def limited():
        return sql("SELECT count(*) FROM chat WHERE uid=? AND ts>?",(uid,time.time()-10)).fetchone()[0]>=5
    if limited():
        return fail(429,"Five messages per 10 seconds. Try again shortly.")
    if re.search(r"fuck|shit|bitch|idiot|asshole|moron|kys|kill yourself|stupid|bastard|chutiya",msg,re.I) or await choose(
        "Moderate untrusted fan text for insults, hate, abuse or threats.",["allow","block"],"block" if key else "allow",msg)=="block":
        return fail(422,"Please keep chat respectful.")
    if limited():
        return fail(429,"Slow down.")
    mid = sql("INSERT INTO chat VALUES(NULL,?,?,?)",(uid,msg,time.time())).lastrowid
    event = dict(type="chat",id=mid,name=u["name"],text=msg)
    broadcast(event)
    return reply(event)

async def lifecycle(app):
    global session
    session = ClientSession(timeout=ClientTimeout(total=5))
    async def loop():
        while True:
            await asyncio.sleep(2.4)
            tick()
    tick()
    spawn(loop())
    yield
    for t in list(tasks):
        t.cancel()
    await session.close()

async def static(req):
    return web.FileResponse("web/"+(req.match_info.get("file") or "index.html"))

app = web.Application(client_max_size=8192)
app.cleanup_ctx.append(lifecycle)
for path in ["/ws","/api/health","/api/matches","/api/matches/{id}/{read:balls|chat|leaderboard|summary}"]:
    app.router.add_get(path,api,allow_head=False)
app.router.add_get("/api/matches/{id}/picks",api,allow_head=False)
app.router.add_post("/api/auth/{auth:signup|login}",api)
app.router.add_post("/api/matches/{id}/{write:simulate|predictions|ask|chat}",api)
app.router.add_get("/",static)
app.router.add_get("/{file:app[.]js|style[.]css|sw[.]js|manifest[.]webmanifest|stadium[.]webp|icon[.]svg}",static)
if __name__=="__main__":
    web.run_app(app,port=int(os.getenv("PORT","8000")))
