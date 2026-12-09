const crypto = require('node:crypto');

const MAX_GUESSES = 6;
const ANSWERS = {
  game: ['MINECRAFT', 'TERRARIA', 'CELESTE', 'CUPHEAD', 'HADES', 'PORTAL', 'VALORANT', 'OVERWATCH', 'STARDEW VALLEY', 'HOLLOW KNIGHT', 'CYBERPUNK', 'FORTNITE', 'UNDERTALE', 'DOOM', 'SEKIRO'],
  character: ['KRATOS', 'ZELDA', 'LARA CROFT', 'SONIC', 'KIRBY', 'SAMUS', 'SEPHIROTH', 'CORTANA', 'PAC-MAN', 'CLOUD', 'GERALT', 'YOSHI', 'LUIGI', 'JOEL', 'ELLIE', 'ARTHAS']
};
// Remove an accidental duplicate/case variant while preserving display forms.
ANSWERS.game = [...new Set(ANSWERS.game.map((name) => name.toUpperCase()))];
ANSWERS.character = [...new Set(ANSWERS.character.map((name) => name.toUpperCase()))];
const CATEGORIES = Object.keys(ANSWERS);

function dayKey(time) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(time));
}

function normalize(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleUpperCase('pt-BR').replace(/[^A-Z0-9]/g, '');
}

function answerFor(category, day) {
  const pool = ANSWERS[category];
  const hash = crypto.createHash('sha256').update(`lobbychat-word:${category}:${day}`).digest();
  return pool[hash.readUInt32BE(0) % pool.length];
}

function wordSettings(db) {
  const stored = db?.arcadeConfig?.wordGame || {};
  return { maxGuesses: Number.isInteger(stored.maxGuesses) ? stored.maxGuesses : MAX_GUESSES,
    hintIncrement: Number.isInteger(stored.hintIncrement) ? stored.hintIncrement : 50,
    answers: stored.answers && typeof stored.answers === 'object' ? stored.answers : ANSWERS,
    dailyAnswers: stored.dailyAnswers && typeof stored.dailyAnswers === 'object' ? stored.dailyAnswers : {} };
}

function scoreGuess(answer, guess) {
  const target = normalize(answer), attempt = normalize(guess), remaining = {};
  const marks = Array.from(attempt, () => 'absent');
  for (let index = 0; index < target.length; index += 1) {
    if (attempt[index] === target[index]) marks[index] = 'correct';
    else remaining[target[index]] = (remaining[target[index]] || 0) + 1;
  }
  for (let index = 0; index < attempt.length; index += 1) {
    if (marks[index] === 'correct') continue;
    if (remaining[attempt[index]] > 0) { marks[index] = 'present'; remaining[attempt[index]] -= 1; }
  }
  return marks;
}

function publicState(user, category, time, db) {
  const day = dayKey(time);
  const config = wordSettings(db), pool = config.answers[category] || ANSWERS[category];
  user.wordGuess ||= {};
  user.wordGuess[day] ||= {};
  const session = user.wordGuess[day][category] ||= { guesses: [], marks: [], status: 'playing' };
  const hash = crypto.createHash('sha256').update(`lobbychat-word:${category}:${day}`).digest();
  const answer = config.dailyAnswers[`${day}:${category}`] || pool[hash.readUInt32BE(0) % pool.length];
  const clean = (value) => [...String(value)].filter((character) => /[A-Z0-9]/i.test(character)).join('');
  session.revealedPositions ||= [];
  const answerLetters = [...normalize(answer)];
  const revealedLetters = Object.fromEntries(session.revealedPositions.map((index) => [index, answerLetters[index]]));
  return { day, category, maxGuesses: config.maxGuesses, guesses: [...session.guesses], marks: [...(session.marks || [])], status: session.status,
    answer: session.status === 'playing' ? null : answer,
    won: session.status === 'won', length: clean(answer).length,
    hintCount: Number(session.hintCount || 0), nextHintCost: Number(session.hintCount || 0) * config.hintIncrement,
    revealedPositions: [...session.revealedPositions], revealedLetters,
    pattern: [...answer].map((letter) => /[A-Z0-9]/i.test(letter) ? (session.status === 'won' ? letter : '_') : letter) };
}

function registerWordGame(app, { getDb, saveData, requireAuth, requireActiveUser, now = () => Date.now() }) {
  app.get('/api/games/word/:category', requireAuth, (req, res) => {
    if (!CATEGORIES.includes(req.params.category)) return res.status(404).json({ message: 'Categoria não encontrada.' });
    res.json(publicState(req.user, req.params.category, now(), getDb()));
  });
  app.post('/api/games/word/:category', requireAuth, requireActiveUser, (req, res) => {
    const { category } = req.params;
    if (!CATEGORIES.includes(category)) return res.status(404).json({ message: 'Categoria não encontrada.' });
    const rawGuess = String(req.body?.guess || '').trim();
    const guess = normalize(rawGuess);
    if (!guess || guess.length > 24 || /[^A-Z0-9]/.test(guess)) return res.status(400).json({ message: 'Digite uma palavra válida.' });
    const time = now(), day = dayKey(time), config = wordSettings(getDb()), pool = config.answers[category] || ANSWERS[category];
    const hash = crypto.createHash('sha256').update(`lobbychat-word:${category}:${day}`).digest();
    const answer = config.dailyAnswers[`${day}:${category}`] || pool[hash.readUInt32BE(0) % pool.length];
    req.user.wordGuess ||= {};
    req.user.wordGuess[day] ||= {};
    const session = req.user.wordGuess[day][category] ||= { guesses: [], marks: [], status: 'playing' };
    if (session.guesses.length >= config.maxGuesses) session.status = 'lost';
    if (session.status !== 'playing') return res.status(409).json({ message: 'Esta partida já terminou.', game: publicState(req.user, category, time, getDb()) });
    if (normalize(answer).length !== [...guess].length) return res.status(400).json({ message: 'A palavra precisa ter o número certo de letras.' });
    if ((session.revealedPositions || []).some((index) => guess[index] !== normalize(answer)[index])) return res.status(400).json({ message: 'Mantenha as letras reveladas pela dica nas posições corretas.' });
    if (session.guesses.includes(guess)) return res.status(409).json({ message: 'Você já tentou essa palavra.', game: publicState(req.user, category, time, getDb()) });
    const correct = guess === normalize(answer);
    const marks = scoreGuess(answer, guess);
    session.guesses.push(guess);
    session.marks ||= [];
    session.marks.push(marks);
    if (correct) session.status = 'won';
    else if (session.guesses.length >= config.maxGuesses) session.status = 'lost';
    saveData();
    res.json({ correct, marks, game: publicState(req.user, category, time, getDb()) });
  });
  app.post('/api/games/word/:category/hint', requireAuth, requireActiveUser, (req, res) => {
    const { category } = req.params;
    if (!CATEGORIES.includes(category)) return res.status(404).json({ message: 'Categoria não encontrada.' });
    const time = now(), day = dayKey(time), config = wordSettings(getDb()), pool = config.answers[category] || ANSWERS[category];
    const hash = crypto.createHash('sha256').update(`lobbychat-word:${category}:${day}`).digest();
    const answer = normalize(config.dailyAnswers[`${day}:${category}`] || pool[hash.readUInt32BE(0) % pool.length]);
    req.user.wordGuess ||= {};
    req.user.wordGuess[day] ||= {};
    const session = req.user.wordGuess[day][category] ||= { guesses: [], marks: [], status: 'playing' };
    if (session.guesses.length >= config.maxGuesses) session.status = 'lost';
    if (session.status !== 'playing') return res.status(409).json({ message: 'A partida já terminou; não há dicas disponíveis.', game: publicState(req.user, category, time, getDb()) });
    session.revealedPositions ||= [];
    const position = [...answer].findIndex((letter, index) => /[A-Z0-9]/.test(letter) && !session.revealedPositions.includes(index));
    if (position < 0) return res.status(409).json({ message: 'Todas as letras já foram reveladas.', game: publicState(req.user, category, time, getDb()) });
    const cost = Number(session.hintCount || 0) * config.hintIncrement;
    const balance = Math.max(0, Math.floor(Number(req.user.lobbyPoints || 0)));
    if (balance < cost) return res.status(400).json({ message: `Você precisa de ${cost} LobbyPoints para usar esta dica. Seu saldo é ${balance} LP.` });
    req.user.lobbyPoints = balance - cost;
    session.hintCount = Number(session.hintCount || 0) + 1;
    session.revealedPositions.push(position);
    saveData();
    res.json({ game: publicState(req.user, category, time, getDb()), lobbyPoints: req.user.lobbyPoints, revealedPosition: position });
  });
}

module.exports = { ANSWERS, MAX_GUESSES, dayKey, normalize, answerFor, scoreGuess, publicState, wordSettings, registerWordGame };
