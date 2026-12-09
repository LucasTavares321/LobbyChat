const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const directory=()=>path.join(os.homedir(),'Documents','LobbyChat-Homologacao');
// Only protocol fields are retained; arbitrary text and unknown fields are removed.
const containers=new Set('items amount summary charges payments orders payment_methods payment_methods_configs config_options'.split(' '));
const numbers=new Set('quantity unit_amount value total paid refunded'.split(' '));
const identifiers=new Set('id reference_id order_id charge_id'.split(' '));
const dates=new Set('created_at updated_at paid_at expiration_date'.split(' '));
function sanitize(value){
 if(Array.isArray(value))return value.slice(0,100).map(sanitize);
 if(!value||typeof value!=='object')return {};
 const out={};
 for(const [key,v] of Object.entries(value)){
  if(containers.has(key))out[key]=sanitize(v);
  else if(numbers.has(key)&&typeof v==='number'&&Number.isFinite(v))out[key]=v;
  else if(identifiers.has(key)&&typeof v==='string'&&/^(?:CHEC_|ORDE_|CHAR_|LCAD-)[a-z0-9_-]{1,100}$/i.test(v))out[key]=v;
  else if(dates.has(key)&&typeof v==='string'&&/^\d{4}-\d\d-\d\dT[\d:.+Z-]+$/.test(v))out[key]=v;
  else if(['status','currency','type','option'].includes(key)&&typeof v==='string'&&/^[A-Z_]{2,40}$/.test(v))out[key]=v;
  else if(key==='customer_modifiable'&&typeof v==='boolean')out[key]=v;
 }
 return out;
}
function record(event){
 if(event.environment!=='sandbox')return;
 try{
  const dir=directory();fs.mkdirSync(dir,{recursive:true});
  const entry={at:new Date().toISOString(),environment:'sandbox',kind:event.kind,method:event.method,path:event.path,httpStatus:event.httpStatus,signatureValid:event.signatureValid,signaturePresent:event.signaturePresent,payloadSignaturePresent:event.payloadSignaturePresent,request:sanitize(event.request),response:sanitize(event.response),transportError:!!event.transportError};
  fs.appendFileSync(path.join(dir,'pagbank-sandbox.jsonl'),JSON.stringify(entry)+'\n',{encoding:'utf8',mode:0o600});
 }catch{console.error('PagBank: falha ao salvar registro de homologação. Confira a permissão da pasta Documents/LobbyChat-Homologacao.');}
}
function exportTxt(){
 const dir=directory(),source=path.join(dir,'pagbank-sandbox.jsonl');
 if(!fs.existsSync(source))throw Error('Ainda não há registros. Faça um novo teste Sandbox com o servidor atualizado.');
 const entries=fs.readFileSync(source,'utf8').trim().split('\n').filter(Boolean).map(line=>JSON.parse(line));
 const lines=['LOBBYCHAT - HOMOLOGAÇÃO PAGBANK','Gerado em: '+new Date().toISOString(),'Ambiente: Sandbox','Registros reais capturados pelo servidor. Corpos com campos selecionados; credenciais, dados pessoais, textos livres e links foram removidos.','Assinaturas não são exportadas; signatureValid indica validação bem-sucedida.',''];
 for(const entry of entries)lines.push(JSON.stringify(entry,null,2),'');
 const file=path.join(dir,'LobbyChat-PagBank-Homologacao-Sandbox.txt');fs.writeFileSync(file,'\ufeff'+lines.join('\r\n'),'utf8');return file;
}
if(require.main===module){try{console.log(exportTxt());}catch(error){console.error(error.message);process.exitCode=1;}}
module.exports={record,sanitize,exportTxt};
