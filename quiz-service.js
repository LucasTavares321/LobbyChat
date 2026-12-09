const crypto = require('node:crypto');
const {catalog,publicPlan}=require('./quiz-admin-service');
const {dailyState,recordDaily,dayKey,schedule,availability}=require('./quiz-daily');
const POINTS = {easy:10, medium:20, hard:30};
const {LEAGUES,league,ensureLeagues,findGroup,groupRanking,groupInfo}=require('./quiz-leagues');
const QUESTION_MS = 30000;
function seasonKey(time) { return new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit'}).format(new Date(time)); }
function shuffle(items) { const result=[...items]; for(let i=result.length-1;i>0;i--){const j=crypto.randomInt(i+1);[result[i],result[j]]=[result[j],result[i]];}return result; }
function registerQuiz(app,{getDb,saveData,requireAuth,requireActiveUser,now=()=>Date.now()}) {
 function plan(){const result=publicPlan(getDb(),now());if(result.changed)saveData();return result.plan;}
 function sessions() { return getDb().quizSessions ||= {}; }
 function stats(user) { return user.quiz ||= {total:0,matches:0,correct:0,seasons:{}}; }
 function active(user) { const s=sessions()[user.id]; return s && !s.finished && s.day===dayKey(now()) && s.expiresAt>now() ? s : null; }
 function payload(s) {
   if(!s) return null;
   const question=s.questions[s.index];
   return {id:s.id,theme:s.theme,day:s.day,difficulty:s.difficulty,index:s.index,total:s.questions.length,score:s.score,correct:s.correct,finished:s.finished,bonus:s.bonus||0,dailyReward:s.dailyReward||0,
     question: !s.finished ? {id:question.id,category:question.category,text:question.text,options:question.options,deadline:s.deadline,serverNow:now()} : null};
 }
 function leagueSeason(){const result=ensureLeagues(getDb(),seasonKey(now()),now());if(result.changed)saveData();return result.season;}
 app.get('/api/games/quiz',requireAuth,(req,res)=>{
   const key=seasonKey(now()),db=getDb(),season=leagueSeason(),today=plan();
   const players=db.users.filter(u=>!u.suspendedAt&&(u.quiz?.total||0)>0).map(u=>({id:u.id,name:u.name,slug:u.slug,avatar:u.avatar||null,points:u.quiz.total,matches:u.quiz.matches})).sort((a,b)=>b.points-a.points||a.id-b.id).map((p,i)=>({...p,position:i+1}));
   const position=players.findIndex(p=>p.id===req.user.id);
   const general={players:players.slice(0,50),position:position<0?null:position+1,participants:players.length};
   const mine=stats(req.user),monthly=mine.seasons[key]||{points:0,matches:0},group=findGroup(season,req.user.id);
   res.json({season:key,communityMatches:db.users.reduce((sum,u)=>sum+(u.quiz?.matches||0),0),points:POINTS,leagues:LEAGUES,
     groups:season.groups.map(groupInfo),me:{lobbyPoints:Number.isFinite(Number(req.user.lobbyPoints))?Number(req.user.lobbyPoints):1000,total:mine.total,matches:mine.matches,correct:mine.correct,bestSeason:Math.max(0,...Object.values(mine.seasons).map(s=>s.points||0)),bestLeagueTier:mine.bestLeagueTier||0,monthly:monthly.points,league:league(group?.tier??mine.leagueTier??0)},
     quizDay:availability(req.user,now(),plan()),daily:dailyState(req.user,now(),today),questionCount:catalog(db).questions.length,general,monthly:groupRanking(db,season,group,req.user.id),active:payload(active(req.user))});
 });
 app.get('/api/games/quiz/ranking',requireAuth,(req,res)=>{
   const season=leagueSeason(),group=season.groups.find(g=>g.id===req.query.groupId);
   if(!group)return res.status(404).json({message:'Grupo não encontrado nesta temporada.'});
   res.json(groupRanking(getDb(),season,group,req.user.id));
 });
 app.post('/api/games/quiz/start',requireAuth,requireActiveUser,(req,res)=>{
   const difficulty=req.body.difficulty;
   if(!Object.hasOwn(POINTS,difficulty)) return res.status(400).json({message:'Escolha uma dificuldade válida.'});
   const existing=active(req.user);
   if(existing) return res.json(payload(existing));
   const mine=stats(req.user),today=plan();mine.days ||= {};
   const attempts=mine.days[today.date] ||= {};
   if(attempts[difficulty])return res.status(409).json({message:'Você já usou esta dificuldade hoje. As tentativas renovam às 00h de Brasília.',quizDay:availability(req.user,now(),plan())});
   const selected=shuffle(today.questions.filter(q=>q.difficulty===difficulty)).slice(0,10);
   if(selected.length!==10)return res.status(503).json({message:'O quiz deste tema ainda não está disponível.'});
   const questions=selected.map(q=>{
     const indexes=shuffle([0,1,2,3]);return {...q,options:indexes.map(i=>q.options[i]),correct:indexes.indexOf(q.correct)};
   });
   const s={id:crypto.randomUUID(),day:today.date,theme:today.theme,difficulty,questions,index:0,score:0,correct:0,finished:false,deadline:now()+QUESTION_MS,expiresAt:Math.min(now()+20*60*1000,Date.parse(today.resetsAt))};
   // One slot per account, including the last completed game for safe retries.
   attempts[difficulty]={matchId:s.id,status:'started',startedAt:new Date(now()).toISOString()};
   for(const old of Object.keys(mine.days).sort().slice(0,-30))delete mine.days[old];
   sessions()[req.user.id]=s; saveData(); res.status(201).json(payload(s));
 });
 app.post('/api/games/quiz/answer',requireAuth,requireActiveUser,(req,res)=>{
   const s=sessions()[req.user.id]; const {matchId,questionId,answer}=req.body;
   if(!s || s.id!==matchId) return res.status(404).json({message:'Partida não encontrada.'});
   if(s.lastReply?.questionId===questionId) return res.json(s.lastReply.response);
   if(s.finished || s.day!==dayKey(now()) || s.expiresAt<=now()) return res.status(409).json({message:'Esta partida terminou ou expirou. Inicie outra partida.'});
   const q=s.questions[s.index];
   if(questionId!==q.id) return res.status(409).json({message:'A pergunta mudou. Abra Jogos novamente para retomar.'});
   if(answer!==null && (!Number.isInteger(answer)||answer<0||answer>3)) return res.status(400).json({message:'Escolha uma resposta válida.'});
   const timedOut=now()>s.deadline;
   const correct=!timedOut && answer===q.correct;
   if(correct){s.score+=POINTS[s.difficulty];s.correct++;}
   s.index++;
   if(s.index===s.questions.length) {
     s.finished=true;s.bonus=s.correct===10?POINTS[s.difficulty]*5:0;s.score+=s.bonus;
     leagueSeason();
     const mine=stats(req.user), key=seasonKey(now());
     const attempt=mine.days?.[s.day]?.[s.difficulty];
     if(attempt)Object.assign(attempt,{status:'completed',score:s.score,correct:s.correct,finishedAt:new Date(now()).toISOString()});
     s.dailyReward=recordDaily(req.user,s,now(),plan());
     mine.total+=s.score;mine.matches++;mine.correct+=s.correct;
     const month=mine.seasons[key] ||= {points:0,matches:0};month.points+=s.score;month.matches++;
     leagueSeason();
   } else s.deadline=now()+QUESTION_MS;
   const response={match:payload(s),feedback:{correct,timedOut,answer:q.options[q.correct],earned:correct?POINTS[s.difficulty]:0}};
   s.lastReply={questionId,response};saveData();res.json(response);
 });
}
module.exports={registerQuiz,seasonKey,league,POINTS};
