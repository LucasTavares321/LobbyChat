const crypto=require('node:crypto');
const bank=require('./quiz-expanded-bank');
const {schedule,dayKey}=require('./quiz-daily');
const DIFFICULTIES=['easy','medium','hard'];
function catalog(db){
 const names=[...new Set(bank.map(q=>q.theme))];
 db.quizCatalog ||= {themes:[],questions:[],calendar:{},published:{}};
 const c=db.quizCatalog;
 if(c.seedVersion!=='31-games-v1'){
  const byId=new Set(c.questions.map(q=>q.id));
  for(const [i,name] of names.entries()){
   let theme=c.themes.find(t=>t.id==='theme-'+i)||c.themes.find(t=>t.name.toLowerCase()===name.toLowerCase());
   if(!theme){theme={id:'theme-'+i,name,enabled:true};c.themes.push(theme);}
   for(const q of bank.filter(q=>q.theme===name))if(!byId.has(q.id)){c.questions.push({...q,options:[...q.options],themeId:theme.id,enabled:true});byId.add(q.id);}
  }
  c.seedVersion='31-games-v1';
  const last=Object.entries(c.published).sort(([a],[b])=>a.localeCompare(b)).at(-1)?.[1]?.themeId;
  c.rotation={remaining:[],used:last?[last]:[],lastThemeId:last||null,cycle:1};
  c.previousCalendar={...c.calendar};c.calendar=Object.fromEntries(Object.entries(c.calendar).filter(([date])=>date<=dayKey(Date.now())));c.automatic31Games=true;
 }
 return c;
}
function shuffled(items){const result=[...items];for(let i=result.length-1;i>0;i--){const j=crypto.randomInt(i+1);[result[i],result[j]]=[result[j],result[i]];}return result;}
function randomTheme(c,eligible,manual){
 const r=c.rotation ||= {remaining:[],used:[],lastThemeId:null,cycle:1};
 const ids=eligible.map(t=>t.id),allowed=new Set(ids);
 r.remaining=r.remaining.filter(id=>allowed.has(id));
 const missing=ids.filter(id=>!r.used.includes(id)&&!r.remaining.includes(id));
 r.remaining.push(...shuffled(missing));
 if(!r.remaining.length){r.remaining=shuffled(ids);r.used=[];r.cycle++;if(r.remaining.length>1&&r.remaining[0]===r.lastThemeId){[r.remaining[0],r.remaining[1]]=[r.remaining[1],r.remaining[0]];}}
 const id=manual?.id||r.remaining[0];
 if(!id)return null;
 r.remaining=r.remaining.filter(value=>value!==id);if(!r.used.includes(id))r.used.push(id);r.lastThemeId=id;
 return eligible.find(t=>t.id===id);
}

function counts(c,id){return Object.fromEntries(DIFFICULTIES.map(d=>[d,c.questions.filter(q=>q.themeId===id&&q.difficulty===d&&q.enabled!==false).length]));}
function ready(c,id){return DIFFICULTIES.every(d=>counts(c,id)[d]>=10);}
function publicPlan(db,time){
 const previousVersion=db.quizCatalog?.seedVersion;
 const c=catalog(db),base=schedule(time);let plan=c.published[base.date];let changed=previousVersion!==c.seedVersion;
 if(!plan){const eligible=c.themes.filter(t=>t.enabled&&ready(c,t.id));const manual=eligible.find(t=>t.id===c.calendar[base.date]);const theme=randomTheme(c,eligible,manual);

 plan={themeId:theme?.id||null,theme:theme?.name||'Nenhum tema disponível',questions:theme?c.questions.filter(q=>q.themeId===theme.id&&q.enabled!==false).map(q=>({...q,options:[...q.options],theme:theme.name,category:theme.name})):[]};
 // Only publish a playable day. An empty catalog can still be repaired by an admin.
 if(theme){c.published[base.date]=plan;changed=true;for(const old of Object.keys(c.published).sort().slice(0,-90))delete c.published[old];}
 }
 return {plan:{...base,...plan,serverNow:time},changed};
}
function validateQuestion(body,c){
 const theme=c.themes.find(t=>t.id===body.themeId);if(!theme)throw Error('Escolha um tema válido.');
 const text=String(body.text||'').trim(),options=Array.isArray(body.options)?body.options.map(o=>String(o).trim()):[];
 if(!text||text.length>500)throw Error('A pergunta deve ter de 1 a 500 caracteres.');
 if(!DIFFICULTIES.includes(body.difficulty))throw Error('Escolha uma dificuldade válida.');
 if(options.length!==4||options.some(o=>!o||o.length>200)||new Set(options.map(o=>o.toLocaleLowerCase())).size!==4)throw Error('Informe quatro alternativas diferentes, com até 200 caracteres cada.');
 if(!Number.isInteger(body.correct)||body.correct<0||body.correct>3)throw Error('Marque a alternativa correta.');
 return {themeId:theme.id,theme:theme.name,category:theme.name,text,options,correct:body.correct,difficulty:body.difficulty,enabled:body.enabled!==false};
}
function registerQuizAdmin(app,{getDb,saveData,requireAuth,requireAdmin,now=()=>Date.now()}){
 function payload(){const c=catalog(getDb());return {...c,themes:c.themes.map(t=>({...t,counts:counts(c,t.id),ready:ready(c,t.id)})),today:dayKey(now())};}
 function protect(c){for(const t of c.themes){const future=Object.entries(c.calendar).some(([date,id])=>date>dayKey(now())&&id===t.id);if((t.enabled||future)&&!ready(c,t.id))throw Error('Um tema ativo ou agendado precisa de pelo menos 10 perguntas ativas em cada dificuldade.');if(future&&!t.enabled)throw Error('Remova os agendamentos futuros antes de desativar este tema.');}}
 const guard=[requireAuth,requireAdmin];
 app.get('/api/admin/quiz',...guard,(req,res)=>{const before=getDb().quizCatalog?.seedVersion;const data=payload();if(before!==getDb().quizCatalog.seedVersion)saveData();res.json(data);});
 function saveTheme(req,res){try{const original=catalog(getDb()),c=JSON.parse(JSON.stringify(original));const existing=req.params.id?c.themes.find(t=>t.id===req.params.id):null;if(req.params.id&&!existing)return res.status(404).json({message:'Tema não encontrado.'});const name=String(req.body.name||'').trim();if(!name||name.length>80)throw Error('Informe um nome com até 80 caracteres.');if(c.themes.some(t=>t.id!==existing?.id&&t.name.toLowerCase()===name.toLowerCase()))throw Error('Já existe um tema com esse nome.');const theme={id:existing?.id||crypto.randomUUID(),name,enabled:req.body.enabled===true};if(existing)Object.assign(existing,theme);else c.themes.push(theme);protect(c);getDb().quizCatalog=c;saveData();res.json(payload());}catch(e){res.status(400).json({message:e.message});}}
 app.post('/api/admin/quiz/themes',...guard,saveTheme);app.put('/api/admin/quiz/themes/:id',...guard,saveTheme);
 function saveQuestion(req,res){try{const c=JSON.parse(JSON.stringify(catalog(getDb()))),existing=req.params.id?c.questions.find(q=>q.id===req.params.id):null;if(req.params.id&&!existing)return res.status(404).json({message:'Pergunta não encontrada.'});const value=validateQuestion(req.body,c);if(c.questions.some(q=>q.id!==existing?.id&&q.themeId===value.themeId&&q.text.toLowerCase()===value.text.toLowerCase()))throw Error('Essa pergunta já existe neste tema.');const question={...value,id:existing?.id||crypto.randomUUID(),updatedAt:new Date(now()).toISOString()};if(existing)Object.assign(existing,question);else c.questions.push(question);protect(c);getDb().quizCatalog=c;saveData();res.json(payload());}catch(e){res.status(400).json({message:e.message});}}
 app.post('/api/admin/quiz/questions',...guard,saveQuestion);app.put('/api/admin/quiz/questions/:id',...guard,saveQuestion);
 function calendar(req,res){try{const date=req.params.date;if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date||date<=dayKey(now()))throw Error('Escolha uma data futura válida. O tema de hoje fica preservado.');const c=catalog(getDb());if(req.method==='DELETE')delete c.calendar[date];else{const t=c.themes.find(t=>t.id===req.body.themeId);if(!t?.enabled||!ready(c,t.id))throw Error('Escolha um tema ativo com 10 perguntas por dificuldade.');c.calendar[date]=t.id;}saveData();res.json(payload());}catch(e){res.status(400).json({message:e.message});}}
 app.put('/api/admin/quiz/calendar/:date',...guard,calendar);app.delete('/api/admin/quiz/calendar/:date',...guard,calendar);
}
module.exports={catalog,counts,ready,publicPlan,registerQuizAdmin};
