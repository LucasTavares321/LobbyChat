const crypto=require('node:crypto');
const {validate}=require('./badge-admin-service');
function registerBannerAdmin(app,{getDb,saveData,getItems,setItems,requireAuth,requireAdmin,upload,sharp,saveUploadedBuffer}) {
 const defaults=getItems().filter(i=>i.category==='banners').map(i=>({...i,bannerCategory:i.bannerCategory||'Especiais',enabled:i.enabled!==false,temporary:!!i.temporary,startAt:i.startAt||null,endAt:i.endAt||null}));
 function sync(){
  const db=getDb();db.bannerCatalog ||= defaults.map(i=>({...i}));
  const ids=new Set(db.bannerCatalog.map(b=>b.id));
  setItems(getItems().filter(i=>!ids.has(i.id)));
  for(const b of db.bannerCatalog)getItems().push({...b,category:'banners',type:'Banner'});
 }
 app.get('/api/admin/banners',requireAuth,requireAdmin,(req,res)=>res.json({banners:getDb().bannerCatalog}));
 async function save(req,res){
  try{
   const value=validate(req.body),db=getDb(),existing=req.params.id?db.bannerCatalog.find(b=>b.id===req.params.id):null;
   if(req.params.id&&!existing)return res.status(404).json({message:'Banner não encontrado.'});
   if(!existing&&!req.file)return res.status(400).json({message:'Envie a arte do banner.'});
   let image=existing?.image;
   if(req.file){
    const buffer=await sharp(req.file.buffer,{limitInputPixels:16000000}).rotate().resize(1600,600,{fit:'cover',position:'centre'}).webp({quality:90}).toBuffer();
    const media=await saveUploadedBuffer({buffer,folder:'banners',filename:'banner-'+crypto.randomUUID()+'.webp',contentType:'image/webp'});image=media.url;
   }
   const banner={...existing,...value,id:existing?.id||'banner-'+crypto.randomUUID(),category:'banners',bannerCategory:value.category,type:'Banner',image,popularity:existing?.popularity||99,createdAt:existing?.createdAt||new Date().toISOString(),updatedAt:new Date().toISOString()};
   if(existing)Object.assign(existing,banner);else db.bannerCatalog.push(banner);
   sync();saveData();res.status(existing?200:201).json({banner,banners:db.bannerCatalog});
  }catch(error){res.status(400).json({message:error.message||'Não foi possível salvar o banner.'});}
 }
 app.post('/api/admin/banners',requireAuth,requireAdmin,upload.single('art'),save);
 app.put('/api/admin/banners/:id',requireAuth,requireAdmin,upload.single('art'),save);
 return {sync};
}
module.exports={registerBannerAdmin};
