const crypto=require('node:crypto');
function registerHelp(app,{getDb,saveData,requireAuth,mailer,from,recipient,now=()=>Date.now()}){
 app.post('/api/help/questions',requireAuth,async(req,res)=>{
  const subject=String(req.body.subject||'').trim(),message=String(req.body.message||'').trim(),email=String(req.body.email||'').trim();
  if(!subject||subject.length>120||message.length<10||message.length>4000||email.length>254||!/^\S+@\S+\.\S+$/.test(email)||/[\r\n]/.test(email))return res.status(400).json({message:'Informe assunto, um e-mail válido e uma dúvida entre 10 e 4.000 caracteres.'});
  const db=getDb();db.supportRequests ||= [];
  if(db.supportRequests.filter(q=>q.userId===req.user.id&&Date.parse(q.createdAt)>now()-3600000).length>=5)return res.status(429).json({message:'Você já enviou 5 dúvidas na última hora. Aguarde antes de enviar outra.'});
  const ticket={id:crypto.randomUUID(),userId:req.user.id,email,subject,message,createdAt:new Date(now()).toISOString(),delivery:'pending'};
  db.supportRequests.push(ticket);saveData();
  try{const transport=mailer();if(transport&&recipient){await transport.sendMail({from,to:recipient,replyTo:email,subject:'[LobbyChat Ajuda] '+subject.replace(/[\r\n]/g,' '),text:'Protocolo: '+ticket.id+'\nUsuário: '+req.user.name+' (ID '+req.user.id+')\nE-mail para resposta: '+email+'\n\n'+message});ticket.delivery='sent';saveData();}}
  catch{ticket.delivery='failed';saveData();}
  res.status(201).json({id:ticket.id,emailSent:ticket.delivery==='sent',message:ticket.delivery==='sent'?'Dúvida enviada à equipe. A resposta será enviada ao e-mail informado.':'Dúvida registrada, mas o envio por e-mail está indisponível. Guarde o protocolo.'});
 });
}
module.exports={registerHelp};
