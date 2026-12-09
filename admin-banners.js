(() => {
 const form=document.getElementById('adminBannerForm');if(!form)return;
 const field=name=>form.elements.namedItem(name);
 const message=document.getElementById('adminBannerMessage'),list=document.getElementById('adminBannerList'),preview=document.getElementById('adminBannerPreview');
 let banners=[],editing=null,previewUrl=null;
 function setPreview(url){if(previewUrl){URL.revokeObjectURL(previewUrl);previewUrl=null;}preview.hidden=!url;if(url)preview.src=url;else preview.removeAttribute('src');}
 function dates(){const temporary=field('temporary').value==='true';document.getElementById('adminBannerDates').hidden=!temporary;for(const name of ['startAt','endAt']){field(name).required=temporary;field(name).disabled=!temporary;}}
 function localDate(value){if(!value)return '';const d=new Date(value);return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);}
 function reset(){editing=null;form.reset();field('art').required=true;dates();setPreview(null);message.textContent='';document.getElementById('adminBannerFormTitle').textContent='Novo banner';}
 function status(b){if(!b.enabled)return 'Oculto';if(!b.temporary)return 'Permanente';if(Date.now()<Date.parse(b.startAt))return 'Agendado';return Date.now()>=Date.parse(b.endAt)?'Encerrado':'Disponível';}
 function active(b,now=Date.now()){return b.enabled!==false&&(!b.temporary||(Number.isFinite(Date.parse(b.startAt))&&Number.isFinite(Date.parse(b.endAt))&&now>=Date.parse(b.startAt)&&now<Date.parse(b.endAt)));}
 function render(){
  const now=Date.now();
  const row=b=>`<article class="admin-banner-row"><img src="${escapeAttr(b.image)}" alt="Arte de ${escapeAttr(b.name)}"><div><strong>${escapeAttr(b.name)}</strong><p>${escapeAttr(b.description)}</p><small>${escapeAttr(b.bannerCategory)} · ${b.price} LP · ${status(b)}${b.temporary?' · '+new Date(b.startAt).toLocaleString('pt-BR')+' até '+new Date(b.endAt).toLocaleString('pt-BR'):''}</small></div><button type="button" class="secondary-button" data-edit-banner="${escapeAttr(b.id)}" aria-label="Editar ${escapeAttr(b.name)}">Editar</button></article>`;
  list.innerHTML=[{title:'Ativos',active:true,help:'Disponíveis para compra na loja agora.',empty:'Nenhum banner ativo.'},{title:'Inativos',active:false,help:'Ocultos, agendados ou com o período de venda encerrado.',empty:'Nenhum banner inativo.'}].map(group=>{
   const items=banners.filter(b=>active(b,now)===group.active);
   return `<section class="admin-banner-group" aria-label="Banners ${group.title.toLowerCase()}"><header><h4>${group.title} <span>${items.length}</span></h4><p>${group.help}</p></header>${items.length?items.map(row).join(''):`<p class="admin-banner-group-empty">${group.empty}</p>`}</section>`;
  }).join('');
 }

 async function load(){list.textContent='Carregando…';try{const data=await api('/api/admin/banners');banners=data.banners||[];render();}catch(error){list.textContent=error.message;}}
 document.addEventListener('click',event=>{if(event.target.closest('[data-admin-section-link="banners"]'))void load();});
 field('temporary').onchange=dates;
 field('art').onchange=()=>{const file=field('art').files[0];if(!file)return;if(file.size>3*1024*1024){message.textContent='A arte deve ter até 3 MB.';field('art').value='';return;}setPreview(null);previewUrl=URL.createObjectURL(file);preview.src=previewUrl;preview.hidden=false;};
 document.getElementById('adminBannerNew').onclick=reset;
 list.onclick=event=>{const button=event.target.closest('[data-edit-banner]');if(!button)return;const b=banners.find(b=>b.id===button.dataset.editBanner);if(!b)return;reset();editing=b.id;for(const name of ['name','description','category','price'])field(name).value=name==='category'?b.bannerCategory:b[name];field('temporary').value=String(Boolean(b.temporary));field('enabled').value=String(b.enabled!==false);field('startAt').value=localDate(b.startAt);field('endAt').value=localDate(b.endAt);field('art').required=false;dates();setPreview(b.image);document.getElementById('adminBannerFormTitle').textContent='Editar banner: '+b.name;form.scrollIntoView({behavior:'smooth',block:'start'});};
 form.onsubmit=async event=>{event.preventDefault();if(!form.reportValidity())return;const button=form.querySelector('[type="submit"]');button.disabled=true;message.textContent='Salvando…';try{const body=new FormData(form);if(!field('art').files.length)body.delete('art');if(field('temporary').value==='true'){for(const name of ['startAt','endAt'])body.set(name,new Date(field(name).value).toISOString());}const data=await api('/api/admin/banners'+(editing?'/'+encodeURIComponent(editing):''),{method:editing?'PUT':'POST',body});banners=data.banners;render();reset();message.textContent='Banner salvo. A disponibilidade de compra é aplicada automaticamente.';}catch(error){message.textContent=error.message;}finally{button.disabled=false;}};
 dates();
})();
