const LEAGUES = ['Bronze','Prata','Ouro','Platina','Diamante'].map((name,index)=>({name,index}));
const GROUP_SIZE=50;
function tier(value){return Number.isInteger(value)?Math.max(0,Math.min(LEAGUES.length-1,value)):0;}
function league(index){const current=LEAGUES[tier(index)];return {...current,next:LEAGUES[current.index+1]||null,previous:LEAGUES[current.index-1]||null};}
function nextSeason(key){const [y,m]=key.split('-').map(Number);return `${m===12?y+1:y}-${String(m===12?1:m+1).padStart(2,'0')}`;}
function findGroup(season,userId){return season.groups.find(g=>g.members.includes(userId))||null;}
function enroll(season,user){
 const existing=findGroup(season,user.id);if(existing)return existing;
 const index=tier(user.quiz?.leagueTier);
 let group=season.groups.find(g=>g.tier===index&&g.members.length<GROUP_SIZE);
 if(!group){const number=season.groups.filter(g=>g.tier===index).length+1;group={id:`${season.key}-${index}-${number}`,number,tier:index,members:[]};season.groups.push(group);}
 group.members.push(user.id);return group;
}
function groupPlayers(db,season,group){
 if(!group)return [];
 const users=new Map(db.users.map(u=>[u.id,u]));
 return group.members.map(id=>users.get(id)).filter(Boolean).map(u=>({id:u.id,name:u.name,slug:u.slug,avatar:u.avatar||null,points:u.quiz?.seasons?.[season.key]?.points||0,matches:u.quiz?.seasons?.[season.key]?.matches||0})).sort((a,b)=>b.points-a.points||a.id-b.id).map((p,i)=>({...p,position:i+1,zone:i<10?'promotion':i>=40?'relegation':'safe'}));
}
function projectedOutcome(group,player){
 if(!group||!player)return 'unranked';
 if(player.position<=10&&player.points>0&&group.tier<LEAGUES.length-1)return 'promoted';
 if(player.position>=41&&group.tier>0)return 'relegated';
 return 'stayed';
}
// Rollover is lazy and persisted: first request of the month closes all elapsed
// seasons once, keeps immutable standings, and fills next month's groups in order.
function ensureLeagues(db,key,now){
 let changed=false;
 if(!db.quizLeagues){db.quizLeagues={currentSeason:key,seasons:{[key]:{key,groups:[],closedAt:null}}};changed=true;}
 const state=db.quizLeagues;
 while(state.currentSeason<key){
  const previous=state.seasons[state.currentSeason];
  const results=[];
  for(const group of previous.groups){
   for(const player of groupPlayers(db,previous,group)){
    const user=db.users.find(u=>u.id===player.id),outcome=projectedOutcome(group,player);
    const to=tier(group.tier+(outcome==='promoted'?1:outcome==='relegated'?-1:0));
    user.quiz.leagueTier=to;user.quiz.bestLeagueTier=Math.max(tier(user.quiz.bestLeagueTier),to);
    results.push({userId:player.id,groupId:group.id,position:player.position,points:player.points,from:group.tier,to,outcome});
   }
  }
  previous.results=results;previous.closedAt=new Date(now).toISOString();
  const nextKey=nextSeason(state.currentSeason),next={key:nextKey,groups:[],closedAt:null};
  const users=db.users.filter(u=>results.some(r=>r.userId===u.id)).sort((a,b)=>a.id-b.id);
  users.forEach(u=>enroll(next,u));state.seasons[nextKey]=next;state.currentSeason=nextKey;changed=true;
 }
 const season=state.seasons[key];
 const existingIds=new Set(db.users.map(u=>u.id));
 for(const group of season.groups){const members=group.members.filter(id=>existingIds.has(id));if(members.length!==group.members.length){group.members=members;changed=true;}}
 for(const user of [...db.users].sort((a,b)=>a.id-b.id)){
  if((user.quiz?.matches>0||user.quiz?.seasons?.[key]?.points>0)&&!findGroup(season,user.id)){
   user.quiz ||= {total:0,matches:0,correct:0,seasons:{}};
   user.quiz.leagueTier=tier(user.quiz.leagueTier);user.quiz.bestLeagueTier=Math.max(tier(user.quiz.bestLeagueTier),user.quiz.leagueTier);
   enroll(season,user);changed=true;
  }
 }
 return {season,changed};
}
function groupInfo(group){return group?{id:group.id,number:group.number,league:LEAGUES[group.tier].name,tier:group.tier,capacity:GROUP_SIZE,members:group.members.length,label:`${LEAGUES[group.tier].name} · Grupo ${group.number}`}:null;}
function groupRanking(db,season,group,userId){
 const players=groupPlayers(db,season,group),me=players.find(p=>p.id===userId);
 return {players,position:me?.position||null,participants:players.length,group:groupInfo(group),outcome:projectedOutcome(group,me)};
}
module.exports={LEAGUES,GROUP_SIZE,league,ensureLeagues,findGroup,groupPlayers,groupRanking,groupInfo,projectedOutcome};
