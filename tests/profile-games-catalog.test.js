const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PROFILE_GAMES, normalizeProfileGames } = require('../.staging-app/profile-games-catalog');

test('profile game catalog has many unique current/popular options', () => {
  assert.ok(PROFILE_GAMES.length >= 30);
  assert.equal(new Set(PROFILE_GAMES).size, PROFILE_GAMES.length);
  for (const name of ['Counter-Strike 2', 'Fortnite', 'Marvel Rivals', 'Valorant', 'Minecraft']) {
    assert.ok(PROFILE_GAMES.includes(name));
  }
});

test('profile favorites accept up to five catalog choices and an existing legacy favorite', () => {
  const selected = ['Valorant', 'Counter-Strike 2', 'Fortnite', 'Minecraft', 'Roblox'];
  assert.deepEqual(normalizeProfileGames(selected), selected);
  assert.deepEqual(normalizeProfileGames(['Old favorite'], ['Old favorite']), ['Old favorite']);
  assert.deepEqual(normalizeProfileGames([]), []);
});

test('profile favorites reject more than five, duplicates, non-catalog additions, and malformed payloads', () => {
  assert.equal(normalizeProfileGames([...PROFILE_GAMES.slice(0, 6)]), null);
  assert.equal(normalizeProfileGames(['Valorant', 'Valorant']), null);
  assert.equal(normalizeProfileGames(['Invented game']), null);
  assert.equal(normalizeProfileGames('Valorant'), null);
  assert.equal(normalizeProfileGames([null]), null);
});
