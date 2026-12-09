const THEMES=['Minecraft','Pokémon','The Legend of Zelda'];
function dayKey(time){return new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(time));}
function schedule(time){const date=dayKey(time),index=Math.floor(Date.parse(date+'T00:00:00Z')/86400000);return {date,theme:THEMES[index%THEMES.length],resetsAt:new Date(Date.parse(date+'T00:00:00-03:00')+86400000).toISOString(),serverNow:time};}
function dailyState(user,time,dayPlan){
 const plan=dayPlan?{date:dayPlan.date,theme:dayPlan.theme,resetsAt:dayPlan.resetsAt,serverNow:time}:schedule(time),index=Math.floor(Date.parse(plan.date+'T00:00:00Z')/86400000),target=1+index%3;
 const attempts=user.quiz?.days?.[plan.date]||{};
 const log=user.quiz?.daily?.[plan.date];
 const progress=log?.rewardedAt?target:Math.min(target,Object.values(attempts).filter(a=>a.status==='completed').length);
 return {...plan,id:'difficulties',name:['Primeiro desafio','Dose dupla','Trinca do dia'][target-1],description:`Conclua ${target===1?'uma dificuldade':target+' dificuldades diferentes'} do quiz de ${plan.theme} hoje. Não há mínimo de acertos.`,target,progress,reward:100,completed:progress>=target,rewarded:!!log?.rewardedAt};
}
function recordDaily(user,match,time,dayPlan){
 const mine=user.quiz,key=dayKey(time);mine.daily ||= {};
 const log=mine.daily[key] ||= {};
 const daily=dailyState(user,time,dayPlan);let reward=0;
 if(daily.completed&&!log.rewardedAt){log.rewardedAt=new Date(time).toISOString();log.reward=100;const balance=Number(user.lobbyPoints);user.lobbyPoints=(Number.isFinite(balance)?balance:1000)+100;reward=100;}
 for(const old of Object.keys(mine.daily).sort().slice(0,-30))delete mine.daily[old];
 return reward;
}
function availability(user,time,dayPlan){const plan=dayPlan?{date:dayPlan.date,theme:dayPlan.theme,resetsAt:dayPlan.resetsAt,serverNow:time}:schedule(time),attempts=user.quiz?.days?.[plan.date]||{};return {...plan,difficulties:Object.fromEntries(['easy','medium','hard'].map(id=>{const a=attempts[id];return[id,{available:!a,status:a?.status||'available',score:a?.score||0,correct:a?.correct||0}]}))};}
module.exports={dailyState,recordDaily,dayKey,schedule,availability,THEMES};
