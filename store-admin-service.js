const crypto=require('node:crypto');
const {validate}=require('./badge-admin-service');
function registerStoreAdmin(app,{getDb,saveData,getItems,setItems,requireAuth,requireAdmin,upload,sharp,saveUploadedBuffer}){
 const services=[];
 for(const [category,singular,label] of [['emojis','emoji','Emoji'],['packs','pack','Pacote']]){
  const key=singular+'Catalog';
  const defaults=getItems().filter(i=>i.category===category).map(i=>({...i,itemCategory:i.itemCategory||'Especiais',enabled:i.enabled!==false,temporary:!!i.temporary}));
  function sync(){const db=getDb();db[key] ||= defaults.map(i=>({...i}));const ids=new Set(db[key].map(i=>i.id));setItems(getItems().filter(i=>!ids.has(i.id)));getItems().push(...db[key].map(i=>({...i,category,type:label})));}
  const choices=()=>getItems().filter(i=>i.category!=='packs').map(i=>({id:i.id,name:i.name,category:i.category}));
  app.get('/api/admin/'+category,requireAuth,requireAdmin,(q,r)=>r.json({[category]:getDb()[key],choices:choices()}));
  async function save(req,res){try{
   const db=getDb(),value=validate(req.body),existing=req.params.id?db[key].find(i=>i.id===req.params.id):null;
   if(req.params.id&&!existing)return res.status(404).json({message:label+' não encontrado.'});
   if(!existing&&!req.file)throw Error('Envie a arte.');
   let bundleItemIds;
   if(category==='packs'){
    try{bundleItemIds=JSON.parse(req.body.bundleItemIds||'[]');}catch{throw Error('Selecione os itens do pacote.');}
    if(!Array.isArray(bundleItemIds)||!bundleItemIds.length||bundleItemIds.length>100||bundleItemIds.some(id=>typeof id!=='string'||!getItems().some(i=>i.id===id&&i.category!=='packs')))throw Error('Selecione de 1 a 100 itens válidos para o pacote. Pacotes não podem conter outros pacotes.');
    bundleItemIds=[...new Set(bundleItemIds)];
   }
   let image=existing?.image;
   if(req.file){const buffer=await sharp(req.file.buffer,{limitInputPixels:16000000}).rotate().resize(512,512,{fit:'inside',withoutEnlargement:true}).webp({quality:95}).toBuffer();const media=await saveUploadedBuffer({buffer,folder:category,filename:singular+'-'+crypto.randomUUID()+'.webp',contentType:'image/webp'});image=media.url;}
   const item={...existing,...value,id:existing?.id||singular+'-'+crypto.randomUUID(),category,itemCategory:value.category,type:label,image,...(bundleItemIds?{bundleItemIds}:{}),popularity:existing?.popularity||99,createdAt:existing?.createdAt||new Date().toISOString(),updatedAt:new Date().toISOString()};
   if(existing)Object.assign(existing,item);else db[key].push(item);sync();saveData();res.status(existing?200:201).json({item,[category]:db[key],choices:choices()});
  }catch(error){res.status(400).json({message:error.message||'Não foi possível salvar.'});}}
  const receive=(q,r,n)=>upload.single('art')(q,r,error=>error?r.status(400).json({message:error.code==='LIMIT_FILE_SIZE'?'A arte deve ter até 3 MB.':'Não foi possível receber a arte.'}):n());
  app.post('/api/admin/'+category,requireAuth,requireAdmin,receive,save);
  app.put('/api/admin/'+category+'/:id',requireAuth,requireAdmin,receive,save);
  services.push({sync});
 }
 return {sync(){services.forEach(s=>s.sync());}};
}
module.exports={registerStoreAdmin};
