const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { registerCoverGuess, dateKey, dailyGame, GAMES } = require('../.staging-app/cover-guess');

async function fixture(t, clock = Date.parse('2026-10-20T12:00:00-03:00')) {
  const users = [{ id: 1, name: 'Alice' }, { id: 2, name: 'Bob' }];
  const db = { users };
  let saves = 0;
  const app = express();
  app.use(express.json());
  registerCoverGuess(app, {
    getDb: () => db,
    saveData: () => { saves += 1; },
    requireAuth: (req, res, next) => {
      req.user = users.find((user) => user.id === Number(req.get('x-user')));
      return req.user ? next() : res.sendStatus(401);
    },
    requireActiveUser: (_req, _res, next) => next(),
    now: () => clock
  });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  async function request(method, userId = 1, body = undefined) {
    const response = await fetch(`${base}/api/games/cover-guess`, {
      method,
      headers: { 'x-user': String(userId), 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    return { status: response.status, data: await response.json() };
  }
  return { request, db, get saves() { return saves; } };
}

test('daily cover is stable in Brasilia and the public challenge state hides the answer', async (t) => {
  const f = await fixture(t);
  const first = await f.request('GET', 1);
  const second = await f.request('GET', 2);
  assert.equal(first.status, 200);
  assert.equal(first.data.day, dateKey(Date.parse('2026-10-20T12:00:00-03:00')));
  assert.equal(first.data.coverUrl, second.data.coverUrl);
  assert.equal(first.data.answer, null);
  assert.equal(first.data.choices.some((choice) => choice.name === dailyGame(first.data.day).name), true);
  assert.equal(first.data.answer, null);
  assert.equal(first.data.maxGuesses, 5);
  assert.match(first.data.coverUrl, /steamstatic\.com\/steam\/apps\/\d+\/library_600x900_2x\.jpg$/);
});

test('only catalog games can be selected; duplicate picks are rejected and the fifth miss closes the round', async (t) => {
  const f = await fixture(t);
  const { day } = (await f.request('GET')).data;
  const answer = dailyGame(day).name;
  const wrongGames = GAMES.filter((game) => game.name !== answer).slice(0, 5);
  assert.equal((await f.request('POST', 1, { gameId: 'not-in-catalog' })).status, 400);
  const first = await f.request('POST', 1, { gameId: wrongGames[0].id });
  assert.equal(first.status, 200);
  assert.equal(first.data.correct, false);
  assert.equal(first.data.game.guessesUsed, 1);
  assert.equal(first.data.game.revealedCount, 1);
  const duplicate = await f.request('POST', 1, { gameId: wrongGames[0].id });
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.data.game.guessesUsed, 1);
  for (let i = 2; i <= 5; i++) {
    const response = await f.request('POST', 1, { gameId: wrongGames[i - 1].id });
    assert.equal(response.status, 200);
  }
  const final = await f.request('GET');
  assert.equal(final.data.status, 'lost');
  assert.equal(final.data.answer, answer);
  assert.equal(final.data.revealedCount, 4);
  assert.equal((await f.request('POST', 1, { gameId: GAMES.find((game) => game.name === answer).id })).status, 409);
  assert.equal(f.saves, 5);
});

test('a normalized correct answer wins; attempts are private to each user', async (t) => {
  const f = await fixture(t);
  const game = dailyGame((await f.request('GET', 1)).data.day);
  const won = await f.request('POST', 1, { gameId: game.id });
  assert.equal(won.status, 200);
  assert.equal(won.data.correct, true);
  assert.equal(won.data.game.status, 'won');
  assert.equal(won.data.game.answer, game.name);
  const otherUser = await f.request('GET', 2);
  assert.equal(otherUser.data.status, 'playing');
  assert.equal(otherUser.data.guessesUsed, 0);
});
