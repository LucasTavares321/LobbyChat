(() => {
 const form=document.getElementById('adminBadgeForm');if(!form)return;
 const field=name=>form.elements.namedItem(name);
 const message=document.getElementById('adminBadgeMessage'),list=document.getElementById('adminBadgeList'),preview=document.getElementById('adminBadgePreview');
 let badges=[],editing=null,previewUrl=null;
 function setPreview(url){if(previewUrl){URL.revokeObjectURL(previewUrl);previewUrl=null;}preview.hidden=!url;if(url)preview.src=url;else preview.removeAttribute('src');}
 function dates(){const temporary=field('temporary').value==='true';document.getElementById('adminBadgeDates').hidden=!temporary;for(const name of ['startAt','endAt']){field(name).required=temporary;field(name).disabled=!temporary;}}
 function localDate(value){if(!value)return '';const d=new Date(value);return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);}
 function reset(){editing=null;form.reset();field('art').required=true;dates();setPreview(null);message.textContent='';document.getElementById('adminBadgeFormTitle').textContent='Nova badger';}
 function status(b){if(!b.enabled)return 'Oculta';if(!b.temporary)return 'Permanente';if(Date.now()<Date.parse(b.startAt))return 'Agendada';return Date.now()>=Date.parse(b.endAt)?'Encerrada':'Disponível';}
 function active(b,now=Date.now()){return b.enabled!==false&&(!b.temporary||(Number.isFinite(Date.parse(b.startAt))&&Number.isFinite(Date.parse(b.endAt))&&now>=Date.parse(b.startAt)&&now<Date.parse(b.endAt)));}
 function render(){
  const now=Date.now();
  const row=b=>`<article class="admin-badge-row"><img src="${escapeAttr(b.icon)}" alt="Arte de ${escapeAttr(b.name)}"><div><strong>${escapeAttr(b.name)}</strong><p>${escapeAttr(b.description)}</p><small>${escapeAttr(b.category)} · ${b.price} LP · ${status(b)}${b.temporary?' · '+new Date(b.startAt).toLocaleString('pt-BR')+' até '+new Date(b.endAt).toLocaleString('pt-BR'):''}</small></div><button type="button" class="secondary-button" data-edit-badge="${escapeAttr(b.id)}" aria-label="Editar ${escapeAttr(b.name)}">Editar</button></article>`;
  list.innerHTML=[{title:'Ativas',active:true,help:'Disponíveis para compra na loja agora.',empty:'Nenhuma badger ativa.'},{title:'Inativas',active:false,help:'Ocultas, agendadas ou com o período de venda encerrado.',empty:'Nenhuma badger inativa.'}].map(group=>{
   const items=badges.filter(b=>active(b,now)===group.active);
   return `<section class="admin-badge-group" aria-label="Badgers ${group.title.toLowerCase()}"><header><h4>${group.title} <span>${items.length}</span></h4><p>${group.help}</p></header>${items.length?items.map(row).join(''):`<p class="admin-badge-group-empty">${group.empty}</p>`}</section>`;
  }).join('');
 }

 async function load(){list.textContent='Carregando…';try{const data=await api('/api/admin/badges');badges=data.badges||[];render();}catch(error){list.textContent=error.message;}}
 document.addEventListener('click',event=>{if(event.target.closest('[data-admin-section-link="badges"]'))void load();});
 field('temporary').onchange=dates;
 field('art').onchange=()=>{const file=field('art').files[0];if(!file)return;if(file.size>3*1024*1024){message.textContent='A arte deve ter até 3 MB.';field('art').value='';return;}setPreview(null);previewUrl=URL.createObjectURL(file);preview.src=previewUrl;preview.hidden=false;};
 document.getElementById('adminBadgeNew').onclick=reset;
 list.onclick=event=>{const button=event.target.closest('[data-edit-badge]');if(!button)return;const b=badges.find(b=>b.id===button.dataset.editBadge);if(!b)return;reset();editing=b.id;for(const name of ['name','description','category','price'])field(name).value=b[name];field('temporary').value=String(Boolean(b.temporary));field('enabled').value=String(b.enabled!==false);field('startAt').value=localDate(b.startAt);field('endAt').value=localDate(b.endAt);field('art').required=false;dates();setPreview(b.icon);document.getElementById('adminBadgeFormTitle').textContent='Editar badger: '+b.name;form.scrollIntoView({behavior:'smooth',block:'start'});};
 form.onsubmit=async event=>{event.preventDefault();if(!form.reportValidity())return;const button=form.querySelector('[type="submit"]');button.disabled=true;message.textContent='Salvando…';try{const body=new FormData(form);if(!field('art').files.length)body.delete('art');if(field('temporary').value==='true'){for(const name of ['startAt','endAt'])body.set(name,new Date(field(name).value).toISOString());}const data=await api('/api/admin/badges'+(editing?'/'+encodeURIComponent(editing):''),{method:editing?'PUT':'POST',body});badges=data.badges;render();reset();message.textContent='Badger salva. A disponibilidade de compra é aplicada automaticamente.';}catch(error){message.textContent=error.message;}finally{button.disabled=false;}};
 dates();
})();
