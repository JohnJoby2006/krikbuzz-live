// Encoded outcomes preserve the same match timeline across isolates and reconnects.
const step=2400
let games, clock, advances=[]
const names=['R Sharma,S Gill,V Kohli,S Yadav,R Pant,H Pandya,R Jadeja,A Patel,K Yadav,J Bumrah,M Siraj'.split(','),
  'T Head,M Marsh,S Smith,G Maxwell,J Inglis,M Stoinis,T David,P Cummins,M Starc,A Zampa,J Hazlewood'.split(',')]
const buckets=['0-5','6-10','11+']
const reply=data=>Response.json(data,{headers:{'cache-control':'no-store'}})
const fail=(status,error)=>Response.json({error},{status})
function parseTape(tape){
  const rows=[], ends=new Map(), finish=new Map()
  const innings=tape.split('|')
  let target=null
  for(const [i,outcomes] of innings.entries()){
    let runs=0,wickets=0,legal=0,a=0,b=1,stats={},recent=[],overRuns=0
    const team=i%2?'Australia':'India'
    for(let j=0;j<outcomes.length;j++){
      const token=outcomes[j]
      const result=token==='X'?'Wd':token==='W'?'W':Number(token)
      const batter=names[i%2][a],over=Math.floor(legal/6)+1,ball=legal%6+1
      const bowler=names[1-i%2][10-(over-1)%5]
      const value=Number(token)||0
      const inc=token==='X'?1:value
      runs+=inc;overRuns+=inc;recent.push(result)
      stats[batter]=(stats[batter]||0)+value
      if(token!=='X')legal++
      if(token==='W'){wickets++;a=wickets+1}
      if(value%2)[a,b]=[b,a]
      const complete=token!=='X'&&ball===6
      if(complete)[a,b]=[b,a]
      const ended=j===outcomes.length-1
      const label=({W:'wicket',Wd:'wide',0:'dot ball',1:'one run',4:'FOUR',6:'SIX'})[result]||value+' runs'
      const row={type:'ball',innings:i+1,team,runs,wickets,legal,target,pair:[a,b],stats:{...stats},over,ball,
        overs:Math.floor(legal/6)+'.'+legal%6,batter,bowler,rate:legal?Number((runs*6/legal).toFixed(2)):0,
        recent:[...recent],result,overRuns,complete,ended,commentary:bowler+' to '+batter+' — '+label+'.'}
      rows.push(row)
      if(ended)finish.set(i,rows.length)
      if(complete||ended){
        ends.set(i+':'+over,rows.length)
        overRuns=0;recent=[]
      }
    }
    target=i%2?null:runs+1
  }
  return {rows,ends,finish,n:innings.length}
}
async function load(db){
  const rows=await db.prepare('SELECT at_ms FROM advances ORDER BY id').all()
  advances=rows.results.map((r,i)=>({time:r.at_ms,slot:0}))
  if(games){indexAdvances();return}
  let row=await db.prepare('SELECT * FROM timeline WHERE id=1').first()
  if(!row){
    await db.prepare('INSERT OR IGNORE INTO timeline VALUES(1,?,?)').bind(Date.now()-step*64,initialTape).run()
    row=await db.prepare('SELECT * FROM timeline WHERE id=1').first()
  }
  clock=row.start_ms
  games=parseTape(row.tape)
  indexAdvances()
}
function indexAdvances(){
  advances.forEach((r,i)=>{r.slot=2+i+Math.floor((r.time-clock)/step)})
}
function nowSeq(){return 1+advances.length+Math.floor((Date.now()-clock)/step)}
function at(seq){
  const i=seq-1, r=games.rows[i%games.rows.length]
  const count=advances.filter(x=>x.slot<=seq).length
  const manual=advances[count-1]
  const timestamp=manual?.slot===seq?manual.time:clock+(i-count)*step
  return {...r,seq,ts:timestamp/1000,innings:r.innings+games.n*Math.floor(i/games.rows.length)}
}
function overEnd(n,over){
  const i=n-1, offset=Math.floor(i/games.n)*games.rows.length
  const end=games.ends.get((i%games.n)+':'+over)
  return end?offset+end:null
}
function summary(s){
  const n=s.innings-(s.ended?0:1)
  if(!n)return null
  const row=games.rows[games.finish.get((n-1)%games.n)-1]
  const top=Object.keys(row.stats).sort((a,b)=>row.stats[b]-row.stats[a])[0]
  return {type:'summary',innings:n,highlights:[row.team+' finished on '+row.runs+'/'+row.wickets+' in '+row.overs+' overs.',top+' led with '+row.stats[top]+' runs.',row.overRuns+' runs came in the last over.']}
}
async function settle(db){
  const {results}=await db.prepare('SELECT uid, innings, over, bucket FROM picks WHERE points IS NULL LIMIT 100').all()
  const changes=[]
  for(const p of results){
    const end=overEnd(p.innings,p.over)
    if(!end || end>nowSeq())continue
    const total=at(end).overRuns, actual=total<=5?0:total<=10?1:2
    const score=[10,3,0][Math.abs(actual-buckets.indexOf(p.bucket))]
    changes.push(db.prepare('UPDATE picks SET points=? WHERE uid=? AND innings=? AND over=?').bind(score,p.uid,p.innings,p.over))
  }
  if(changes.length)await db.batch(changes)
}
async function board(db){
  await settle(db)
  return (await db.prepare('SELECT uid AS id, max(name) AS name, sum(points) AS points FROM picks WHERE points IS NOT NULL GROUP BY uid ORDER BY points DESC, uid LIMIT 100').all()).results
}
async function messages(db){
  return (await db.prepare('SELECT id,name,text FROM chat ORDER BY id DESC LIMIT 50').all()).results.reverse()
}
function subscribe(db,since){
  const [client,ws]=Object.values(new WebSocketPair())
  ws.accept()
  let cursor=since,lastMessage=0,closed=false,timer
  const stop=()=>{closed=true;clearTimeout(timer)}
  ws.addEventListener('close',stop)
  ws.addEventListener('error',stop)
  const send=obj=>{if(!closed)ws.send(JSON.stringify(obj))}
  async function emit(){
    if(closed)return
    try{
      await load(db)
      const seq=nowSeq()
      let update=false,block=0
      while(cursor<seq){
        const row=at(++cursor)
        send(row)
        if(++block%500===0)await new Promise(resolve=>setTimeout(resolve,1))
        if(row.complete||row.ended)update=true
      }
      timer=setTimeout(emit,Math.max(20,clock+(seq-advances.length)*step-Date.now()+5))
      messages(db).then(list=>{
        for(const msg of list)if(msg.id>lastMessage){
          send({...msg,type:'chat'});lastMessage=msg.id
        }
      }).catch(()=>{})
      if(update)board(db).then(rows=>send({type:'leaderboard',rows})).catch(()=>{})
    }catch{stop();ws.close(1011,'Reconnect')}
  }
  emit()
  return new Response(null,{status:101,webSocket:client})
}
function answer(s,q){
  const top=Object.keys(s.stats).sort((a,b)=>s.stats[b]-s.stats[a])[0]
  const unknown='I can answer current score, top scorer, run rate and target questions for this innings.'
  if(/predict|yesterday|tomorrow|career|will|forecast|previous|last match/i.test(q))return unknown
  if(/top scor|highest scor|most runs/i.test(q))return top+' leads with '+s.stats[top]+' runs.'
  if(/run rate|crr/i.test(q))return 'Current run rate is '+s.rate.toFixed(2)+'.'
  if(/target/i.test(q))return s.target?'Australia need '+s.target+' to win.':'India are batting first. No target yet.'
  if(/score|overs|wickets/i.test(q))return s.team+' are '+s.runs+'/'+s.wickets+' in '+s.overs+' overs.'
  return unknown
}
async function profile(req){
  const uid=req.headers.get('oai-authenticated-user-id')
  if(!uid)return null
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('match:'+uid))
  const id=Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')
  return {id,name:'Fan '+id.slice(0,4).toUpperCase(),role:'fan'}
}
// The competition API accepts game-specific bearer tokens. Sites identity
// remains available when a client does not supply a game token.
const bytes=new TextEncoder()
function hex(buffer){
  return Array.from(new Uint8Array(buffer),n=>n.toString(16).padStart(2,'0')).join('')
}
async function fingerprint(value){
  return hex(await crypto.subtle.digest('SHA-256',bytes.encode(value)))
}
async function verifier(password,salt){
  const secret=await crypto.subtle.importKey('raw',bytes.encode(password),'PBKDF2',false,['deriveBits'])
  const options={name:'PBKDF2',hash:'SHA-256',salt:bytes.encode(salt),iterations:100000}
  return hex(await crypto.subtle.deriveBits(options,secret,256))
}
function equalDigest(a,b){
  if(a.length!==b.length)return false
  let difference=0
  for(let n=0;n<a.length;n++)difference|=a.charCodeAt(n)^b.charCodeAt(n)
  return difference===0
}
async function authenticate(req,db,signup){
  if(req.method!=='POST')return fail(405,'POST required.')
  const data=await req.json().catch(()=>null)
  if(typeof data?.email!=='string'||typeof data.password!=='string')return fail(400,'Enter an email and password.')
  const email=data.email.toLowerCase().trim(),password=data.password
  if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)||email.length>254||password.length<8||password.length>256)
    return fail(400,'Enter a valid email and at least 8 password characters.')
  if(signup){
    const name=typeof data.name==='string'?data.name.trim():''
    if(!name||name.length>32)return fail(400,'Enter a name of 1–32 characters.')
    const salt=crypto.randomUUID()
    const result=await db.prepare('INSERT OR IGNORE INTO fans (id,name,email,salt,verifier) VALUES(?,?,?,?,?)')
      .bind(crypto.randomUUID(),name,email,salt,await verifier(password,salt)).run()
    if(!result.meta.changes)return fail(409,'Email already registered.')
  }
  const fan=await db.prepare('SELECT * FROM fans WHERE email=?').bind(email).first()
  if(!fan||(!signup&&!equalDigest(await verifier(password,fan.salt),fan.verifier)))return fail(401,'Invalid login.')
  const token=hex(crypto.getRandomValues(new Uint8Array(32)))
  await db.prepare('INSERT INTO logins VALUES(?,?,?)').bind(await fingerprint(token),fan.id,Date.now()+604800000).run()
  return reply({token,user:{id:fan.id,email,name:fan.name,role:fan.role}})
}
async function fanProfile(req,db){
  const auth=req.headers.get('Authorization')
  if(!auth)return profile(req)
  if(!auth.startsWith('Bearer '))return null
  return db.prepare('SELECT id,name,role FROM fans JOIN logins ON fan_id=id WHERE digest=? AND expires_ms>?')
    .bind(await fingerprint(auth.slice(7)),Date.now()).first()
}
function historyResponse(since,end){
  let cursor=since
  const stream=new ReadableStream({
    start(c){c.enqueue(bytes.encode('{"balls":['))},
    pull(c){
      if(cursor>=end){c.enqueue(bytes.encode(']}'));c.close();return}
      const chunk=[]
      const comma=cursor===since?'':','
      while(cursor<end&&chunk.length<64)chunk.push(JSON.stringify(at(++cursor)))
      c.enqueue(bytes.encode(comma+chunk.join(',')))
    }
  })
  return new Response(stream,{headers:{'Content-Type':'application/json','Cache-Control':'no-store'}})
}

async function match(req,env){
  const url=new URL(req.url),path=url.pathname, db=env.DB
  if(Number(req.headers.get('content-length'))>8192)return fail(413,'Request too large.')
  if(path==='/api/auth/signup'||path==='/api/auth/login')return authenticate(req,db,path.endsWith('/signup'))
  if(path==='/api/health')return reply({status:'ok'})
  if(!(path==='/ws'||path==='/api/matches'||path.startsWith('/api/matches/demo/')))return fail(404,'Unknown match')
  const since=Number(url.searchParams.get('since')||0)
  if(!Number.isSafeInteger(since)||since<0)return fail(400,'Invalid sequence')
  await load(db)
  const seq=nowSeq(),s=at(seq)
  if(path==='/ws'){
    if(url.searchParams.get('matchId')!=='demo')return fail(404,'Unknown match')
    if(req.headers.get('Upgrade')?.toLowerCase()!=='websocket')return fail(426,'WebSocket required')
    return subscribe(db,since)
  }
  if(path==='/api/matches')return reply([{id:'demo',name:'India vs Australia',...s}])
  const action=path.split('/').pop()
  if(req.method==='GET'){
    if(action==='balls'){
      return historyResponse(since,seq)
    }
    if(action==='leaderboard')return reply(await board(db))
    if(action==='summary')return reply(summary(s))
    if(action==='chat')return reply(await messages(db))
  }
  if(req.method==='POST'&&action==='ask'){
    const question=(await req.json().catch(()=>null))?.question
    if(typeof question!=='string'||!question.trim()||question.length>300)return fail(400,'Ask a short question.')
    return reply({answer:answer(s,question)})
  }
  const u=await fanProfile(req,db)
  if(!u && action==="me")return reply(null)
  if(!u)return fail(401,'Sign in to access this match.')
  if(action==='me')return reply(u)
  if(action==='picks')return reply((await db.prepare('SELECT innings,over,bucket,points FROM picks WHERE uid=? ORDER BY innings DESC,over DESC LIMIT 40').bind(u.id).all()).results)
  if(req.method!=='POST')return fail(405,'POST required')
  if(action==='simulate'){
    if(u.role!=='admin')return fail(403,'Admin only')
    await db.prepare('INSERT INTO advances(at_ms) VALUES(?)').bind(Date.now()).run()
    await load(db)
    return reply(at(nowSeq()))
  }
  const data=await req.json().catch(()=>null)
  if(!data)return fail(400,'Invalid data')
  if(action==='predictions'){
    const current=at(nowSeq())
    const next=current.ended||current.over===20
    const {innings,over,bucket}=data
    if(!buckets.includes(bucket))return fail(400,'Invalid bucket')
    if(innings!==current.innings+Number(next)||over!==(next?1:current.over+1))return fail(409,'Only the next over is open.')
    const saved=await db.prepare('INSERT OR IGNORE INTO picks VALUES(?,?,?,?,?,NULL)').bind(u.id,u.name,innings,over,bucket).run()
    return saved.meta.changes?reply({bucket}):fail(409,'Prediction already locked.')
  }
  if(action==='chat'){
    const msg=String(data.text||'').trim()
    if(!msg||msg.length>280)return fail(400,'Write 1–280 characters.')
    if(/fuck|shit|bitch|idiot|asshole|moron|kys|kill yourself|stupid|bastard|chutiya/i.test(msg))return fail(422,'Please keep chat respectful.')
    const t=Date.now()
    const saved=await db.prepare('INSERT INTO chat(author,name,text,ts) SELECT ?,?,?,? WHERE (SELECT count(*) FROM chat WHERE author=? AND ts>?)<5 RETURNING id,name,text').bind(u.id,u.name,msg,t,u.id,t-10000).first()
    return saved?reply({...saved,type:'chat'}):fail(429,'Five messages per ten seconds.')
  }
  return fail(404,'Unknown action')
}
export default {
  async fetch(req,env){
    const path=new URL(req.url).pathname
    if(Object.hasOwn(assets,path)){
      const [mime,value]=assets[path]
      const bytes=mime==='image/webp'?Uint8Array.from(atob(value),x=>x.charCodeAt(0)):value
      return new Response(bytes,{headers:{'content-type':mime,'cache-control':mime==='image/webp'?'private,max-age=86400':'no-cache'}})
    }
    try{return await match(req,env)}
    catch(err){console.error(err.message);return fail(503,'Match service temporarily unavailable.')}
  }
}

const initialTape="43061440011101X01236161206X100130613002040010626421000204110210X11W11W1012121001W12X32W24410641401X1101001111010010121011X1100|1101042110601X601616421041401064102610111014202360644140X012444101162411140116XW1006131010101014|120111211103W601W10211111612X12W621400140061111611X3122012210001W102600X2161401001610211414002040630410401006114W1160204166|224101010001X101066102221006000121014X102024110130600414101W41X0016642414021144W4004W261W000320110610034W140040161001123041|2142013326211411241211610020X0411241W234W31100021240111046421110000100142X241031104303011121000101216100100400614021020111|1101W0144133004000110114101221122014110440110013011424W42104204121111001111110012600010410160410101116003600114616200042|1W114316004234014X1601114661013130202060101101201200212412040112W11104W11464410000010262W420264001X411102W10621120WX4613040|1100066X1104W14020W36W14W202114060002112W40002160010110134X14460110014000000601410401W01140161331016062W0W4401212010010412|411411204411011111010011X0116441401100046420241401210031161061010004020012011114X40104004W411200104X40112614111011202104111|611300042164020211021420162X141001X12011416002140412W0611X4X3000242112114200104010040444101011004104106013X60242|010411011263X0W2116121010461014641102W101141X0161100104404144140464122244112100201411161011112401011011026X644202W001W10122|600010060100160012320200061030W1213114W1W10000111W41W121202W260100240X16240000114XX101610102012101110141601W16114W4X020012X46|200110100111000124420131024112210W160143221113132W3414016W11001223401414W414010100111X422030112011121W1403440601011104141|01416W12612423113611611421121001004010W10413041101420000241212011061001110200001X233040110021122111111400006XX1WX04W132466|1101016040100111161111X41110021X00201161104W00011440344001141100241610104W11002101200626204014200122121121412221611X0021141|611466200104010W44016124226301XX6011444634111301241340120023111060401200004031020101111241102642"
