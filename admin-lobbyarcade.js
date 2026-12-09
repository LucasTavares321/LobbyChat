(() => {
  const tabs = [...document.querySelectorAll('[data-lobbyarcade-tab]')];
  const panels = [...document.querySelectorAll('[data-lobbyarcade-panel]')];
  if (!tabs.length || !panels.length) return;

  let config = null;
  let loading = null;
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  const request = (path, options = {}) => window.api(path, options);

  function activate(name) {
    tabs.forEach((tab) => tab.classList.toggle('active', tab.dataset.lobbyarcadeTab === name));
    panels.forEach((panel) => panel.classList.toggle('active', panel.dataset.lobbyarcadePanel === name));
    if (name === 'cover' || name === 'word') void loadSettings(name);
  }

  async function loadSettings(which) {
    if (!config) {
      if (!loading) loading = request('/api/admin/lobby-arcade').then((value) => { config = value; }).finally(() => { loading = null; });
      const root = document.getElementById(which === 'cover' ? 'adminCoverGuessRoot' : 'adminWordGameRoot');
      if (root) root.innerHTML = '<p class="admin-arcade-status" role="status">Carregando configurações…</p>';
      try { await loading; } catch (error) { if (root) root.innerHTML = `<p class="admin-arcade-status error" role="alert">${esc(error.message)}</p>`; return; }
    }
    if (which === 'cover') renderCover();
    else renderWord();
  }

  function renderCover(status = '') {
    const root = document.getElementById('adminCoverGuessRoot');
    if (!root || !config) return;
    const cover = config.coverGuess;
    const lines = cover.games.map((game) => `${game.id} | ${game.appId} | ${game.name} | ${(game.aliases || []).join(', ')}`).join('\n');
    root.innerHTML = `<p class="admin-arcade-intro">Ajuste o número de tentativas e o catálogo de capas usado no sorteio diário. O desafio já iniciado hoje continua usando a capa anterior.</p>
      <form class="admin-card admin-arcade-form" data-arcade-form="cover">
        <label>Máximo de tentativas<input name="maxGuesses" type="number" min="1" max="10" step="1" value="${cover.maxGuesses}" required></label>
        <label>Jogos do catálogo <small>Um por linha: id | Steam App ID | nome | sinônimos separados por vírgula</small><textarea name="games" rows="14" spellcheck="false" required>${esc(lines)}</textarea></label>
        <p class="admin-arcade-status" role="status" aria-live="polite">${esc(status)}</p>
        <button class="primary-button" type="submit">Salvar configurações da capa</button>
      </form>`;
  }

  function renderWord(status = '') {
    const root = document.getElementById('adminWordGameRoot');
    if (!root || !config) return;
    const gameAnswers = config.wordGame.answers.game.join('\n');
    const characterAnswers = config.wordGame.answers.character.join('\n');
    root.innerHTML = `<p class="admin-arcade-intro">Configure o tamanho das partidas, o banco de palavras por categoria e o custo progressivo das dicas. A primeira dica continua grátis; as próximas custam o acréscimo definido por uso.</p>
      <form class="admin-card admin-arcade-form" data-arcade-form="word">
        <div class="admin-arcade-inline-fields">
          <label>Máximo de tentativas<input name="maxGuesses" type="number" min="1" max="10" step="1" value="${config.wordGame.maxGuesses}" required></label>
          <label>Acréscimo por dica · LobbyPoints<input name="hintIncrement" type="number" min="0" max="100000" step="1" value="${config.wordGame.hintIncrement}" required></label>
        </div>
        <div class="admin-arcade-inline-fields admin-arcade-answer-fields">
          <label>Respostas · Jogos <small>De 5 a 500 respostas, uma por linha</small><textarea name="gameAnswers" rows="16" spellcheck="false" required>${esc(gameAnswers)}</textarea></label>
          <label>Respostas · Personagens <small>De 5 a 500 respostas, uma por linha</small><textarea name="characterAnswers" rows="16" spellcheck="false" required>${esc(characterAnswers)}</textarea></label>
        </div>
        <p class="admin-arcade-status" role="status" aria-live="polite">${esc(status)}</p>
        <button class="primary-button" type="submit">Salvar configurações do Termo</button>
      </form>`;
  }

  document.addEventListener('click', (event) => {
    if (event.target.closest('[data-admin-section-link="arcade"]')) {
      const current = tabs.find((tab) => tab.classList.contains('active'))?.dataset.lobbyarcadeTab || 'quiz';
      activate(current);
      return;
    }
    const tab = event.target.closest('[data-lobbyarcade-tab]');
    if (tab) activate(tab.dataset.lobbyarcadeTab);
  });

  document.addEventListener('submit', async (event) => {
    const form = event.target.closest('[data-arcade-form]');
    if (!form) return;
    event.preventDefault();
    const button = form.querySelector('[type="submit"]'), status = form.querySelector('.admin-arcade-status');
    const fields = new FormData(form);
    const next = JSON.parse(JSON.stringify(config));
    if (form.dataset.arcadeForm === 'cover') {
      next.coverGuess.maxGuesses = Number(fields.get('maxGuesses'));
      next.coverGuess.games = String(fields.get('games') || '').split(/\r?\n/).filter((line) => line.trim()).map((line) => {
        const [id, appId, name, aliases = ''] = line.split('|').map((part) => part.trim());
        return { id, appId: Number(appId), name, aliases: aliases.split(',').map((alias) => alias.trim()).filter(Boolean) };
      });
    } else {
      next.wordGame.maxGuesses = Number(fields.get('maxGuesses'));
      next.wordGame.hintIncrement = Number(fields.get('hintIncrement'));
      next.wordGame.answers = { game: String(fields.get('gameAnswers') || '').split(/\r?\n/), character: String(fields.get('characterAnswers') || '').split(/\r?\n/) };
    }
    button.disabled = true;
    status.textContent = 'Salvando…';
    try {
      config = await request('/api/admin/lobby-arcade', { method: 'PUT', body: JSON.stringify(next) });
      if (form.dataset.arcadeForm === 'cover') renderCover('Configurações salvas.');
      else renderWord('Configurações salvas.');
    } catch (error) {
      status.textContent = error.message;
      status.classList.add('error');
      button.disabled = false;
    }
  });
})();
