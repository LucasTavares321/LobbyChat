const test=require('node:test'),assert=require('node:assert/strict');
const {ensureLeagues,findGroup,groupRanking,league}=require('../quiz-leagues');
const when=Date.parse('2026-10-09T12:00:00Z');
function user(id,points=100,tier=0){return {id,name:'Player '+id,slug:'player-'+id,avatar:'/assets/avatar-'+id+'.png',quiz:{total:points,matches:1,correct:10,leagueTier:tier,bestLeagueTier:tier,seasons:{'2026-10':{points,matches:1}}}};}
function dbWith(count,tier=0){return {users:Array.from({length:count},(_,i)=>user(i+1,500-i,tier))};}
test('groups fill 50 slots before creating another, and do not duplicate on reload',()=>{
 const db=dbWith(49);let s=ensureLeagues(db,'2026-10',when).season;assert.equal(s.groups.length,1);assert.equal(s.groups[0].members.length,49);
 db.users.push(user(50));s=ensureLeagues(db,'2026-10',when).season;assert.equal(s.groups.length,1);assert.equal(s.groups[0].members.length,50);
 db.users.push(user(51));s=ensureLeagues(db,'2026-10',when).season;assert.equal(s.groups.length,2);assert.equal(s.groups[1].members.length,1);
 assert.equal(ensureLeagues(db,'2026-10',when).changed,false);
 assert.equal(new Set(s.groups.flatMap(g=>g.members)).size,51);
});
test('each user sees only their own group, with avatars and stable ties',()=>{
 const db=dbWith(101);const s=ensureLeagues(db,'2026-10',when).season;
 const a=groupRanking(db,s,findGroup(s,1),1),b=groupRanking(db,s,findGroup(s,51),51);
 assert.equal(a.players.length,50);assert.equal(b.players.length,50);assert.equal(a.players[0].id,1);assert.equal(b.players[0].id,51);assert.notEqual(a.group.id,b.group.id);
 assert.equal(a.players[0].avatar,'/assets/avatar-1.png');assert.equal(a.players[0].slug,'player-1');
 assert.equal(a.players[9].zone,'promotion');assert.equal(a.players[10].zone,'safe');assert.equal(a.players[39].zone,'safe');assert.equal(a.players[40].zone,'relegation');
 db.users[1].quiz.seasons['2026-10'].points=500;assert.equal(groupRanking(db,s,findGroup(s,1),1).players[0].id,1);
});
test('top 10 promote, positions 11-40 stay and positions 41-50 demote exactly once',()=>{
 const db=dbWith(50,1);ensureLeagues(db,'2026-10',when);
 const next=ensureLeagues(db,'2026-11',when+31*86400000).season;
 for(const u of db.users){const expected=u.id<=10?2:u.id<=40?1:0;assert.equal(u.quiz.leagueTier,expected);assert.equal(findGroup(next,u.id).tier,expected);assert.equal(u.quiz.total,501-u.id);}
 const old=db.quizLeagues.seasons['2026-10'];assert.equal(old.results.length,50);assert(old.closedAt);
 assert.equal(old.results.filter(r=>r.outcome==='promoted').length,10);assert.equal(old.results.filter(r=>r.outcome==='stayed').length,30);assert.equal(old.results.filter(r=>r.outcome==='relegated').length,10);
 const snapshot=JSON.stringify(db);ensureLeagues(db,'2026-11',when+31*86400000);assert.equal(JSON.stringify(db),snapshot);
});
test('Bronze and Diamond boundaries; unfinished groups use fixed occupied positions',()=>{
 const db={users:[...Array.from({length:50},(_,i)=>user(i+1,100,0)),...Array.from({length:50},(_,i)=>user(i+51,100,4))]};
 ensureLeagues(db,'2026-10',when);ensureLeagues(db,'2026-11',when+31*86400000);
 assert.equal(db.users[49].quiz.leagueTier,0);assert.equal(db.users[50].quiz.leagueTier,4);assert.equal(db.users[99].quiz.leagueTier,3);
 const partial=dbWith(15,1);ensureLeagues(partial,'2026-10',when);ensureLeagues(partial,'2026-11',when+31*86400000);
 assert.equal(partial.users[0].quiz.leagueTier,2);assert.equal(partial.users[14].quiz.leagueTier,1);
 const inactive={users:[user(1,0,1)]};ensureLeagues(inactive,'2026-10',when);ensureLeagues(inactive,'2026-11',when+31*86400000);assert.equal(inactive.users[0].quiz.leagueTier,1);
});
test('independent tiers, persistent reload and skipped months preserve history without free promotion',()=>{
 const db={users:[user(1,100,1),user(2,100,2)]};let s=ensureLeagues(db,'2026-10',when).season;assert.equal(s.groups.length,2);
 const restored=JSON.parse(JSON.stringify(db));assert.equal(ensureLeagues(restored,'2026-10',when).changed,false);
 ensureLeagues(restored,'2026-12',when+62*86400000);assert.equal(restored.users[0].quiz.leagueTier,2);assert.equal(restored.users[1].quiz.leagueTier,3);assert.equal(restored.users[0].quiz.bestLeagueTier,2);
 assert(restored.quizLeagues.seasons['2026-10'].closedAt);assert(restored.quizLeagues.seasons['2026-11'].closedAt);
 assert.equal(league(restored.users[0].quiz.leagueTier).name,'Ouro');
});
