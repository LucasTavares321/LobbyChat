const quizUi = {data:null,match:null,feedback:null,tab:'monthly',difficulty:'easy',busy:false,timer:null,userId:null,sequence:0,view:'catalog',filter:'all',search:''};
const quizLabels = {easy:'Fácil',medium:'Médio',hard:'Difícil'};
async function loadQuizPage() {
  const userId=state.user.id;
  if(quizUi.userId!==userId){quizUi.match=null;quizUi.feedback=null;quizUi.data=null;quizUi.userId=userId;quizUi.view='catalog';quizUi.search='';quizUi.filter='all';}
  const seq=++quizUi.sequence;
  clearInterval(quizUi.timer);clearTimeout(quizUi.dailyTimer);
  const root=byId('gamesRoot');
  if(!root)return;
  root.innerHTML='<p class="quiz-notice" role="status">Carregando seu lobby de jogos…</p>';
  try{
    const data=await api('/api/games/quiz');
    if(seq!==quizUi.sequence || !state.token || state.user.id!==userId)return;
    quizUi.data=data;
    if(Number.isFinite(data.me.lobbyPoints)){state.user.lobbyPoints=data.me.lobbyPoints;if(typeof persistCurrentSessionUser==='function')persistCurrentSessionUser();if(typeof renderStoreBalance==='function')renderStoreBalance();}
    quizUi.match=data.active || (quizUi.match?.finished?quizUi.match:null);
    if(data.active)quizUi.view='play';
    renderQuizPage();
  }catch(error){root.innerHTML=`<div class="quiz-panel"><p role="alert">${escapeAttr(error.message)}</p><button type="button" class="primary-button" id="quizRetry">Tentar novamente</button></div>`;byId('quizRetry').onclick=loadQuizPage;}
}
function renderQuizPlayer() {
  clearInterval(quizUi.timer);clearTimeout(quizUi.dailyTimer);
  const root=byId('gamesRoot'),d=quizUi.data;
  if(!root||!d)return;
  const m=quizUi.match;
  const slots=d.quizDay?.difficulties||{};
  const available=Object.keys(quizLabels).filter(id=>slots[id]?.available!==false);
  if(!available.includes(quizUi.difficulty))quizUi.difficulty=available[0]||'easy';
  root.innerHTML=`<div class="quiz-game-only"><button type="button" class="arcade-back" id="arcadeBack">← Voltar ao Lobby Arcade</button><section class="quiz-panel quiz-play" aria-labelledby="quizPlayTitle"><div id="quizPlay"></div></section></div>`;
  byId('arcadeBack').onclick=()=>{quizUi.view='catalog';renderQuizPage();};
  const play=byId('quizPlay');
  if(m && !m.finished){renderQuizQuestion(play,m);return;}
  play.innerHTML=`<p class="quiz-eyebrow">LOBBY ARCADE</p><h2 id="quizPlayTitle">Quiz Gamer</h2><p class="quiz-description">Tema de hoje: <strong>${escapeAttr(d.quizDay?.theme||'Quiz Gamer')}</strong>. Uma tentativa por dificuldade, renovada às 00h de Brasília. Ao iniciar, você tem até 20 minutos para concluir, sem ultrapassar a virada do dia.</p><fieldset class="quiz-difficulties"><legend>Escolha a dificuldade</legend>${Object.entries(quizLabels).map(([id,label])=>`<label><input type="radio" name="quizDifficulty" value="${id}" ${quizUi.difficulty===id&&available.includes(id)?'checked':''} ${slots[id]?.available===false?'disabled':''}><span><strong>${label}</strong><small>${slots[id]?.available===false?(slots[id].status==='completed'?`Concluído · ${slots[id].score} pts`:'Tentativa utilizada'):`${d.points[id]} pts por acerto`}</small></span></label>`).join('')}</fieldset><button type="button" id="quizStart" class="primary-button quiz-start" ${available.length?'':'disabled'}>${available.length?'Começar partida':'Volte amanhã · todas as tentativas utilizadas'} <span aria-hidden="true">→</span></button><p id="quizError" class="quiz-error" role="alert"></p>`;
  play.querySelectorAll('[name="quizDifficulty"]').forEach(r=>r.onchange=()=>quizUi.difficulty=r.value);
  byId('quizStart').onclick=async()=>{
    if(quizUi.busy)return;
    quizUi.busy=true;byId('quizStart').disabled=true;
    try{quizUi.match=await api('/api/games/quiz/start',{method:'POST',body:JSON.stringify({difficulty:quizUi.difficulty})});quizUi.feedback=null;renderQuizPage();}
    catch(error){byId('quizError').textContent=error.message;byId('quizStart').disabled=false;}
    finally{quizUi.busy=false;}
  };
}
function renderQuizPage(){
  if(quizUi.view==='play')renderQuizPlayer();else renderArcadeHub();
}
function renderQuizQuestion(play,m){
  const q=m.question;
  play.innerHTML=`<div class="quiz-question-meta"><span>${quizLabels[m.difficulty]} · ${escapeAttr(q.category)}</span><span id="quizTimer" role="timer" aria-label="Tempo restante"></span></div><progress class="quiz-question-progress" max="10" value="${m.index}" aria-label="Progresso da partida"></progress><p class="quiz-eyebrow">PERGUNTA ${m.index+1} DE 10 · ${m.score} PONTOS</p>${quizUi.feedback?`<p class="quiz-feedback ${quizUi.feedback.correct?'correct':''}" role="status">${quizUi.feedback.correct?`Acertou! +${quizUi.feedback.earned} pontos.`:`${quizUi.feedback.timedOut?'Tempo esgotado.':'Não foi dessa vez.'} Resposta anterior: ${escapeAttr(quizUi.feedback.answer)}`}</p>`:''}<h2 id="quizPlayTitle" tabindex="-1">${escapeAttr(q.text)}</h2><div class="quiz-answers">${q.options.map((o,i)=>`<button type="button" data-answer="${i}"><span>${String.fromCharCode(65+i)}</span>${escapeAttr(o)}</button>`).join('')}</div><p id="quizError" class="quiz-error" role="alert"></p><button type="button" id="quizSkip" class="quiz-text-button">Não sei, pular pergunta</button>`;
  const localDeadline=q.localDeadline ?? (q.localDeadline=Date.now()+Math.max(0,q.deadline-q.serverNow));
  async function answer(value){
    if(quizUi.busy)return;
    quizUi.busy=true;clearInterval(quizUi.timer);
    play.querySelectorAll('button').forEach(b=>b.disabled=true);
    try{
      const data=await api('/api/games/quiz/answer',{method:'POST',body:JSON.stringify({matchId:m.id,questionId:q.id,answer:value})});
      quizUi.match=data.match;quizUi.feedback=data.feedback;quizUi.busy=false;
      if(data.match.finished){
        quizUi.view='catalog';
        quizUi.feedback=null;
        await loadQuizPage();
        if(typeof showToast==='function')showToast(`Partida concluída! +${data.match.score} pontos · ${data.match.correct} de 10 acertos.${data.match.dailyReward?` Desafio diário concluído: +${data.match.dailyReward} LP!`:""}`);
      }else renderQuizPage();
    }catch(error){
      byId('quizError').textContent=error.message+' Volte ao Lobby Arcade e abra o quiz para retomar a partida.';
      play.querySelectorAll('button').forEach(b=>b.disabled=false);
    }finally{quizUi.busy=false;}
  }
  play.querySelectorAll('[data-answer]').forEach(b=>b.onclick=()=>answer(Number(b.dataset.answer)));
  byId('quizSkip').onclick=()=>answer(null);
  function tick(){
    if(!byId('gamesPage').classList.contains('active')||!state.token){clearInterval(quizUi.timer);return;}
    const remaining=Math.max(0,Math.ceil((localDeadline-Date.now())/1000));
    const timer=byId('quizTimer');if(timer)timer.textContent=`${remaining}s`;
    if(remaining===0 && !quizUi.busy)void answer(null);
  }
  quizUi.timer=setInterval(tick,250);tick();
  byId('quizPlayTitle').focus({preventScroll:true});
}
