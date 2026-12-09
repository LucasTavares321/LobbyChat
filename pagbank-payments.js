const {record:recordAudit}=require('./pagbank-audit');
const crypto=require('node:crypto');
function configuration(env=process.env){
 const environment=env.PAGBANK_ENV==='production'?'production':'sandbox';
 const token=String(env.PAGBANK_TOKEN||'').trim();let publicUrl='';
 try{const url=new URL(env.PAGBANK_PUBLIC_URL||'');if(url.protocol==='https:'&&!url.username&&!url.password)publicUrl=url.origin;}catch{}
 const webhookUrl=publicUrl?publicUrl+'/api/pagbank/webhook':'';
 const configured=!!token&&!!publicUrl&&webhookUrl.length<=100&&(environment!=='production'||env.PAGBANK_ENABLE_PRODUCTION==='true');
 return {environment,token,publicUrl,webhookUrl,configured,baseUrl:environment==='production'?'https://api.pagseguro.com':'https://sandbox.api.pagseguro.com'};
}
function validSignature(token,raw,signature){if(!token||!Buffer.isBuffer(raw)||!/^([a-f0-9]{64})$/i.test(String(signature||'')))return false;const expected=crypto.createHash('sha256').update(token+'-').update(raw).digest();return crypto.timingSafeEqual(expected,Buffer.from(signature,'hex'));}
function safeCheckoutUrl(value){try{const url=new URL(value);return url.protocol==='https:'&&(url.hostname==='pagamento.pagbank.com.br'||url.hostname.endsWith('.pagbank.com.br')||url.hostname==='pagseguro.uol.com.br'||url.hostname.endsWith('.pagseguro.uol.com.br'))&&!url.username&&!url.password?url.href:null;}catch{return null;}}
function createPagBankPayments({getDb,saveData,notify=()=>{},now=()=>Date.now(),fetchImpl=global.fetch,config=()=>configuration(),audit=recordAudit}){
 const flights=new Map();
 function status(){const c=config();return {configured:c.configured,environment:c.environment,publicUrl:c.publicUrl,webhookUrl:c.webhookUrl};}
 async function request(path,method='GET',body){const c=config();if(!c.configured)throw Error('PagBank ainda não configurado no servidor.');let response;try{response=await fetchImpl(c.baseUrl+path,{method,headers:{Authorization:'Bearer '+c.token,'Content-Type':'application/json',Accept:'application/json'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(15000),redirect:'error'});}catch{audit({environment:c.environment,kind:'api',method,path,request:body,transportError:true});throw Error('Não foi possível conectar ao PagBank. Tente novamente em instantes.');}const result=await response.json().catch(()=>null);audit({environment:c.environment,kind:'api',method,path,request:body,httpStatus:response.status,response:result});if(!response.ok||!result){const error=Error('O PagBank não concluiu a solicitação. Confira a configuração ou tente novamente.');error.definitive=response.status>=400&&response.status<500&&response.status!==429;throw error;}return result;}
 function ensure(ad){if(ad.reviewStatus!=='approved')throw Error('O anúncio precisa ser aprovado antes do pagamento.');}
 async function syncOrder(ad,id){
  if(!/^ORDE_[a-z0-9_-]{8,80}$/i.test(id))throw Error('Identificador de pedido inválido.');
  const p=ad.pagbank,c=config();if(!p||p.environment!==c.environment)throw Error('O ambiente do pagamento não corresponde à configuração atual.');
  const order=await request('/orders/'+encodeURIComponent(id));
  if(order.id!==id||order.reference_id!==p.reference)throw Error('O pedido não corresponde a esta campanha.');
  const items=order.items||[];if(items.length!==1||items[0].reference_id!==ad.id||items[0].quantity!==1||items[0].unit_amount!==ad.amountCents)throw Error('Os itens ou o valor do pedido não correspondem à campanha.');
  for(const charge of order.charges||[]){if(charge.amount?.currency!=='BRL'||charge.amount.value!==ad.amountCents)throw Error('Valor ou moeda do pagamento não correspondem à campanha.');if(charge.status==='PAID'&&!Number(charge.amount.summary?.refunded||0)&&Number(charge.amount.summary?.paid||0)<ad.amountCents)throw Error('O valor capturado não corresponde ao total.');}
  p.orderIds ||= [];if(!p.orderIds.includes(id))p.orderIds.push(id);
  for(const charge of order.charges||[]){
   if(charge.amount?.currency!=='BRL'||charge.amount.value!==ad.amountCents)throw Error('Valor ou moeda do pagamento não correspondem à campanha.');
   const refunded=Number(charge.amount.summary?.refunded||0);
   if(charge.id===p.chargeId&&ad.paymentStatus==='paid'&&(refunded>0||charge.status==='CANCELED')){ad.paymentStatus='refunded';ad.status='paused';p.status='REFUNDED';notify(ad.ownerId,'O pagamento da campanha foi estornado ou cancelado. A veiculação foi pausada.');continue;}
   if(charge.status==='PAID'&&refunded===0){
    if(Number(charge.amount.summary?.paid||0)<ad.amountCents)throw Error('O valor capturado não corresponde ao total da campanha.');
    if(p.chargeId&&p.chargeId!==charge.id){p.duplicateChargeIds ||= [];if(!p.duplicateChargeIds.includes(charge.id)){p.duplicateChargeIds.push(charge.id);notify(ad.ownerId,'Recebemos mais de um pagamento para esta campanha. Entre em contato com o administrador.');}continue;}
    if(ad.paymentStatus!=='paid'&&ad.paymentStatus!=='refunded'){ensure(ad);ad.paymentStatus='paid';ad.paidAt=new Date(now()).toISOString();ad.startsAt=new Date(Math.max(Date.parse(ad.requestedStartAt),now())).toISOString();ad.endsAt=new Date(Date.parse(ad.startsAt)+ad.durationDays*86400000).toISOString();ad.status='active';p.chargeId=charge.id;notify(ad.ownerId,c.environment==='sandbox'?'Pagamento de teste confirmado. Este anúncio não será exibido no feed de produção.':'Pagamento PagBank confirmado. Seu anúncio está ativo ou agendado.');}
    p.status=ad.paymentStatus==='refunded'?'REFUNDED':'PAID';
   }else if(ad.paymentStatus!=='paid'&&ad.paymentStatus!=='refunded')p.status=charge.status;
  }
  p.creating=false;p.lastCheckedAt=new Date(now()).toISOString();saveData();return ad;
 }
 async function refresh(ad){
  const p=ad.pagbank;if(!p?.checkoutId)return ad;
  if(p.environment!==config().environment)throw Error('Esta cobrança pertence a outro ambiente PagBank.');
  const result=await request('/checkouts/'+encodeURIComponent(p.checkoutId)+'?limit=100');
  if(result.id!==p.checkoutId||result.reference_id!==p.reference)throw Error('O checkout não corresponde à campanha.');
  p.checkoutStatus=result.status;
  const orderIds=new Set(p.orderIds||[]);
  for(const payment of [...(result.payments||[]),...(result.orders||[])]){const id=payment.id||payment.order_id;if(typeof id==='string'&&id.startsWith('ORDE_'))orderIds.add(id);}
  for(const id of orderIds)await syncOrder(ad,id);
  p.lastCheckedAt=new Date(now()).toISOString();saveData();return ad;
 }
 async function checkout(ad){
  if(flights.has(ad.id))return flights.get(ad.id);
  const operation=(async()=>{
   ensure(ad);const c=config();if(!c.configured)throw Error('O pagamento PagBank ainda não foi configurado.');if(ad.paymentStatus==='paid'||ad.paymentStatus==='refunded')throw Error('Esta campanha já possui um pagamento concluído.');
   let p=ad.pagbank;
   if(p&&p.environment!==c.environment)throw Error('Esta campanha possui cobrança em outro ambiente. Contate o administrador.');
   if(p?.checkoutId){await refresh(ad);if(ad.paymentStatus==='paid')throw Error('Pagamento já confirmado. Atualize seus anúncios.');if(p.checkoutStatus!=='EXPIRED'&&Date.parse(p.expiresAt)>now())return {url:p.url,environment:p.environment};if(p.checkoutStatus!=='EXPIRED')throw Error('O checkout ainda não expirou no PagBank. Atualize o pagamento antes de tentar novamente.');}
   p=ad.pagbank ||= {reference:'LCAD-'+ad.id,environment:c.environment,orderIds:[]};
   // Persist the reference before making a remote request; never auto-retry a timed-out POST.
   if(p.creating)throw Error('Uma solicitação de checkout está pendente de conciliação. Contate o administrador.');
   p.creating=true;saveData();
   let result;try{result=await request('/checkouts','POST',{reference_id:p.reference,expiration_date:new Date(now()+24*3600000).toISOString(),customer_modifiable:true,items:[{reference_id:ad.id,name:('Anúncio LobbyChat: '+ad.title).slice(0,100),description:('Veiculação no feed por '+ad.durationDays+' dias').slice(0,255),quantity:1,unit_amount:ad.amountCents}],payment_methods:[{type:'CREDIT_CARD'},{type:'PIX'},{type:'BOLETO'}],payment_methods_configs:[{type:'CREDIT_CARD',config_options:[{option:'INSTALLMENTS_LIMIT',value:'1'}]}],redirect_url:c.publicUrl+'/?advertiser_payment=return#feed',return_url:c.publicUrl+'/?advertiser_payment=return#feed',notification_urls:[c.webhookUrl],payment_notification_urls:[c.webhookUrl]});}catch(error){p.lastErrorAt=new Date(now()).toISOString();if(error.definitive)p.creating=false;saveData();throw error;}
   const url=safeCheckoutUrl(result.links?.find(link=>link.rel==='PAY')?.href);
   if(!/^CHEC_[a-z0-9_-]{8,80}$/i.test(result.id||'')||!url||result.reference_id!==p.reference)throw Error('O PagBank retornou um checkout inválido. Contate o administrador.');
   p.checkoutId=result.id;p.url=url;p.expiresAt=result.expiration_date||new Date(now()+24*3600000).toISOString();p.checkoutStatus=result.status||'ACTIVE';p.creating=false;p.status='WAITING';saveData();return {url,environment:c.environment};
  })();flights.set(ad.id,operation);try{return await operation;}finally{flights.delete(ad.id);}
 }
 async function webhook(req,res){
  const c=config();if(!c.configured)return res.status(503).json({message:'PagBank indisponível.'});if(!validSignature(c.token,req.rawBody,req.headers['x-authenticity-token'])){audit({environment:c.environment,kind:'webhook-rejected',method:'POST',path:'/api/pagbank/webhook',httpStatus:401,signatureValid:false,signaturePresent:!!req.headers['x-authenticity-token'],payloadSignaturePresent:!!req.headers['x-payload-signature']});return res.sendStatus(401);}
  const body=req.body;audit({environment:c.environment,kind:'webhook',method:'POST',path:'/api/pagbank/webhook',signatureValid:true,request:body});const ad=(getDb().ads||[]).find(a=>a.pagbank?.reference===body.reference_id&&a.pagbank.environment===c.environment);
  if(!ad)return res.json({ok:true});
  try{if(String(body.id||'').startsWith('ORDE_'))await syncOrder(ad,body.id);else if(/^CHEC_[a-z0-9_-]{8,80}$/i.test(body.id||'')){
   if(ad.pagbank.creating&&body.id!==ad.pagbank.checkoutId){const remote=await request('/checkouts/'+encodeURIComponent(body.id));const url=safeCheckoutUrl(remote.links?.find(l=>l.rel==='PAY')?.href);if(remote.reference_id!==ad.pagbank.reference||remote.id!==body.id||!url)throw Error('Checkout inválido.');Object.assign(ad.pagbank,{checkoutId:remote.id,url,expiresAt:remote.expiration_date,creating:false});saveData();}
   if(body.id===ad.pagbank.checkoutId)await refresh(ad);
  }else return res.json({ok:true});res.json({ok:true});}catch{res.status(503).json({message:'Notificação aguardando conciliação. Tente novamente.'});}
 }
 return {status,checkout,refresh,webhook,syncOrder};
}
module.exports={createPagBankPayments,configuration,validSignature,safeCheckoutUrl};
