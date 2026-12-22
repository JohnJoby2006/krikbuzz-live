import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import {readFileSync} from 'node:fs'
import worker from '../dist/index.mjs'
const sql=new DatabaseSync(':memory:')
sql.exec(readFileSync('drizzle/0000_match.sql','utf8'))
sql.exec(readFileSync('drizzle/0001_accounts.sql','utf8'))
const DB={
  prepare(query){
    let st=sql.prepare(query),args=[]
    return {
      bind(...v){args=v;return this},
      first(){return st.get(...args)||null},
      run(){return {meta:st.run(...args)}},
      all(){return {results:st.all(...args)}}
    }
  },
  batch(stmts){return stmts.map(s=>s.run())}
}
const start=Date.now()
let time=start
Date.now=()=>time
async function query(path,body,status=200){
  const req=new Request('https://example.test/api/matches'+(path?'/demo/'+path:''),{
    headers:{'oai-authenticated-user-id':'a'},
    method:body?'POST':'GET',body:JSON.stringify(body)
  })
  const res=await worker.fetch(req,{DB})
  assert.equal(res.status,status)
  return res.json()
}
const [s]=await query('')
assert.equal(s.seq,65)
assert.equal((await query(''))[0].runs,s.runs)
const pick={innings:s.innings,over:s.over+1,bucket:'6-10'}
await query('predictions',pick)
await query('predictions',pick,409)
assert.equal((await query('picks'))[0].bucket,pick.bucket)
await query('chat',{text:'idiot'},422)
for(let n=0;n<6;n++)await query('chat',{text:'Nice!'},n<5?200:429)
assert.equal((await query('chat')).length,5)
assert.match((await query('ask',{question:'Top scorer?'})).answer,/leads/)
time+=2400*25
assert.equal((await query('balls?since=65')).balls.length,25)
assert.equal((await query('leaderboard')).length,1)
time+=2400*2300
const all=(await query('balls?since=0')).balls
assert.equal(all.length,2390)
for(const [i,r] of all.entries()){
  assert.equal(r.seq,i+1)
  const prev=i && !all[i-1].ended?all[i-1]:{legal:0,runs:0}
  assert.equal(r.legal,prev.legal+Number(r.result!=='Wd'))
  assert.equal(r.runs,prev.runs+(r.result==='Wd'?1:Number(r.result)||0))
  assert.ok(r.batter && r.bowler)
}
assert.equal((await query('summary')).highlights.length,3)
console.log('PASS 2390 clock slots, shared state, replay, points, summaries, questions and chat')
async function send(path,body,status,token){
  const req=new Request('https://example.test/api/'+path,{
    headers:token?{Authorization:'Bearer '+token}:{},
    method:'POST',body:JSON.stringify(body)
  })
  const res=await worker.fetch(req,{DB})
  assert.equal(res.status,status)
  return res.json()
}
const fan={name:'Test',email:'reviewer@example.org',password:crypto.randomUUID(),role:'admin'}
assert.equal((await send('auth/signup',fan,200)).user.role,'fan')
await send('auth/signup',fan,409)
const login=await send('auth/login',fan,200)
await send('matches/demo/simulate',{},401)
await send('matches/demo/simulate',{},403,login.token)
await send('matches/demo/chat',{text:'Hello'},200,login.token)
await send('matches/demo/ask',{question:'Top scorer?'},200)
sql.exec("UPDATE fans SET role='admin'")
assert.equal((await send('matches/demo/simulate',{},200,login.token)).seq,2391)
console.log('PASS fan signup, login, token validation, admin gate, public ask and manual ball')
