const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { registerPrivateGroupChat } = require('../.staging-app/private-group-chat');

async function fixture(t) {
  const users = [
    { id: 1, name: 'Alice', slug: 'alice' },
    { id: 2, name: 'Bob', slug: 'bob' },
    { id: 3, name: 'Carol', slug: 'carol' },
    { id: 4, name: 'Mallory', slug: 'mallory' }
  ];
  const db = { users, friends: {}, conversations: {}, privateGroups: {}, notifications: {} };
  const friends = {
    1: [{ id: 'user-2', userId: 2 }, { id: 'user-3', userId: 3 }],
    2: [{ id: 'user-1', userId: 1 }, { id: 'user-3', userId: 3 }],
    3: [{ id: 'user-1', userId: 1 }, { id: 'user-2', userId: 2 }],
    4: []
  };
  const emitted = [];
  let saves = 0;
  const app = express();
  app.use(express.json());
  const findFriendById = (userId, friendId) => friends[userId]?.find((friend) => friend.id === friendId);
  const friendIdForUser = (userId) => `user-${userId}`;
  const io = { to: (room) => ({ emit: (event, data) => emitted.push({ room, event, data }) }) };
  registerPrivateGroupChat(app, {
    getDb: () => db,
    saveData: () => { saves += 1; },
    requireAuth: (req, res, next) => {
      req.user = users.find((user) => user.id === Number(req.get('x-user')));
      return req.user ? next() : res.sendStatus(401);
    },
    requireActiveUser: (_req, _res, next) => next(),
    findFriendById,
    friendIdForUser,
    userSummary: (user) => ({ id: user.id, name: user.name, slug: user.slug }),
    chatEmojiForUser: (user, emojiId) => user.id === 1 && emojiId === 'owned' ? { id: 'owned', name: 'GG' } : null,
    createReplySnapshot: (messages, id, sender) => {
      if (!id) return null;
      const original = messages.find((message) => message.id === id);
      return original ? { messageId: id, author: original.from === 'me' ? sender : original.from, text: original.text || '[mensagem]' } : undefined;
    },
    createNotification: (userId, notification) => {
      db.notifications[userId] ||= [];
      db.notifications[userId].unshift(notification);
    },
    io
  });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  async function request(path, userId = 1, body = undefined) {
    const response = await fetch(base + path, {
      method: 'POST',
      headers: { 'x-user': String(userId), 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    return { status: response.status, data: await response.json() };
  }
  return { request, db, emitted, get saves() { return saves; } };
}

test('creates one shared private group for at least two selected friends and notifies them', async (t) => {
  const f = await fixture(t);
  const invalid = await f.request('/api/message-groups', 1, { friendIds: ['user-2'] });
  assert.equal(invalid.status, 400);
  const created = await f.request('/api/message-groups', 1, { friendIds: ['user-2', 'user-3'], name: 'Squad' });
  assert.equal(created.status, 201);
  assert.equal(created.data.group.name, 'Squad');
  assert.equal(created.data.group.memberCount, 3);
  assert.equal(created.data.conversationId, `group-${created.data.group.groupId}`);
  assert.deepEqual(created.data.group.members.map((member) => member.id), [1, 2, 3]);
  assert.deepEqual(f.db.conversations[1][created.data.conversationId], []);
  assert.deepEqual(f.db.conversations[2][created.data.conversationId], []);
  assert.equal(f.db.notifications[2][0].targetFriendId, created.data.conversationId);
  assert.equal(f.emitted.filter((item) => item.event === 'message:group-created').length, 2);
  assert.equal(f.saves, 1);
});

test('sends one group message into every member history and rejects outsiders', async (t) => {
  const f = await fixture(t);
  const created = await f.request('/api/message-groups', 1, { friendIds: ['user-2', 'user-3'] });
  const { conversationId } = created.data;
  const sent = await f.request(`/api/message-groups/${encodeURIComponent(conversationId)}/messages`, 1, { text: 'Partiu jogar' });
  assert.equal(sent.status, 201);
  const copies = [1, 2, 3].map((userId) => f.db.conversations[userId][conversationId][0]);
  assert.equal(new Set(copies.map((message) => message.id)).size, 1);
  assert.deepEqual(copies.map((message) => message.from), ['me', 'Alice', 'Alice']);
  assert.ok(copies.every((message) => message.fromUserId === 1 && message.text === 'Partiu jogar'));
  assert.equal(f.emitted.filter((item) => item.event === 'message:new').length, 3);
  const outsider = await f.request(`/api/message-groups/${encodeURIComponent(conversationId)}/messages`, 4, { text: 'Intruso' });
  assert.equal(outsider.status, 404);
  assert.equal(f.db.conversations[1][conversationId].length, 1);
});

test('validates emoji ownership for group messages', async (t) => {
  const f = await fixture(t);
  const created = await f.request('/api/message-groups', 1, { friendIds: ['user-2', 'user-3'] });
  const { conversationId } = created.data;
  assert.equal((await f.request(`/api/message-groups/${encodeURIComponent(conversationId)}/messages`, 1, { emojiId: 'missing' })).status, 403);
  const sent = await f.request(`/api/message-groups/${encodeURIComponent(conversationId)}/messages`, 1, { emojiId: 'owned' });
  assert.equal(sent.status, 201);
  assert.equal(f.db.conversations[2][conversationId][0].emoji.name, 'GG');
});
