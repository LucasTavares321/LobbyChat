const crypto=require('node:crypto');
const CATEGORIES=['Conta','Social','Especiais','Eventos','Conquistas'];
function available(item,now=Date.now()) {
 if(item.enabled===false)return false;
 if(!item.temporary)return true;
 return Number.isFinite(Date.parse(item.startAt))&&Number.isFinite(Date.parse(item.endAt))&&now>=Date.parse(item.startAt)&&now<Date.parse(item.endAt);
}
function validate(body) {
 const name=String(body.name||'').trim(),description=String(body.description||'').trim();
 const price=Number(body.price);
 if(!name||name.length>80)throw Error('Informe um nome com até 80 caracteres.');
 if(!description||description.length>1000)throw Error('Informe uma descrição com até 1.000 caracteres.');
 if(!CATEGORIES.includes(body.category))throw Error('Categoria inválida.');
 if(!String(body.price??'').trim()||!Number.isSafeInteger(price)||price<0||price>1000000)throw Error('Preço inválido. Use um número inteiro de 0 a 1.000.000 LP.');
 const temporary=body.temporary==='true'||body.temporary===true;
 let startAt=null,endAt=null;
 if(temporary){
  const start=Date.parse(body.startAt),end=Date.parse(body.endAt);
  if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)throw Error('Informe início e fim válidos; o fim deve ser posterior ao início.');
  startAt=new Date(start).toISOString();endAt=new Date(end).toISOString();
 }
 return {name,description,price,category:body.category,temporary,startAt,endAt,enabled:body.enabled!==false&&body.enabled!=='false'};
}
function registerBadgeAdmin(app,{getDb,saveData,BADGES,getItems,setItems,requireAuth,requireAdmin,upload,sharp,saveUploadedBuffer}){
 const defaults=Object.values(BADGES).map(b=>{const item=getItems().find(i=>i.badgeId===b.id);return {...b,category:b.category||'Especiais',price:item?.price||0,enabled:true,temporary:false,startAt:null,endAt:null};});
 function sync(){
  const db=getDb();db.badgeCatalog ||= defaults.map(b=>({...b}));
  const ids=new Set(db.badgeCatalog.map(b=>b.id));
  setItems(getItems().filter(i=>!ids.has(i.badgeId)));
  for(const b of db.badgeCatalog){BADGES[b.id]=b;getItems().push({id:'badge-'+b.id.replaceAll('_','-'),badgeId:b.id,category:'badges',type:'Badge',name:b.name,description:b.description,image:b.icon,price:b.price,visual:'',popularity:99,temporary:b.temporary,startAt:b.startAt,endAt:b.endAt,enabled:b.enabled});}
 }
 app.get('/api/admin/badges',requireAuth,requireAdmin,(req,res)=>res.json({badges:getDb().badgeCatalog,categories:CATEGORIES}));
 async function save(req,res){
  try{
   const value=validate(req.body),db=getDb(),existing=req.params.id?db.badgeCatalog.find(b=>b.id===req.params.id):null;
   if(req.params.id&&!existing)return res.status(404).json({message:'Badger não encontrada.'});
   if(!existing&&!req.file)return res.status(400).json({message:'Envie a arte da badger.'});
   let icon=existing?.icon;
   if(req.file){
    const buffer=await sharp(req.file.buffer,{limitInputPixels:16000000}).rotate().resize(512,512,{fit:'inside',withoutEnlargement:true}).png().toBuffer();
    const media=await saveUploadedBuffer({buffer,folder:'badges',filename:'badge-'+crypto.randomUUID()+'.png',contentType:'image/png'});icon=media.url;
   }
   const badge={...existing,...value,id:existing?.id||'custom_'+crypto.randomUUID(),icon,rarity:existing?.rarity||'rare',createdAt:existing?.createdAt||new Date().toISOString(),updatedAt:new Date().toISOString()};
   if(existing)Object.assign(existing,badge);else db.badgeCatalog.push(badge);
   sync();saveData();res.status(existing?200:201).json({badge,badges:db.badgeCatalog});
  }catch(error){res.status(400).json({message:error.message||'Não foi possível salvar a badger.'});}
 }
 app.post('/api/admin/badges',requireAuth,requireAdmin,upload.single('art'),save);
 app.put('/api/admin/badges/:id',requireAuth,requireAdmin,upload.single('art'),save);
 return {sync};
}
module.exports={registerBadgeAdmin,available,validate};
