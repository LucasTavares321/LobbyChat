const {OPTIONS,validateAudience}=require('./ad-audience');
const crypto=require('node:crypto');
const {createPagBankPayments}=require('./pagbank-payments');
function settings(db){return db.advertiserSettings ||= {enabled:false,priceCents:0,durationDays:7,paymentProvider:'pagbank'};}
const DURATIONS=[1,7,15,30], DAY=86400000;
function dailyPrice(s){return s.dailyPriceCents || Math.max(1,Math.round((s.priceCents||0)/(s.durationDays||7)));}
function remaining(ad,time){return ad.status==='paused' && Number.isFinite(ad.remainingMs)?ad.remainingMs:Math.max(0,Date.parse(ad.endsAt)-Math.max(time,Date.parse(ad.startsAt)));}
function changeActivity(ad,action,time,actor){
 if(ad.reviewStatus!=='approved'||ad.paymentStatus!=='paid')throw Error('Somente anúncios aprovados e pagos podem ser ativados ou inativados.');
 if(actor==='owner'&&ad.status==='paused'&&ad.pausedBy==='admin')throw Error('Este anúncio foi pausado pelo administrador. Entre em contato para retomá-lo.');
 if(action==='pause'){
  if(ad.status==='paused')return;
  const balance=remaining(ad,time);if(ad.status!=='active'||!balance)throw Error('O período contratado já terminou.');
  ad.remainingMs=balance;ad.pausedAt=new Date(time).toISOString();ad.pausedBy=actor;ad.status='paused';
 }else if(action==='resume'){
  if(ad.status==='active')return;
  const balance=remaining(ad,time);if(ad.status!=='paused'||!balance)throw Error('Não há tempo de veiculação disponível.');
  ad.startsAt=new Date(Math.max(time,Date.parse(ad.startsAt)||time)).toISOString();ad.endsAt=new Date(Date.parse(ad.startsAt)+balance).toISOString();ad.status='active';ad.remainingMs=null;ad.pausedAt=null;ad.pausedBy=null;
 }else throw Error('Ação inválida.');
 ad.updatedAt=new Date(time).toISOString();
}
function safeLink(value){const raw=String(value||'').trim();if(!raw||raw.length>2048)throw Error('Informe um link de destino válido.');let url;try{url=new URL(raw);}catch{throw Error('Use um link completo iniciado por https:// ou http://.');}if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw Error('Use apenas links http ou https, sem credenciais.');return url.href;}
function validateCampaign(body,time){const brandName=String(body.brandName||'').trim(),title=String(body.title||'').trim(),text=String(body.text||'').trim();if(!brandName||brandName.length>80||!title||title.length>100||!text||text.length>1000)throw Error('Informe marca (até 80 caracteres), título (até 100) e descrição (até 1.000).');const requestedStartAt=Date.parse(body.startsAt);if(!Number.isFinite(requestedStartAt)||requestedStartAt<time-60000||requestedStartAt>time+366*86400000)throw Error('Escolha uma data de início futura, em até um ano.');return {brandName,title,text,link:safeLink(body.link),requestedStartAt:new Date(requestedStartAt).toISOString()};}
function advertiserAd(ad,time){return {id:ad.id,brandName:ad.brandName,title:ad.title,text:ad.text,link:ad.link,image:ad.image,reviewStatus:ad.reviewStatus,reviewReason:ad.reviewReason||'',paymentStatus:ad.paymentStatus,status:ad.paymentStatus==='paid'&&ad.status!=='paused'&&Date.parse(ad.endsAt)<=time?'ended':ad.status,amountCents:ad.amountCents,durationDays:ad.durationDays,targetInterests:ad.targetInterests||[],remainingMs:remaining(ad,time),pausedBy:ad.pausedBy||null,requestedStartAt:ad.requestedStartAt,startsAt:ad.startsAt,endsAt:ad.endsAt,createdAt:ad.createdAt,paidAt:ad.paidAt||null,paymentProvider:'pagbank',paymentEnvironment:ad.pagbank?.environment||null,providerStatus:ad.pagbank?.status||null,duplicatePayment:!!ad.pagbank?.duplicateChargeIds?.length,metrics:{views:ad.metrics?.views||0,clicks:ad.metrics?.clicks||0}};}

function registerAdvertiser(app,{getDb,saveData,requireAuth,requireActiveUser,requireAdmin,upload,sharp,saveUploadedBuffer,adIsActiveForUser,notify=()=>{},now=()=>Date.now(),payments=null}){
 payments ||= createPagBankPayments({getDb,saveData,notify,now});
 function own(id,user){return (getDb().ads||[]).find(a=>String(a.id)===String(id)&&a.ownerId===user.id);}
 function publicSettings(){const s=settings(getDb());return {enabled:s.enabled&&s.priceCents>0,priceCents:s.priceCents,durationDays:s.durationDays,dailyPriceCents:dailyPrice(s),audienceOptions:OPTIONS,packages:DURATIONS.map(days=>({days,amountCents:dailyPrice(s)*days})),payment:payments.status()};}
 function mine(user){return {settings:publicSettings(),ads:(getDb().ads||[]).filter(a=>a.ownerId===user.id).map(a=>advertiserAd(a,now())).sort((a,b)=>b.createdAt.localeCompare(a.createdAt))};}
 function admin(){const db=getDb();return {settings:{enabled:settings(db).enabled,priceCents:settings(db).priceCents,durationDays:settings(db).durationDays,dailyPriceCents:dailyPrice(settings(db)),payment:payments.status()},ads:(db.ads||[]).filter(a=>a.ownerId).map(a=>({...advertiserAd(a,now()),ownerId:a.ownerId,ownerName:db.users.find(u=>u.id===a.ownerId)?.name||'Usuário removido'})).sort((a,b)=>b.createdAt.localeCompare(a.createdAt))};}
 const active=[requireAuth,requireActiveUser],admins=[requireAuth,requireAdmin];
 app.get('/api/advertiser',requireAuth,(req,res)=>res.json(mine(req.user)));
 app.post('/api/advertiser/ads',...active,(req,res,next)=>upload.single('art')(req,res,error=>{if(error)return res.status(400).json({message:error.code==='LIMIT_FILE_SIZE'?'O arquivo excede o limite de 50 MB.':error.message||'Não foi possível receber a imagem.'});next();}),async(req,res)=>{
  try{const db=getDb(),s=settings(db);if(!publicSettings().enabled)return res.status(409).json({message:'O recebimento de anúncios ainda não foi habilitado pelo administrador.'});const durationDays=Number(req.body.durationDays);if(!DURATIONS.includes(durationDays))throw Error('Escolha 1, 7, 15 ou 30 dias de veiculação.');const targetInterests=validateAudience(req.body.targetInterests);const amountCents=dailyPrice(s)*durationDays;const value=validateCampaign(req.body,now());if(!req.file)throw Error('Envie uma imagem ou vídeo para o anúncio.');if((db.ads||[]).filter(a=>a.ownerId===req.user.id&&a.reviewStatus==='pending').length>=10)throw Error('Você já tem 10 anúncios aguardando análise.');
   const file=req.file,isVideo=['video/mp4','video/webm'].includes(file.mimetype);let image;
   if(isVideo){
    if(file.buffer.length>50*1024*1024)throw Error('O vídeo excede o limite de 50 MB.');
    const valid=file.mimetype==='video/mp4'?file.buffer.length>=12&&file.buffer.toString('ascii',4,8)==='ftyp':file.buffer.length>=4&&file.buffer.subarray(0,4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3]));if(!valid)throw Error('Arquivo de vídeo inválido. Envie MP4 ou WebM.');
    const extension=file.mimetype==='video/mp4'?'.mp4':'.webm';image=await saveUploadedBuffer({buffer:file.buffer,folder:'advertisements',filename:'ad-'+crypto.randomUUID()+extension,contentType:file.mimetype});image={...image,mimeType:file.mimetype,type:'video'};
   }else{
    if(!['image/png','image/jpeg','image/webp'].includes(file.mimetype))throw Error('Envie uma imagem PNG, JPG ou WebP, ou um vídeo MP4 ou WebM.');if(file.buffer.length>10*1024*1024)throw Error('A imagem excede o limite de 10 MB.');
    const buffer=await sharp(file.buffer,{limitInputPixels:16000000}).rotate().resize(1600,1600,{fit:'inside',withoutEnlargement:true}).webp({quality:88}).toBuffer();image=await saveUploadedBuffer({buffer,folder:'advertisements',filename:'ad-'+crypto.randomUUID()+'.webp',contentType:'image/webp'});image={...image,mimeType:'image/webp',type:'image'};
   }
   const id=crypto.randomUUID(),ad={...value,id,ownerId:req.user.id,createdBy:req.user.id,image,amountCents,durationDays,reviewStatus:'pending',reviewReason:'',status:'pending',paymentStatus:'pending',paymentProvider:'pagbank',targetGames:[],targetCommunities:[],targetInterests,createdAt:new Date(now()).toISOString(),updatedAt:new Date(now()).toISOString(),startsAt:value.requestedStartAt,endsAt:new Date(Date.parse(value.requestedStartAt)+durationDays*DAY).toISOString(),metrics:{views:0,clicks:0,days:{}}};db.ads ||= [];db.ads.unshift(ad);saveData();res.status(201).json(mine(req.user));
  }catch(e){res.status(400).json({message:e.message||'Não foi possível criar o anúncio.'});}
 });
 app.post('/api/advertiser/ads/:id/activity',...active,(req,res)=>{const ad=own(req.params.id,req.user);if(!ad)return res.status(404).json({message:'Anúncio não encontrado.'});try{changeActivity(ad,req.body.action,now(),'owner');saveData();res.json(mine(req.user));}catch(error){res.status(409).json({message:error.message});}});
 app.post('/api/advertiser/ads/:id/payment',...active,(req,res)=>res.status(410).json({message:'Use o checkout PagBank. A confirmação manual de Pix foi desativada.'}));
 app.post('/api/advertiser/ads/:id/checkout',...active,async(req,res)=>{const ad=own(req.params.id,req.user);if(!ad)return res.status(404).json({message:'Anúncio não encontrado.'});try{res.json(await payments.checkout(ad));}catch(e){res.status(409).json({message:e.message});}});
 app.post('/api/advertiser/ads/:id/payment-status',...active,async(req,res)=>{const ad=own(req.params.id,req.user);if(!ad)return res.status(404).json({message:'Anúncio não encontrado.'});try{await payments.refresh(ad);res.json(mine(req.user));}catch(e){res.status(409).json({message:e.message});}});
 app.post('/api/pagbank/webhook',payments.webhook);
 app.get('/api/admin/advertiser',...admins,(req,res)=>res.json(admin()));
 app.put('/api/admin/advertiser/settings',...admins,(req,res)=>{const b=req.body,value=Number(String(b.dailyPrice??b.price??'').replace(',','.')),durationDays=b.dailyPrice!==undefined?1:Number(b.durationDays);const dailyValue=Number(String(b.dailyPrice??value/durationDays).replace(',','.'));if(!Number.isFinite(dailyValue)||dailyValue<.01||!Number.isFinite(value)||value<.01||value>1000000||Math.abs(value*100-Math.round(value*100))>0.000001||!Number.isInteger(durationDays)||durationDays<1||durationDays>30)return res.status(400).json({message:'Informe preço positivo com até duas casas decimais e período de 1 a 30 dias.'});getDb().advertiserSettings={enabled:b.enabled===true,priceCents:Math.round(value*100),durationDays,dailyPriceCents:Math.round(dailyValue*100),paymentProvider:'pagbank'};saveData();res.json(admin());});
 app.post('/api/admin/advertiser/ads/:id/review',...admins,(req,res)=>{
  const ad=(getDb().ads||[]).find(a=>String(a.id)===req.params.id&&a.ownerId);if(!ad)return res.status(404).json({message:'Anúncio não encontrado.'});const action=req.body.action;
  if(action==='approve'){
   if(ad.reviewStatus!=='pending')return res.status(409).json({message:'Este anúncio já foi analisado.'});ad.reviewStatus='approved';ad.approvedAt=new Date(now()).toISOString();notify(ad.ownerId,'Seu anúncio foi aprovado. Acesse a Central do Anunciante para pagar com PagBank.');
  }else if(action==='reject'){
   if(ad.reviewStatus!=='pending')return res.status(409).json({message:'Este anúncio já foi analisado.'});const reason=String(req.body.reason||'').trim();if(!reason||reason.length>500)return res.status(400).json({message:'Informe o motivo da recusa, com até 500 caracteres.'});ad.reviewStatus='rejected';ad.reviewReason=reason;notify(ad.ownerId,'Seu anúncio foi recusado. Confira o motivo na Central do Anunciante.');
  }else if(action==='confirm-payment'){
   return res.status(410).json({message:'A confirmação é automática pelo PagBank. Não é permitido marcar pagamento manualmente.'});
  }else if(action==='pause'||action==='resume'){
   try{changeActivity(ad,action,now(),'admin');}catch(error){return res.status(409).json({message:error.message});}
  }else return res.status(400).json({message:'Ação inválida.'});ad.updatedAt=new Date(now()).toISOString();saveData();res.json(admin());
 });
 app.post('/api/advertiser/ads/:id/events',...active,(req,res)=>{const ad=(getDb().ads||[]).find(a=>String(a.id)===req.params.id);if(!ad||!adIsActiveForUser(ad,req.user.id))return res.status(404).json({message:'Anúncio indisponível.'});const type=req.body.type;if(!['view','click'].includes(type))return res.status(400).json({message:'Evento inválido.'});const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now()));ad.metrics ||= {views:0,clicks:0,days:{}};const m=ad.metrics;m.days ||= {};const log=m.days[day] ||= {views:[],clicks:[]};let changed=false;for(const event of type==='click'?['views','clicks']:['views'])if(!log[event].includes(req.user.id)){log[event].push(req.user.id);m[event]++;changed=true;}for(const old of Object.keys(m.days).sort().slice(0,-30))delete m.days[old];if(changed)saveData();res.json({ok:true});});
}
module.exports={registerAdvertiser,safeLink,validateCampaign,changeActivity,remaining};
