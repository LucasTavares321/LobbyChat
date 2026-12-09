const crypto = require('node:crypto');

const MAX_GUESSES = 5;
const GAMES = [
  { id: 'portal', appId: 400, name: 'Portal', aliases: ['portal'] },
  { id: 'left-4-dead-2', appId: 550, name: 'Left 4 Dead 2', aliases: ['left 4 dead 2', 'l4d2'] },
  { id: 'dota-2', appId: 570, name: 'Dota 2', aliases: ['dota 2', 'dota2'] },
  { id: 'counter-strike-2', appId: 730, name: 'Counter-Strike 2', aliases: ['counter strike 2', 'cs2', 'counter strike'] },
  { id: 'terraria', appId: 105600, name: 'Terraria', aliases: ['terraria'] },
  { id: 'the-witcher-3', appId: 292030, name: 'The Witcher 3: Wild Hunt', aliases: ['the witcher 3', 'witcher 3', 'the witcher 3 wild hunt'] },
  { id: 'hollow-knight', appId: 367520, name: 'Hollow Knight', aliases: ['hollow knight'] },
  { id: 'stardew-valley', appId: 413150, name: 'Stardew Valley', aliases: ['stardew valley'] },
  { id: 'celeste', appId: 504230, name: 'Celeste', aliases: ['celeste'] },
  { id: 'cuphead', appId: 268910, name: 'Cuphead', aliases: ['cuphead'] },
  { id: 'among-us', appId: 945360, name: 'Among Us', aliases: ['among us'] },
  { id: 'cyberpunk-2077', appId: 1091500, name: 'Cyberpunk 2077', aliases: ['cyberpunk 2077', 'cyberpunk'] },
  { id: 'baldurs-gate-3', appId: 1086940, name: "Baldur's Gate 3", aliases: ["baldur's gate 3", 'baldurs gate 3', 'bg3'] },
  { id: 'hades', appId: 1145360, name: 'Hades', aliases: ['hades'] },
  { id: 'red-dead-redemption-2', appId: 1174180, name: 'Red Dead Redemption 2', aliases: ['red dead redemption 2', 'rdr2'] },
  { id: 'elden-ring', appId: 1245620, name: 'Elden Ring', aliases: ['elden ring'] },
  { id: 'sekiro', appId: 814380, name: 'Sekiro: Shadows Die Twice', aliases: ['sekiro', 'sekiro shadows die twice'] },
  { id: 'resident-evil-4', appId: 2050650, name: 'Resident Evil 4', aliases: ['resident evil 4', 're4'] },
  { id: 'grand-theft-auto-v', appId: 271590, name: 'Grand Theft Auto V', aliases: ['grand theft auto v', 'gta v', 'gta 5'] },
  { id: 'slay-the-spire', appId: 646570, name: 'Slay the Spire', aliases: ['slay the spire'] }
];

function normalizeGuess(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function dateKey(now) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now));
}

function dailyGame(day, games = GAMES) {
  const hash = crypto.createHash('sha256').update(`lobbychat-cover-guess:${day}`).digest();
  return games[hash.readUInt32BE(0) % games.length];
}

function coverSettings(db) {
  const stored = db?.arcadeConfig?.coverGuess || {};
  return { maxGuesses: Number.isInteger(stored.maxGuesses) ? stored.maxGuesses : MAX_GUESSES,
    games: Array.isArray(stored.games) && stored.games.length ? stored.games : GAMES,
    dailyGames: stored.dailyGames && typeof stored.dailyGames === 'object' ? stored.dailyGames : {} };
}

function publicState(user, now, db) {
  const day = dateKey(now);
  const config = coverSettings(db);
  user.coverGuess ||= {};
  const session = user.coverGuess[day] ||= { guesses: [], status: 'playing' };
  const game = config.dailyGames[day] || dailyGame(day, config.games);
  const revealedCount = session.status === 'playing' ? Math.min(4, session.guesses.length) : 4;
  return {
    day,
    coverUrl: `https://cdn.akamai.steamstatic.com/steam/apps/${game.appId}/library_600x900_2x.jpg`,
    coverFallbackUrl: `https://cdn.akamai.steamstatic.com/steam/apps/${game.appId}/header.jpg`,
    guesses: session.guesses.map((item) => typeof item === 'string' ? item : item.name),
    guessesUsed: session.guesses.length,
    maxGuesses: config.maxGuesses,
    choices: [...config.games, ...(!config.games.some((item) => item.id === game.id) ? [game] : [])].map(({ id, name }) => ({ id, name })),
    revealedCount,
    status: session.status,
    answer: session.status === 'playing' ? null : game.name,
    won: session.status === 'won'
  };
}

function registerCoverGuess(app, { getDb, saveData, requireAuth, requireActiveUser, now = () => Date.now() }) {
  app.get('/api/games/cover-guess', requireAuth, (req, res) => {
    res.json(publicState(req.user, now(), getDb()));
  });
  app.post('/api/games/cover-guess', requireAuth, requireActiveUser, (req, res) => {
    const db = getDb();
    const config = coverSettings(db);
    const day = dateKey(now());
    req.user.coverGuess ||= {};
    const session = req.user.coverGuess[day] ||= { guesses: [], status: 'playing' };
    if (session.guesses.length >= config.maxGuesses) session.status = 'lost';
    if (session.status !== 'playing') return res.status(409).json({ message: 'O desafio de hoje já terminou.', game: publicState(req.user, now(), db) });
    const guessId = String(req.body.gameId || '');
    const dailyAnswer = config.dailyGames[day] || dailyGame(day, config.games);
    const selectedGame = [...config.games, ...(!config.games.some((item) => item.id === dailyAnswer.id) ? [dailyAnswer] : [])].find((item) => item.id === guessId);
    if (!selectedGame) return res.status(400).json({ message: 'Escolha um jogo da lista.' });
    if (session.guesses.some((item) => (typeof item === 'string' ? normalizeGuess(item) : item.id) === selectedGame.id)) return res.status(409).json({ message: 'Você já tentou esse jogo.', game: publicState(req.user, now(), db) });
    const game = config.dailyGames[day] || dailyGame(day, config.games);
    const correct = selectedGame.id === game.id;
    session.guesses.push({ id: selectedGame.id, name: selectedGame.name });
    if (correct) session.status = 'won';
    else if (session.guesses.length >= config.maxGuesses) session.status = 'lost';
    saveData();
    res.json({ correct, game: publicState(req.user, now(), db) });
  });
}

module.exports = { GAMES, MAX_GUESSES, normalizeGuess, dateKey, dailyGame, publicState, coverSettings, registerCoverGuess };
