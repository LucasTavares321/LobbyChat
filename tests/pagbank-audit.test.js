const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {sanitize,record,exportTxt}=require('../pagbank-audit');
test('audit removes credentials, personal data, card details and arbitrary text recursively',()=>{
 const result=sanitize({id:'ORDE_TEST123',customer:{email:'private@example.com'},token:'secret',items:[{name:'Personal campaign',reference_id:'private@example.com',unit_amount:167}],charges:[{id:'CHAR_TEST123',status:'PAID',payment_method:{card:{number:'1234'}},amount:{value:167,currency:'BRL',summary:{paid:167}}}],links:[{href:'secret'}]});
 assert.equal(result.charges[0].amount.summary.paid,167);
 assert.equal(result.id,'ORDE_TEST123');
 const text=JSON.stringify(result);for(const secret of ['private','secret','1234','Personal'])assert(!text.includes(secret));
});
test('sandbox audit persists and exports; production is never recorded',t=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'pagbank-audit-')),original=os.homedir;
 os.homedir=()=>temp;t.after(()=>{os.homedir=original;fs.rmSync(temp,{recursive:true,force:true});});
 record({environment:'production',request:{id:'ORDE_PROD123'}});assert(!fs.existsSync(path.join(temp,'Documents')));
 record({environment:'sandbox',kind:'api',method:'POST',path:'/checkouts',httpStatus:201,request:{token:'never-save'},response:{id:'CHEC_TEST123',status:'ACTIVE'}});
 const file=exportTxt(),text=fs.readFileSync(file,'utf8');assert(text.includes('CHEC_TEST123'));assert(!text.includes('never-save'));assert(text.includes('201'));
});
