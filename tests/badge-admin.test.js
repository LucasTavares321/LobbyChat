const {test}=require('node:test');const assert=require('node:assert/strict');
const express=require('express'),multer=require('multer'),sharp=require('sharp');
const {validate,available,registerBadgeAdmin}=require('../badge-admin-service');
const base={name:'Badger teste',description:'Uma conquista especial',price:'90',category:'Social',temporary:'false',enabled:'true'};
test('validates price, categories and chronological dates',()=>{
 assert.equal(validate(base).price,90);assert.equal(validate(base).startAt,null);
 for(const changes of [{name:''},{description:''},{price:'-1'},{price:'1.5'},{price:''},{category:'Invalid'},{temporary:true,startAt:'bad',endAt:'bad'},{temporary:true,startAt:'2026-10-20T10:00:00Z',endAt:'2026-10-20T09:00:00Z'}])assert.throws(()=>validate({...base,...changes}));
});
test('availability includes start, excludes end, and honors hidden items',()=>{
 const b=validate({...base,temporary:true,startAt:'2026-10-13T10:00:00-03:00',endAt:'2026-10-14T10:00:00-03:00'});
 assert(!available(b,Date.parse(b.startAt)-1));assert(available(b,Date.parse(b.startAt)));assert(!available(b,Date.parse(b.endAt)));assert(!available({...b,enabled:false},Date.parse(b.startAt)));assert(available(validate(base),0));
});
test('admin permissions, artwork upload, edits, store sync and persistence reload',async t=>{
 let db={},items=[{id:'badge-original',badgeId:'original',category:'badges',price:25}],saves=0;const BADGES={original:{id:'original',name:'Original',icon:'/original.png',description:'Original'}};
 const app=express();const service=registerBadgeAdmin(app,{getDb:()=>db,saveData(){saves++},BADGES,getItems:()=>items,setItems:v=>items=v,requireAuth(req,res,next){if(!req.headers.authorization)return res.sendStatus(401);next()},requireAdmin(req,res,next){if(req.headers.authorization!=='admin')return res.sendStatus(403);next()},upload:multer({storage:multer.memoryStorage()}),sharp,saveUploadedBuffer:async()=>({url:'/uploads/badges/test.png'})});service.sync();
 const server=app.listen(0,'127.0.0.1');t.after(()=>server.close());await new Promise(r=>server.once('listening',r));const url='http://127.0.0.1:'+server.address().port;
 assert.equal((await fetch(url+'/api/admin/badges')).status,401);assert.equal((await fetch(url+'/api/admin/badges',{headers:{authorization:'user'}})).status,403);
 const art=await sharp({create:{width:20,height:20,channels:4,background:'#aaff00'}}).png().toBuffer();
 async function save(path,fields,withArt=true,method='POST'){const body=new FormData();for(const [key,value]of Object.entries(fields))body.append(key,String(value));if(withArt)body.append('art',new Blob([art],{type:'image/png'}),'badge.png');return fetch(url+path,{method,headers:{authorization:'admin'},body});}
 assert.equal((await save('/api/admin/badges',base,false)).status,400);
 let response=await save('/api/admin/badges',base);assert.equal(response.status,201);let data=await response.json();const id=data.badge.id;assert.equal(BADGES[id].category,'Social');assert.equal(items.find(i=>i.badgeId===id).image,'/uploads/badges/test.png');
 response=await save('/api/admin/badges/'+id,{...base,name:'Edited',enabled:false},false,'PUT');assert.equal(response.status,200);assert(!available(items.find(i=>i.badgeId===id)));assert.equal(BADGES[id].name,'Edited');assert.equal(saves,2);
 db=JSON.parse(JSON.stringify(db));service.sync();service.sync();assert.equal(items.filter(i=>i.badgeId===id).length,1);assert.equal(db.badgeCatalog.length,2);assert.equal(BADGES[id].icon,'/uploads/badges/test.png');
});
