function levelProgressMarkup(options = {}) {
 const level=buildLevelState(options);
 const badges=profileBadgerCollection(options).filter(b=>b.earned);
 const dateValue=b=>{const value=Date.parse(b.acquiredAt||b.createdAt);return Number.isFinite(value)?value:0;};
 const history=[...badges].sort((a,b)=>dateValue(b)-dateValue(a));
 const remaining=level.xpForNext-level.xpIntoLevel;
 const percent=Math.min(100,Math.max(0,level.xpIntoLevel/level.xpForNext*100));
 const fmt=value=>Number(value).toLocaleString('pt-BR');
 return `<header class="level-progress-heading"><div><p class="quiz-eyebrow">PROGRESSÃO DE NÍVEL</p><h2 id="levelProgressTitle">Nível ${level.level}</h2></div><button type="button" data-close-level aria-label="Fechar progressão">×</button></header>
 <section class="level-progress-summary" aria-label="Progresso até o próximo nível"><div class="level-progress-total"><span>${fmt(level.xp)} XP total</span><strong>Próximo: nível ${level.level+1}</strong></div><progress max="${level.xpForNext}" value="${level.xpIntoLevel}" aria-label="XP para o nível ${level.level+1}"></progress><div class="level-progress-total"><span>${fmt(level.xpIntoLevel)} / ${fmt(level.xpForNext)} XP · ${Math.floor(percent)}%</span><strong>Faltam ${fmt(remaining)} XP</strong></div></section>
 <div class="level-progress-history-heading"><h3>Histórico de XP por badger</h3><span>${level.earnedBadges} desbloqueadas</span></div><p class="level-progress-explanation">Cada badger desbloqueada vale 100 XP. O total acompanha a coleção atual de badgers.</p>
 ${history.length?`<ul class="level-progress-history">${history.map(b=>{const icon=String(b.icon||'');const image=/^(\/(?!\/)|https?:\/\/)/i.test(icon);return `<li><span class="level-progress-badge">${image?`<img src="${escapeAttr(icon)}" alt="" loading="lazy">`:escapeAttr(icon||'★')}</span><div><strong>${escapeAttr(b.name||'Badger')}</strong><small>${escapeAttr(b.category||'Especiais')} · ${dateValue(b)?new Date(dateValue(b)).toLocaleDateString('pt-BR'):'Data de desbloqueio não registrada'}</small></div><span class="level-progress-earned">+100 XP</span></li>`;}).join('')}</ul>`:'<p class="level-progress-empty">Desbloqueie sua primeira badger para começar a acumular XP.</p>'}`;
}
function openLevelProgress(options = {}) {
 let dialog=document.getElementById('levelProgressDialog');
 if(!dialog){dialog=document.createElement('dialog');dialog.id='levelProgressDialog';dialog.className='level-progress-dialog';dialog.setAttribute('aria-labelledby','levelProgressTitle');document.body.append(dialog);dialog.addEventListener('click',event=>{if(event.target===dialog){const r=dialog.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)dialog.close();}});}
 dialog.innerHTML=levelProgressMarkup(options);
 dialog.querySelector('[data-close-level]').onclick=()=>dialog.close();
 dialog.querySelectorAll('.level-progress-badge img').forEach(img=>{img.onerror=()=>{img.replaceWith(document.createTextNode('★'));};});
 if(!dialog.open)dialog.showModal();
}
