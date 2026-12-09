(() => {
 const faq=[
 ['Conta','Como edito meu perfil?','Abra Perfil e clique em Editar perfil para alterar sua foto, descrição e outras informações. Banners adquiridos ficam disponíveis na sua coleção.'],
 ['Conta','Esqueci minha senha. Como recupero?','Na tela de login, use a opção de recuperação de senha e informe o e-mail cadastrado. Confira também a caixa de spam.'],
 ['Notificações','Como marco notificações como lidas?','Abra a aba Notificações. Você pode abrir uma notificação ou usar a opção de marcar todas como lidas.'],
 ['Notificações','Por que recebo notificações?','Elas avisam sobre interações, mensagens, solicitações e atualizações relacionadas à sua conta. Confira suas preferências em Configurações.'],
 ['Jogos','Como funciona o Quiz Gamer?','O tema muda diariamente. Você pode jogar uma vez em cada dificuldade por dia. As dificuldades disponíveis voltam no dia seguinte.'],
 ['Jogos','Como funciona o ranking das ligas?','Os pontos das partidas definem sua posição no grupo de até 50 jogadores. Os 10 primeiros avançam, as posições 11 a 40 permanecem e as posições 41 a 50 descem, respeitando os limites das ligas.'],
 ['Loja','Onde encontro os itens que comprei?','Os itens ficam na coleção da sua conta. Emojis comprados podem ser usados nas mensagens; banners e badges ficam disponíveis para personalizar o perfil.'],
 ['Loja','Uma oferta temporária desapareceu. Perco meu item?','O período temporário limita novas compras. Os itens já adquiridos permanecem na sua coleção.'],
 ['Perfil','Como acompanho meu nível e XP?','Clique na bolinha do nível no seu perfil para ver a progressão, o XP restante e o histórico relacionado às badges.'],
 ['Anúncios','Como crio um anúncio?','Abra Anunciar, escolha o número de dias, preencha os dados e envie a arte. A equipe analisa a campanha e, após aprovação, o pagamento fica disponível pelo PagBank.'],
 ['Anúncios','O tempo do anúncio continua contando quando eu pauso?','Não. Em Meus anúncios, Inativar anúncio congela o tempo restante. Ao ativar novamente, a contagem é retomada. Um mês corresponde a 30 dias ativos.'],
 ['Anúncios','Quando o anúncio é liberado após pagar?','A campanha é liberada após a confirmação do PagBank, respeitando o início solicitado. Retornar do checkout não confirma o pagamento. Use Atualizar pagamento para consultar a situação.'],
 ['Segurança','Como reporto um problema ou conteúdo inadequado?','Use Reportar bug para problemas do site e as opções de denúncia no conteúdo para situações envolvendo publicações ou usuários. Para outras dúvidas, use o formulário abaixo.']
 ];
 const container=document.getElementById('helpFaq'),search=document.getElementById('helpSearch'),form=document.getElementById('helpForm');if(!container)return;
 const normalize=v=>v.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
 function render(){const query=normalize(search.value.trim()),items=faq.filter(row=>normalize(row.join(' ')).includes(query));container.innerHTML=items.map(([category,question,answer])=>`<details class="help-question"><summary><span class="help-question-title">${escapeAttr(question)}</span> <small class="help-category">${escapeAttr(category)}</small></summary><p>${escapeAttr(answer)}</p></details>`).join('');document.getElementById('helpEmpty').hidden=!!items.length;}
 search.oninput=render;render();
 document.addEventListener('click',e=>{if(e.target.closest('[data-route="help"]')&&!form.elements.email.value)form.elements.email.value=state.user?.email||'';});
 form.onsubmit=async e=>{e.preventDefault();if(!requireLogin()||!form.reportValidity())return;const button=form.querySelector('[type="submit"]'),message=document.getElementById('helpMessage');button.disabled=true;message.textContent='Enviando dúvida…';try{const body=Object.fromEntries(new FormData(form));const result=await api('/api/help/questions',{method:'POST',body:JSON.stringify(body)});message.textContent=result.message+' Protocolo: '+result.id;form.elements.subject.value='';form.elements.message.value='';}catch(error){message.textContent=error.message;}finally{button.disabled=false;}};
})();
