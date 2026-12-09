const test=require('node:test');
const assert=require('node:assert/strict');
const express=require('express');
const {registerQuiz,seasonKey,league}=require('../quiz-service');
const bank=require('../quiz-theme-bank');
async function fixture(t){
 const db={users:[{id:1,name:'Player 1'},{id:2,name:'Player 2'}]};
 let clock=Date.parse('2026-10-08T15:00:00Z'),saves=0;
 const app=express();app.use(express.json());
 registerQuiz(app,{getDb:()=>db,saveData:()=>saves++,now:()=>clock,requireAuth(req,res,next){const id=Number(req.headers['x-user']);req.user=db.users.find(u=>u.id===id);if(!req.user)return res.sendStatus(401);next();},requireActiveUser(req,res,next){next();}});
 const server=app.listen(0);await new Promise(resolve=>server.once('listening',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
 async function request(path,body,user=1){const response=await fetch(`http://127.0.0.1:${server.address().port}/api/games/quiz${path}`,{method:body?'POST':'GET',headers:{'Content-Type':'application/json','x-user':String(user)},...(body?{body:JSON.stringify(body)}:{})});return {status:response.status,data:await response.json().catch(()=>null)};}
 return {db,request,advance:ms=>clock+=ms,saves:()=>saves};
}
test('bank contains 30 unambiguous four-option questions per difficulty',()=>{
 for(const difficulty of ['easy','medium','hard'])assert.equal(bank.filter(q=>q.difficulty===difficulty).length,30);
 assert.equal(new Set(bank.map(q=>q.id)).size,bank.length);
 for(const q of bank){assert.equal(q.options.length,4);assert.equal(new Set(q.options).size,4);assert(q.options[q.correct]);}
});
test('season follows Brasilia month boundary and league tiers have fixed bounds',()=>{
 assert.equal(seasonKey(Date.parse('2026-11-01T02:59:59Z')),'2026-10');
 assert.equal(seasonKey(Date.parse('2026-11-01T03:00:00Z')),'2026-11');
 assert.equal(league(0).name,'Bronze');assert.equal(league(1).name,'Prata');assert.equal(league(99).name,'Diamante');
});
test('authentication, difficulty validation, shuffled unique questions and private answers',async t=>{
 const f=await fixture(t);assert.equal((await f.request('',null,999)).status,401);
 assert.equal((await f.request('/start',{difficulty:'cheat'})).status,400);
 const {data:m}=await f.request('/start',{difficulty:'easy'});
 assert.equal(m.total,10);assert.equal(m.question.correct,undefined);assert.equal(m.questions,undefined);
 assert.equal(new Set(f.db.quizSessions[1].questions.map(q=>q.id)).size,10);
 assert.equal((await f.request('/start',{difficulty:'hard'})).data.id,m.id);
 assert.equal((await f.request('',null,1)).data.active.id,m.id);
 assert.equal((await f.request('/answer',{matchId:m.id,questionId:m.question.id,answer:0},2)).status,404);
});
test('perfect game awards server points and bonus once, persists score and ranks',async t=>{
 const f=await fixture(t);let m=(await f.request('/start',{difficulty:'hard'})).data;let lastBody;
 for(let i=0;i<10;i++){
  const q=f.db.quizSessions[1].questions[i];
  lastBody={matchId:m.id,questionId:q.id,answer:q.correct,score:999999};
  const r=await f.request('/answer',lastBody);assert.equal(r.status,200);m=r.data.match;
 }
 assert.equal(m.score,450);assert.equal(m.bonus,150);assert.equal(m.correct,10);assert.equal(m.finished,true);
 await f.request('/answer',lastBody);assert.equal(f.db.users[0].quiz.total,450);assert.equal(f.db.users[0].quiz.matches,1);
 const overview=(await f.request('')).data;assert.equal(overview.general.position,1);assert.equal(overview.me.monthly,450);assert.equal(overview.active,null);
 assert(f.saves()>=11);
});
test('wrong, skipped and expired answers give no points; invalid and stale answers rejected',async t=>{
 const f=await fixture(t);let m=(await f.request('/start',{difficulty:'medium'})).data;
 const send=answer=>f.request('/answer',{matchId:m.id,questionId:m.question.id,answer});
 assert.equal((await send(4)).status,400);assert.equal(f.db.quizSessions[1].index,0);
 const first=m.question.id;
 m=(await send((f.db.quizSessions[1].questions[0].correct+1)%4)).data.match;assert.equal(m.score,0);
 m=(await send(null)).data.match;assert.equal(m.score,0);
 f.advance(31000);let result=await send(f.db.quizSessions[1].questions[2].correct);assert.equal(result.data.feedback.timedOut,true);m=result.data.match;assert.equal(m.score,0);
 assert.equal((await f.request('/answer',{matchId:m.id,questionId:first,answer:0})).status,409);
 f.advance(21*60000);assert.equal((await send(0)).status,409);assert.equal((await f.request('')).data.active,null);
 assert.notEqual((await f.request('/start',{difficulty:'easy'})).data.id,m.id);
});
test('monthly ranking rolls over while lifetime score and old season stay intact',async t=>{
 const f=await fixture(t);f.db.users[0].quiz={total:1100,matches:5,correct:50,seasons:{'2026-10':{points:1100,matches:5}}};
 assert.equal((await f.request('')).data.me.league.name,'Bronze');
 f.advance(31*24*3600000);const d=(await f.request('')).data;
 assert.equal(d.me.total,1100);assert.equal(d.me.bestSeason,1100);assert.equal(d.communityMatches,5);assert.equal(d.me.monthly,0);assert.equal(d.me.league.name,'Prata');assert.equal(d.monthly.players.length,1);assert.equal(d.monthly.players[0].points,0);assert.equal(f.db.users[0].quiz.seasons['2026-10'].points,1100);
});
test('group API returns photos, profile slugs and independent 50-player tables',async t=>{
 const f=await fixture(t);
 f.db.users=Array.from({length:52},(_,i)=>({id:i+1,name:'User '+(i+1),slug:'user-'+(i+1),avatar:'/assets/photo-'+(i+1)+'.png',quiz:{total:520-i,matches:1,correct:10,seasons:{'2026-10':{points:520-i,matches:1}}}}));
 const first=(await f.request('',null,1)).data,second=(await f.request('',null,51)).data;
 assert.equal(first.monthly.players.length,50);assert.equal(second.monthly.players.length,2);
 assert.equal(first.groups.length,2);assert.notEqual(first.monthly.group.id,second.monthly.group.id);
 assert.equal(first.monthly.players[0].avatar,'/assets/photo-1.png');assert.equal(first.monthly.players[0].slug,'user-1');
 const other=await f.request('/ranking?groupId='+encodeURIComponent(second.monthly.group.id),null,1);
 assert.equal(other.status,200);assert.equal(other.data.players[0].id,51);assert.equal(other.data.position,null);
 assert.equal((await f.request('/ranking?groupId=invalid',null,1)).status,404);
 f.advance(31*86400000);
 const promoted=(await f.request('',null,1)).data;
 assert.equal(promoted.me.league.name,'Prata');assert.equal(promoted.me.total,520);assert.equal(promoted.me.monthly,0);
 assert.equal(f.db.quizLeagues.seasons['2026-10'].results.filter(r=>r.outcome==='promoted').length,12);
});

test('daily difficulties complete the mission once and unlock again tomorrow',async t=>{
 const f=await fixture(t);const initial=(await f.request('')).data.daily;let prior=[];let lastBody,last;
 for(let game=0;game<3;game++){
  await f.request('/start',{difficulty:['easy','medium','hard'][game]});const session=f.db.quizSessions[1];const ids=session.questions.map(q=>q.id);assert(!ids.some(id=>prior.includes(id)));prior=ids;
  for(let i=0;i<10;i++){const q=session.questions[session.index];lastBody={matchId:session.id,questionId:q.id,answer:q.correct};last=(await f.request('/answer',lastBody)).data;}
 }
 const user=f.db.users[0];assert.equal(user.lobbyPoints,1100);const day=(await f.request('')).data.daily;assert(day.rewarded);assert.equal(day.progress,initial.target);const balance=user.lobbyPoints;await f.request('/answer',lastBody);assert.equal(user.lobbyPoints,balance);
 f.advance(86400000);assert.equal((await f.request('')).data.daily.progress,0);
});

test('daily theme is global, attempts are reserved once, persist and reset on the Brasilia day',async t=>{
 const f=await fixture(t);const first=(await f.request('')).data;const second=(await f.request('',null,2)).data;assert.equal(first.quizDay.theme,second.quizDay.theme);
 let m=(await f.request('/start',{difficulty:'easy'})).data;assert.equal(m.theme,first.quizDay.theme);assert(f.db.quizSessions[1].questions.every(q=>q.theme===m.theme));
 for(let i=0;i<10;i++){const q=f.db.quizSessions[1].questions[i];m=(await f.request('/answer',{matchId:m.id,questionId:q.id,answer:null})).data.match;}
 assert.equal((await f.request('/start',{difficulty:'easy'})).status,409);let overview=(await f.request('')).data;assert.equal(overview.quizDay.difficulties.easy.status,'completed');assert(overview.quizDay.difficulties.medium.available);assert(overview.quizDay.difficulties.hard.available);
 f.db.users[0]=JSON.parse(JSON.stringify(f.db.users[0]));assert.equal((await f.request('/start',{difficulty:'easy'})).status,409);
 await f.request('/start',{difficulty:'medium'});f.advance(21*60000);assert.equal((await f.request('/start',{difficulty:'medium'})).status,409);assert.equal((await f.request('/start',{difficulty:'hard'})).status,201);
 const old=f.db.quizSessions[1];f.advance(86400000);overview=(await f.request('')).data;assert.notEqual(overview.quizDay.theme,first.quizDay.theme);assert.equal(overview.active,null);assert(Object.values(overview.quizDay.difficulties).every(d=>d.available));assert.equal((await f.request('/answer',{matchId:old.id,questionId:old.questions[0].id,answer:0})).status,409);assert.equal((await f.request('/start',{difficulty:'easy'})).status,201);
});
test('a match cannot cross midnight even when its 20 minute window remains',async t=>{
 const f=await fixture(t);f.advance(Date.parse('2026-10-09T02:59:50Z')-Date.parse('2026-10-08T15:00:00Z'));const old=(await f.request('/start',{difficulty:'easy'})).data;assert.equal(f.db.quizSessions[1].expiresAt,Date.parse('2026-10-09T03:00:00Z'));f.advance(11000);assert.equal((await f.request('/answer',{matchId:old.id,questionId:old.question.id,answer:0})).status,409);assert.equal((await f.request('/start',{difficulty:'easy'})).status,201);
});
