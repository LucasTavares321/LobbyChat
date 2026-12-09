let onboardingDialog;
async function openOnboarding() {
  if (onboardingDialog?.open) return;
  const dialog = document.createElement('dialog');
  onboardingDialog?.remove();
  onboardingDialog = dialog;
  dialog.className = 'onboarding-dialog';
  dialog.setAttribute('aria-labelledby', 'onboardingTitle');
  dialog.innerHTML = '<div class="onboarding-card"><p id="onboardingStatus" role="status">Preparando seu lobby…</p><button type="button" id="onboardingLater">Continuar depois</button></div>';
  document.body.append(dialog);
  dialog.showModal();
  let step = 0, busy = false;
  const games = new Set(state.user.games || []);
  const platforms = new Set(state.user.gamingPlatforms || []);
  const communities = new Set();
  let options;
  const titles = ['Quais jogos são a sua cara?', 'Onde você joga?', 'Encontre sua galera'];
  const descriptions = ['Escolha até 5 favoritos. O primeiro será seu jogo principal.', 'Pode escolher mais de uma plataforma.', 'Entre em até 6 comunidades. Esta etapa é opcional.'];
  function close() { if (!busy) { dialog.close(); dialog.remove(); } }
  dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
  dialog.querySelector('#onboardingLater').onclick = close;
  function render() {
    const recommended = [...options.communities].sort((a,b) => Number(games.has(b.game)) - Number(games.has(a.game)) || b.membersCount - a.membersCount).slice(0,12);
    const values = step === 0 ? options.games : step === 1 ? options.platforms : recommended;
    const selected = step === 0 ? games : step === 1 ? platforms : communities;
    dialog.innerHTML = `<form class="onboarding-card"><div class="onboarding-top"><span>SEU PRIMEIRO LOBBY</span><button type="button" data-later>Continuar depois</button></div><ol class="onboarding-progress" aria-label="Etapas">${['Jogos','Plataformas','Comunidades'].map((label,i) => `<li ${i === step ? 'aria-current="step"' : ''} class="${i <= step ? 'reached' : ''}">${i+1}. ${label}</li>`).join('')}</ol><p class="onboarding-kicker">PASSO ${step+1} DE 3</p><h1 id="onboardingTitle" tabindex="-1">${titles[step]}</h1><p class="onboarding-description">${descriptions[step]}</p><div class="onboarding-options"></div><p class="onboarding-error" role="alert"></p><div class="onboarding-actions"><button type="button" data-back ${step === 0 ? 'hidden' : ''}>Voltar</button><button type="submit" class="primary-button">${step === 2 ? 'Entrar no meu lobby' : 'Continuar'}</button></div></form>`;
    const container = dialog.querySelector('.onboarding-options');
    for (const value of values) {
      const id = step === 2 ? value.id : value;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'onboarding-option';
      button.setAttribute('aria-pressed', String(selected.has(id)));
      const title = document.createElement('strong');
      title.textContent = step === 2 ? value.name : value;
      button.append(title);
      if (step === 2) {
        const detail = document.createElement('small');
        detail.textContent = `${value.game || 'Todos os jogos'} · ${value.membersCount} membros${value.joined ? ' · Você já participa' : ''}`;
        button.append(detail);
        button.disabled = value.joined;
      }
      button.onclick = () => {
        const max = step === 0 ? 5 : step === 1 ? 5 : 6;
        const error = dialog.querySelector('.onboarding-error');
        error.textContent = '';
        if (selected.has(id)) selected.delete(id);
        else if (selected.size < max) selected.add(id);
        else { error.textContent = `Escolha no máximo ${max} opções.`; return; }
        button.setAttribute('aria-pressed', String(selected.has(id)));
      };
      container.append(button);
    }
    if (!values.length) container.textContent = 'Novas comunidades vão aparecer aqui. Você pode continuar e explorar depois.';
    dialog.querySelector('[data-later]').onclick = close;
    dialog.querySelector('[data-back]').onclick = () => { step--; render(); };
    dialog.querySelector('form').onsubmit = async event => {
      event.preventDefault();
      if (busy) return;
      if ((step === 0 && !games.size) || (step === 1 && !platforms.size)) {
        dialog.querySelector('.onboarding-error').textContent = 'Escolha pelo menos uma opção para continuar.';
        return;
      }
      if (step < 2) { step++; render(); return; }
      busy = true;
      dialog.querySelectorAll('button').forEach(button => button.disabled = true);
      const submit = dialog.querySelector('[type="submit"]');
      submit.textContent = 'Salvando seu lobby…';
      try {
        const data = await api('/api/me/onboarding', { method: 'POST', body: JSON.stringify({games:[...games], platforms:[...platforms], communityIds:[...communities]}) });
        state.user = data.user;
        busy = false;
        close();
        await loadAppData();
        setRoute('feed');
        showToast('Seu lobby está pronto. Boas partidas!');
      } catch (error) {
        busy = false;
        render();
        dialog.querySelector('.onboarding-error').textContent = error.message;
      }
    };
    dialog.querySelector('h1').focus();
  }
  try { options = await api('/api/me/onboarding'); if (dialog.open) render(); }
  catch (error) { dialog.querySelector('#onboardingStatus').textContent = error.message; }
}
