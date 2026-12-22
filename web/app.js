'use strict'
const $ = id => document.getElementById(id)
const all = selector => [...document.querySelectorAll(selector)]
const text = (id, value) => { $(id).textContent = value }
const icon = id => '<svg class="icon" aria-hidden="true"><use href="#'+id+'"/></svg>'
all('[data-icon]').forEach(i => i.outerHTML = icon(i.dataset.icon))

const api = '/api/matches/demo/'
const hosted = document.body.hasAttribute('data-hosted')
const squads = [
  'R Sharma,S Gill,V Kohli,S Yadav,R Pant,H Pandya,R Jadeja,A Patel,K Yadav,J Bumrah,M Siraj'.split(','),
  'T Head,M Marsh,S Smith,G Maxwell,J Inglis,M Stoinis,T David,P Cummins,M Starc,A Zampa,J Hazlewood'.split(',')
]
const read = (key, fallback=null) => {
  try { return JSON.parse(localStorage.getItem('kb:'+key)) ?? fallback }
  catch { return fallback }
}
const save = (key, value) => {
  try { localStorage.setItem('kb:'+key,JSON.stringify(value)) } catch {}
}
let user = read('login')
let balls = read('balls',[])
let latest = balls.at(-1)
let view = 'commentary', count = 12, currentPick = '', speaking = false
let messages = new Map(), leaders = [], picks = {}, timer, dayMode = !read('dark',false)
let socket, retries = 0, connected = false, seenAt = 0, busy = false
const channel = new Intl.NumberFormat('en-IN')
function toast(message){
  clearTimeout(timer)
  text('toast',message)
  $('toast').hidden = false
  timer = setTimeout(()=> $('toast').hidden=true,3200)
}
async function request(path, body){
  const options = { method: body ? 'POST' : 'GET', headers:{}, cache:'no-store', signal: AbortSignal.timeout(9000) }
  if(body){
    options.headers['Content-Type']='application/json'
    options.body=JSON.stringify(body)
  }
  if(user?.token) options.headers.Authorization='Bearer '+user.token
  const res = await fetch(path.startsWith('/')?path:api+path,options)
  let data
  try { data = await res.json() } catch { throw Error('Match service unavailable. Try again shortly.') }
  if(!res.ok){
    if(res.status===401 && user?.token) logout()
    throw Error(data.error || 'Please try again.')
  }
  return data
}
function theme(){
  document.documentElement.classList.toggle('dark',!dayMode)
  $('theme').innerHTML=icon(dayMode?'moon':'sun')
  $('theme').setAttribute('aria-label',dayMode?'Use dark mode':'Use light mode')
}
theme()
$('theme').onclick=()=>{dayMode=!dayMode;save('dark',!dayMode);theme()}
function navigate(target){
  if(target==='rank'){
    $('standings').showModal()
    request('leaderboard').then(rank).catch(()=>text('rank','Standings unavailable.'))
    return
  }
  all('nav button').forEach(b=>b.classList.toggle('on',b.dataset.go===target))
  if(target==='top') window.scrollTo({top:0})
  else{
    $(target).scrollIntoView({block:'center'})
    $(target).focus({preventScroll:true})
  }
}
all('[data-go]').forEach(b=>b.onclick=()=>navigate(b.dataset.go))
document.querySelector('.brand').onclick=()=>navigate('top')
all('[data-tab]').forEach(b=>b.onclick=()=>{
  view=b.dataset.tab
  for(const tab of all('[data-tab]')){
    const show=tab.dataset.tab===view
    tab.setAttribute('aria-pressed',show)
    $(tab.dataset.tab).hidden=!show
  }
  drawView()
})
all('.close').forEach(b=>b.onclick=()=>b.closest('dialog').close())
$('filter').onchange=()=>{count=12;feed()}
$('more').onclick=()=>{count+=18;feed()}

// Cricket totals use legal deliveries. A wide contributes one extra to the team.
const overs = n => Math.floor(n/6)+'.'+n%6
const chip = value => '<span class="chip r'+value+'">'+value+'</span>'
function totals(){
  const bat={}, bowl={}, progress=[]
  let extras=0, dots=0, fours=0, sixes=0
  for(const s of balls){
    const a=bat[s.batter]??={balls:0,runs:0,fours:0,sixes:0,out:false}
    const b=bowl[s.bowler]??={balls:0,runs:0,wickets:0}
    if(s.result==='Wd'){extras++; b.runs++}
    else {
      a.balls++; b.balls++
      if(s.result==='W'){a.out=true;b.wickets++}
      else {
        a.runs+=s.result; b.runs+=s.result
        if(!s.result)dots++
        if(s.result===4){a.fours++; fours++}
        if(s.result===6){a.sixes++; sixes++}
      }
    }
    progress[s.over-1]=s.overRuns
  }
  return {bat,bowl,progress,dots,extras,fours,sixes}
}
function situation(s){
  if(s.ended){
    if(!s.target)return 'Innings complete · Australia need '+(s.runs+1)+' to win'
    if(s.runs>=s.target) return 'Australia win by '+(10-s.wickets)+' wickets'
    return s.target-1===s.runs?'Match tied':'India win by '+(s.target-1-s.runs)+' runs'
  }
  const crr='<span>CRR <b>'+s.rate.toFixed(2)+'</b></span>'
  if(!s.target)return crr+'<span>Projected <b>'+(s.legal?Math.round(120*s.runs/s.legal):'–')+'</b></span>'
  const need=s.target-s.runs, remaining=120-s.legal
  return crr+'<span>RRR <b>'+(6*need/remaining).toFixed(2)+'</b></span><span>Need '+need+' from '+remaining+'</span>'
}
function render(fresh=false){
  if(!latest)return
  const s=latest, india=s.innings%2===1
  const flags=['<span class="flag india"></span>India','<span class="flag australia"></span>Australia']
  text('innings',india?'1st innings':'2nd innings')
  $('teams').innerHTML=(india?flags:flags.reverse()).join(' <small>vs</small> ')
  text('score',s.runs+'/'+s.wickets)
  text('overs','('+s.overs+' ov)')
  $('situation').innerHTML=situation(s)
  const empty=6-s.recent.filter(x=>x!=='Wd').length
  $('recent').innerHTML=s.recent.map(chip).join('')+'<span class="chip blank" aria-hidden="true"></span>'.repeat(empty)
  if(fresh)$('recent').children[s.recent.length-1]?.classList.add('enter')
  text('overRuns',s.overRuns+(s.overRuns===1?' run':' runs'))
  const {bat,bowl}=totals()
  const players=s.pair.map((idx,i)=>{
    const name=squads[india?0:1][idx], a=bat[name]
    return '<div class="person">'+icon('bat')+'<span>'+(name||'All out')+(!i&&!s.ended?'<em title="On strike">*</em>':'')+'</span><b>'+(name?(a?.runs||0)+' <small>('+(a?.balls||0)+')</small>':'–')+'</b></div>'
  })
  const b=bowl[s.bowler]
  $('strip').innerHTML=players.join('')+'<div class="person">'+icon('ball')+'<span>'+s.bowler+'</span><b>'+b.wickets+'–'+b.runs+' <small>('+overs(b.balls)+')</small></b></div>'
  prediction()
  drawView(fresh)
  save('balls',balls)
}
function drawView(fresh=false){
  if(!latest)return
  if(view==='commentary')feed(fresh)
  if(view==='scorecard')scorecard()
  if(view==='analytics')analytics()
}
function description(s){
  if(s.commentary && !s.commentary.startsWith(s.bowler+' to '+s.batter+' — '))return s.commentary
  const total=s.stats[s.batter]
  const lines={
    0:['Dot ball. No addition to the score.','No run. '+s.bowler+' keeps it tight.','Nothing off that delivery.'],
    1:['A single takes '+s.batter+' to '+total+'.','One run for '+s.batter+'.','A single added to the total.'],
    2:['Two runs. '+s.batter+' moves to '+total+'.','A couple more for '+s.team+'.'],
    3:['Three runs. Good running between the wickets.'],
    4:['FOUR! '+s.batter+' finds the boundary.','Four runs! '+s.batter+' moves to '+total+'.'],
    6:['SIX! '+s.batter+' clears the rope.','Over the boundary for six! '+s.batter+' is on '+total+'.'],
    W:['OUT! '+s.batter+' departs for '+total+'.'],Wd:['Wide. One extra and another delivery to bowl.']
  }[s.result]
  return lines[s.seq%lines.length]
}
function feed(fresh=false){
  const filter=$('filter').value
  const list=balls.filter(b=>filter==='all'||(filter==='wickets'&&b.result==='W')||
    (filter==='dots'&&b.result===0)||(filter==='boundaries'&&[4,6].includes(b.result))).reverse()
  const feed=$('feed')
  const before=feed.scrollHeight, offset=feed.scrollTop
  feed.replaceChildren(...list.slice(0,count).map(s=>{
    const div=document.createElement('div')
    div.className='row'+(fresh&&s===latest?' fresh':'')
    div.innerHTML='<time>'+(s.over-1)+'.'+s.ball+'</time>'+chip(s.result)+
      '<div class="details"><strong>'+s.bowler+' to '+s.batter+'</strong><p></p></div><span class="ending">'+s.runs+'/'+s.wickets+'</span>'
    div.querySelector('p').textContent=description(s)
    return div
  }))
  if(offset>10)feed.scrollTop=offset+feed.scrollHeight-before
  if(!list.length)feed.innerHTML='<p class="empty">No matching deliveries in this innings yet.</p>'
  $('more').hidden=list.length<=count
}
function table(headers,rows){
  return '<table><thead><tr>'+headers.map(x=>'<th>'+x+'</th>').join('')+'</tr></thead><tbody>'+
    rows.map(row=>'<tr>'+row.map(x=>'<td>'+x+'</td>').join('')+'</tr>').join('')+'</tbody></table>'
}
function title(){
  return '<div class="summaryLine"><h2>'+latest.team+' · '+latest.runs+'/'+latest.wickets+'</h2><span>'+latest.overs+' overs</span></div>'
}
function scorecard(){
  const {bat,bowl,extras}=totals()
  const batRows=Object.entries(bat).map(([name,a])=>[name+(a.out?'':' *'),'<b>'+a.runs+'</b>',a.balls,a.fours,a.sixes,a.balls?(100*a.runs/a.balls).toFixed(1):'–'])
  const bowlRows=Object.entries(bowl).map(([name,b])=>[name,overs(b.balls),b.runs,'<b>'+b.wickets+'</b>',b.balls?(6*b.runs/b.balls).toFixed(2):'–'])
  $('scorecard').innerHTML=title()+table(['Batting','R','B','4s','6s','SR'],batRows)+
    '<p>Extras · '+extras+' wides &nbsp; &nbsp; * Not out</p>'+table(['Bowling','O','R','W','Econ'],bowlRows)
}
function analytics(){
  const {progress,dots,fours,sixes}=totals()
  const max=Math.max(10,...progress)
  const values=progress.map((r,i)=>'<div class="'+(i===progress.length-1?'active':'')+'" style="height:'+Math.max(1,85*r/max)+'%"><b>'+r+'</b><span>'+(i+1)+'</span></div>').join('')
  $('analytics').innerHTML=title()+'<h3>Runs per over</h3><div class="chart">'+values+'</div><p>Over number · Latest over in green</p>'+
    '<div class="metricGrid"><div>Fours<b>'+fours+'</b></div><div>Sixes<b>'+sixes+'</b></div><div>Dot balls<b>'+dots+'</b></div></div>'+
    '<p>'+ (fours*4+sixes*6)+' of '+latest.runs+' runs came from boundaries.</p>'
}
// Accounts and predictions
function account(){
  text('who',user?.user.name || 'Sign in')
  $('chat')[0].placeholder=user?'Message the fans…':'Sign in to chat'
  $('logout').hidden=hosted && !user?.token
  picks={}
  if(user)request('picks').then(rows=>{
    for(const p of rows)picks[p.innings+'-'+p.over]=p.bucket
    prediction()
  }).catch(()=>{})
  prediction()
}
function logout(){user=null;save('login',null);account();$('profile').close()}
$('logout').onclick=logout
function signIn(){
  $('login').showModal()
}
$('account').onclick=()=>{
  if(!user)return signIn()
  text('myName',user.user.name)
  text('myPoints', (leaders.find(r=>r.id===user.user.id)?.points||0)+' points · '+(picks[currentPick]?'Next pick: '+picks[currentPick]+' runs':'No prediction for the next over.'))
  $('profile').showModal()
}
let signup=false
$('switch').onclick=()=>{
  signup=!signup
  $('nameLabel').hidden=!signup
  $('auth').elements.display.required=signup
  $('auth').elements.password.autocomplete=signup?'new-password':'current-password'
  text('heading',signup?'Create account':'Sign in')
  text('switch',signup?'Sign in instead':'Create account')
  text('issue','')
}
$('auth').onsubmit=async e=>{
  e.preventDefault()
  const f=e.target, fields=f.elements
  try{
    user=await request('/api/auth/'+(signup?'signup':'login'),{name:fields.display.value,email:fields.email.value,password:fields.password.value})
    save('login',user)
    f.reset();$('login').close();account()
    toast('Signed in as '+user.user.name)
  }catch(err){text('issue',err.message)}
}
function nextOver(){
  const next=latest.ended||latest.over===20
  return {innings:latest.innings+Number(next),over:next?1:latest.over+1}
}
function prediction(){
  if(!latest)return
  const {innings,over}=nextOver()
  const key=innings+'-'+over
  if(key!==currentPick)text('pick','')
  currentPick=key
  const pick=picks[key]
  text('badge',pick?'Locked':'Over '+over)
  $('prompt').innerHTML=pick?'You picked <b>'+pick+' runs</b> for over '+over+'.':
    'How many runs will '+(innings%2?'India':'Australia')+' score in <b>over '+over+'</b>?'
  for(const btn of $('choices').children){
    btn.disabled=!!pick || !connected
    btn.classList.toggle('chosen',pick===btn.dataset.bucket)
  }
}
for(const btn of $('choices').children)btn.onclick=async()=>{
  if(!user)return signIn()
  if(!latest)return
  const key=currentPick, bucket=btn.dataset.bucket
  try{
    await request('predictions',{...nextOver(),bucket})
    picks[key]=bucket;prediction()
    toast('Prediction locked · '+bucket+' runs')
  }catch(err){text('pick',err.message)}
}
function rank(rows){
  leaders=rows
  $('rank').replaceChildren()
  if(!rows.length)text('rank','Make a prediction. Points appear when that over ends.')
  rows.forEach((r,i)=>{
    const d=document.createElement('div'), score=document.createElement('b')
    d.className='nameRow'
    score.textContent=channel.format(r.points)+' pts'
    d.append((i+1)+'. '+r.name,score)
    $('rank').append(d)
  })
}
function chat(list){
  let changed=false
  for(const m of list)if(!messages.has(m.id)){messages.set(m.id,m);changed=true}
  if(!changed)return
  messages=new Map([...messages].sort(([a],[b])=>a-b).slice(-50))
  const log=$('messages'), follow=log.scrollHeight-log.scrollTop-log.clientHeight<40
  log.replaceChildren(...Array.from(messages.values(),m=>{
    const p=document.createElement('p'),b=document.createElement('b')
    b.textContent=m.name+' '
    p.append(b,m.text)
    return p
  }))
  if(follow)log.scrollTop=log.scrollHeight
}
$('chat').onsubmit=async e=>{
  e.preventDefault()
  if(!user)return signIn()
  const input=e.target[0]
  try{
    const message=await request('chat',{text:input.value})
    chat([message]);input.value='';text('error','')
  } catch(err){text('error',err.message)}
}
let questionNumber=0
async function ask(question){
  const n=++questionNumber
  $('answer').hidden=false
  text('answer','Checking the scorecard…')
  try{
    const data=await request('ask',{question})
    if(n===questionNumber)text('answer',data.answer)
  } catch(err){if(n===questionNumber)text('answer',err.message)}
}
$('ask').onsubmit=e=>{e.preventDefault();ask(e.target[0].value)}
all('.quick').forEach(b=>b.onclick=()=>ask(b.textContent))
const Speech=window.SpeechRecognition||window.webkitSpeechRecognition
if(Speech){
  $('voice').hidden=false
  $('voice').onclick=()=>{
    const mic=new Speech()
    mic.lang='en-IN'
    mic.onstart=()=>toast('Listening…')
    mic.onresult=e=>ask($('ask')[0].value=e.results[0][0].transcript)
    mic.onerror=()=>toast('Microphone unavailable. Type your question.')
    mic.start()
  }
}
if('speechSynthesis' in window){
  $('audio').hidden=false
  $('audio').onclick=()=>{
    speaking=!speaking
    $('audio').innerHTML=icon(speaking?'sound':'mute')
    $('audio').setAttribute('aria-pressed',speaking)
    speechSynthesis.cancel()
    if(speaking&&latest)say(latest)
    toast(speaking?'Commentary audio on':'Commentary audio off')
  }
}
function say(s){
  speechSynthesis.cancel()
  const line=new SpeechSynthesisUtterance(s.commentary)
  line.lang='en-IN';line.rate=1.15
  speechSynthesis.speak(line)
}
let registration
if(!hosted && 'serviceWorker' in navigator)navigator.serviceWorker.register('/sw.js').then(r=>registration=r).catch(()=>{})
$('alerts').setAttribute('aria-pressed',read('alerts',false))
$('alerts').onclick=async()=>{
  const enabled=!read('alerts',false)
  save('alerts',enabled)
  $('alerts').setAttribute('aria-pressed',enabled)
  if(enabled && registration && 'Notification' in window){
    try{await Notification.requestPermission()}catch{}
  }
  toast(enabled?'Wicket alerts on while this page is open':'Wicket alerts off')
}
function summary(s){
  if(!s)return
  $('summary').hidden=false
  $('summary').innerHTML='<h2>Last innings</h2><ul></ul>'
  for(const line of s.highlights){
    const li=document.createElement('li');li.textContent=line
    $('summary').lastChild.append(li)
  }
}
function status(active,label){
  connected=active
  text('status',label)
  $('status').classList.toggle('active',active)
  prediction()
}
function receive(s){
  if(s.type==='ball'){
    if(latest && s.seq<=latest.seq)return
    if(latest && s.seq!==latest.seq+1){sync();return}
    if(latest?.innings!==s.innings){balls=[];count=12}
    latest=s
    balls.push(s)
    seenAt=Date.now()
    retries=0
    if(!connected)status(true,'Live')
    if(Math.abs(Date.now()-s.ts*1000)<3200){
      if(speaking)say(s)
      if(s.result==='W' && read('alerts',false)){
        toast('Wicket! '+s.batter+' out for '+s.stats[s.batter])
        if(registration && window.Notification?.permission==='granted')
          registration.showNotification('Wicket! '+s.team+' '+s.runs+'/'+s.wickets,{body:s.commentary}).catch(()=>{})
      }
    }
    if(s.complete||s.ended)refreshPanels()
    scheduleRender()
  }
  if(s.type==='chat')chat([s])
  if(s.type==='leaderboard')rank(s.rows)
  if(s.type==='summary')summary(s)
  if(s.type==='commentary'){
    const b=balls.find(x=>x.seq===s.seq)
    if(b){b.commentary=s.text;if(view==='commentary')feed()}
  }
}
let repaint=false
function scheduleRender(){
  if(repaint)return
  repaint=true
  requestAnimationFrame(()=>{repaint=false;render(true)})
}
function refreshPanels(){
  request('chat').then(chat).catch(()=>{})
  request('leaderboard').then(rank).catch(()=>{})
  request('summary').then(summary).catch(()=>{})
}
// A stalled or unsupported socket falls back to the same ordered HTTP cursor.
async function sync(){
  if(busy)return
  busy=true
  try{
    if(!latest){
      const [s]=await request('/api/matches')
      const history=await request('balls?since='+Math.max(0,s.seq-200))
      balls=history.balls.filter(b=>b.innings===history.balls.at(-1)?.innings)
      latest=balls.at(-1)
      render()
    }else{
      const history=await request('balls?since='+latest.seq)
      for(const ball of history.balls)receive(ball)
    }
    if(!connected && latest){status(true,'Live');refreshPanels()}
    seenAt=Date.now()
  } catch{
    status(false,'Offline')
    if(!latest)text('situation','Waiting for a connection…')
  } finally{busy=false}
}
function connect(){
  if(!navigator.onLine)return
  const url=(location.protocol==='https:'?'wss':'ws')+'://'+location.host+'/ws?matchId=demo&since='+(latest?.seq||0)
  const ws=socket=new WebSocket(url)
  ws.onopen=()=>{refreshPanels();if(!latest)sync()}
  ws.onmessage=e=>receive(JSON.parse(e.data))
  ws.onclose=()=>{
    if(ws!==socket)return
    if(!navigator.onLine)status(false,'Offline')
    setTimeout(()=>{if(ws===socket)connect()},Math.min(30000,1200*2**Math.min(retries++,5)))
  }
}
async function start(){
  if(latest)render()
  if(hosted && !user)request('me').then(u=>{if(!user && u){user={user:u};account()}}).catch(()=>{})
  account()
  try{
    const [s]=await request('/api/matches')
    if(latest && (latest.seq>s.seq || (latest.seq===s.seq && latest.ts!==s.ts))){latest=null;balls=[]}
  } catch {status(false,'Offline')}
  await sync()
  connect()
  refreshPanels()
  setInterval(()=>{
    if(!navigator.onLine)return
    if(socket?.readyState!==1||Date.now()-seenAt>3900)sync()
  },850)
  setInterval(()=>{if(navigator.onLine && (hosted||socket?.readyState!==1))refreshPanels()},4000)
}
window.addEventListener('offline',()=>status(false,'Offline'))
window.addEventListener('online',()=>{sync();if(socket?.readyState!==1)connect()})
document.addEventListener('visibilitychange',()=>{if(!document.hidden)sync()})
start()
