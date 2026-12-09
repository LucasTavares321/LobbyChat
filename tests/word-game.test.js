const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { registerWordGame, answerFor, scoreGuess, ANSWERS, normalize } = require('../.staging-app/word-game');

async function fixture(t, clock = Date.parse('2026-11-11T12:00:00-03:00')) {
  const users = [{ id: 1 }, { id: 2 }], app = express();
  app.use(express.json());
  let saves = 0;
  registerWordGame(app, {
    saveData: () => { saves += 1; },
    requireAuth: (req, res, next) => { req.user = users.find((user) => user.id === Number(req.get('x-user'))); return req.user ? next() : res.sendStatus(401); },
    requireActiveUser: (_req, _res, next) => next(), now: () => clock
  });
  const server = app.listen(0, '127.0.0.1'); t.after(() => server.close());
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  async function request(method, category = 'game', user = 1, body) {
    const response = await fetch(`${base}/api/games/word/${category}`, { method, headers: { 'x-user': String(user), 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, data: await response.json() };
  }
  return { request, get saves() { return saves; } };
}

test('daily answer is stable per category and hidden until round finishes', async (t) => {
  const f = await fixture(t), first = await f.request('GET'), other = await f.request('GET', 'game', 2);
  assert.equal(first.data.answer, null);
  assert.equal(first.data.length, answerFor('game', first.data.day).length);
  assert.deepEqual(first.data.pattern.map((letter) => letter === '_' ? '_' : letter), [...answerFor('game', first.data.day)].map((letter) => letter === ' ' || letter === '-' ? letter : '_'));
  assert.equal(first.data.answer, other.data.answer);
  assert.notEqual(answerFor('game', first.data.day), answerFor('character', first.data.day));
});

test('letter scoring marks exact positions green, misplaced letters yellow, and absent letters gray', () => {
  assert.deepEqual(scoreGuess('MINECRAFT', 'MINECROFT'), ['correct','correct','correct','correct','correct','correct','absent','correct','correct']);
  assert.deepEqual(scoreGuess('HABBO', 'ABHZZ'), ['present','present','present','absent','absent']);
  assert.equal(normalize(answerFor('game', '2026-11-11')).length, 5);
  assert.ok(ANSWERS.game.some((name) => normalize(name).length === 5));
});

test('word length and duplicate guesses are checked; correct word ends the category round', async (t) => {
  const f = await fixture(t), answer = answerFor('game', '2026-11-11');
  assert.equal((await f.request('POST', 'game', 1, { guess: 'no' })).status, 400);
  const wrong = 'A'.repeat(answer.length) === answer ? 'B'.repeat(answer.length) : 'A'.repeat(answer.length);
  const result = await f.request('POST', 'game', 1, { guess: wrong });
  assert.equal(result.status, 200);
  assert.equal(result.data.correct, false);
  assert.equal((await f.request('POST', 'game', 1, { guess: wrong })).status, 409);
  const won = await f.request('POST', 'game', 1, { guess: answer });
  assert.equal(won.data.correct, true);
  assert.equal(won.data.game.status, 'won');
  assert.equal(won.data.game.answer, answer);
  assert.equal(f.saves, 2);
});

test('categories keep separate progress and are private by user', async (t) => {
  const f = await fixture(t), game = await f.request('GET', 'game'), character = await f.request('GET', 'character');
  assert.equal(game.data.guesses.length, 0);
  assert.equal(character.data.guesses.length, 0);
  const answer = answerFor('game', game.data.day), wrong = 'A'.repeat(answer.length) === answer ? 'B'.repeat(answer.length) : 'A'.repeat(answer.length);
  await f.request('POST', 'game', 1, { guess: wrong });
  assert.equal((await f.request('GET', 'character')).data.guesses.length, 0);
  assert.equal((await f.request('GET', 'game', 2)).data.guesses.length, 0);
});
