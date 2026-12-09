const crypto = require('node:crypto');
const cover = require('./cover-guess');
const word = require('./word-game');

function slug(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48);
}

function parseGames(lines) {
  if (!Array.isArray(lines) || lines.length < 2 || lines.length > 200) throw Error('Mantenha pelo menos 2 jogos no catálogo de capas.');
  const games = lines.map((line) => {
    const [rawId, rawAppId, rawName, rawAliases = ''] = String(line).split('|').map((part) => part.trim());
    const name = rawName || '';
    const id = slug(rawId || name);
    const appId = Number(rawAppId);
    if (!id || !/^[a-z0-9-]{2,48}$/.test(id) || !Number.isSafeInteger(appId) || appId < 1 || !name || name.length > 80) throw Error('Cada jogo deve seguir: id | Steam App ID | nome | sinônimos separados por vírgula.');
    const aliases = [...new Set(rawAliases.split(',').map((alias) => alias.trim()).filter(Boolean))];
    if (aliases.length > 20 || aliases.some((alias) => alias.length > 80)) throw Error(`Revise os sinônimos de ${name}.`);
    return { id, appId, name, aliases };
  });
  if (new Set(games.map((game) => game.id)).size !== games.length || new Set(games.map((game) => game.appId)).size !== games.length) throw Error('IDs e Steam App IDs precisam ser únicos.');
  return games;
}

function parseAnswers(value, label) {
  const answers = [...new Set(String(value || '').split(/\r?\n/).map((item) => item.trim().toLocaleUpperCase('pt-BR')).filter(Boolean))];
  if (answers.length < 5 || answers.length > 500) throw Error(`${label}: mantenha de 5 a 500 respostas, uma por linha.`);
  if (answers.some((answer) => word.normalize(answer).length < 2 || word.normalize(answer).length > 24 || !/^[A-Z0-9À-ÿ '-]+$/i.test(answer))) throw Error(`${label}: cada resposta deve ter de 2 a 24 letras/números; espaços, hífen e apóstrofo são permitidos.`);
  return answers;
}

function registerLobbyArcadeAdmin(app, { getDb, saveData, requireAuth, requireAdmin, now = () => Date.now() }) {
  const guard = [requireAuth, requireAdmin];
  app.get('/api/admin/lobby-arcade', ...guard, (req, res) => {
    const db = getDb(), coverDefaults = cover.coverSettings(db), wordDefaults = word.wordSettings(db);
    res.json({
      coverGuess: { maxGuesses: coverDefaults.maxGuesses, games: coverDefaults.games },
      wordGame: { maxGuesses: wordDefaults.maxGuesses, hintIncrement: wordDefaults.hintIncrement, answers: wordDefaults.answers }
    });
  });

  app.put('/api/admin/lobby-arcade', ...guard, (req, res) => {
    try {
      const body = req.body || {}, coverGuess = body.coverGuess || {}, wordGame = body.wordGame || {};
      const coverAttempts = Number(coverGuess.maxGuesses), wordAttempts = Number(wordGame.maxGuesses), hintIncrement = Number(wordGame.hintIncrement);
      if (!Number.isInteger(coverAttempts) || coverAttempts < 1 || coverAttempts > 10) throw Error('Adivinhe a capa: escolha de 1 a 10 tentativas.');
      if (!Number.isInteger(wordAttempts) || wordAttempts < 1 || wordAttempts > 10) throw Error('Termo Gamer: escolha de 1 a 10 tentativas.');
      if (!Number.isInteger(hintIncrement) || hintIncrement < 0 || hintIncrement > 100000) throw Error('O acréscimo do custo das dicas deve ficar entre 0 e 100.000 LobbyPoints.');
      const games = parseGames(coverGuess.games);
      const answers = {
        game: parseAnswers(wordGame.answers?.game, 'Palavras de jogos'),
        character: parseAnswers(wordGame.answers?.character, 'Personagens')
      };
      const db = getDb();
      db.arcadeConfig ||= {};
      const oldCover = cover.coverSettings(db), oldWord = word.wordSettings(db);
      const coverDay = cover.dateKey(now()), wordDay = word.dayKey(now());
      const dailyGames = { ...oldCover.dailyGames };
      if (!dailyGames[coverDay]) {
        const digest = crypto.createHash('sha256').update(`lobbychat-cover-guess:${coverDay}`).digest();
        dailyGames[coverDay] = oldCover.games[digest.readUInt32BE(0) % oldCover.games.length];
      }
      const dailyAnswers = { ...oldWord.dailyAnswers };
      for (const category of ['game', 'character']) {
        const key = `${wordDay}:${category}`;
        if (!dailyAnswers[key]) {
          const pool = oldWord.answers[category] || word.ANSWERS[category];
          const digest = crypto.createHash('sha256').update(`lobbychat-word:${category}:${wordDay}`).digest();
          dailyAnswers[key] = pool[digest.readUInt32BE(0) % pool.length];
        }
      }
      db.arcadeConfig.coverGuess = { maxGuesses: coverAttempts, games, dailyGames };
      db.arcadeConfig.wordGame = { maxGuesses: wordAttempts, hintIncrement, answers, dailyAnswers };
      saveData();
      res.json({ ok: true, coverGuess: { maxGuesses: coverAttempts, games }, wordGame: { maxGuesses: wordAttempts, hintIncrement, answers } });
    } catch (error) {
      res.status(400).json({ message: error.message || 'Não foi possível salvar as configurações do LobbyArcade.' });
    }
  });
}

module.exports = { registerLobbyArcadeAdmin };
