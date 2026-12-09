const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { registerChatMessageActions, createReplySnapshot } = require('../.staging-app/chat-message-actions');

async function fixture(t) {
  const users = [
    { id: 1, name: 'Alice', slug: 'alice' },
    { id: 2, name: 'Bob', slug: 'bob' },
    { id: 3, name: 'Carol', slug: 'carol' },
    { id: 4, name: 'Mallory', slug: 'mallory' }
  ];
  const db = {
    users,
    conversations: {
      1: {
        'user-2': [
          { id: 'incoming-1', from: 'Bob', text: 'Hello from Bob', sentAt: '2026-10-19T10:00:00Z' },
          { id: 'own-1', from: 'me', text: 'Alice message', sentAt: '2026-10-19T10:01:00Z' }
        ],
        'user-3': [],
        'group-g-1': [{ id: 'group-in', from: 'Bob', fromUserId: 2, text: 'Shared hello', sentAt: '2026-10-19T10:02:00Z' }, { id: 'group-own', from: 'me', fromUserId: 1, text: 'Shared reply', sentAt: '2026-10-19T10:03:00Z' }]
      },
      2: { 'user-1': [{ id: 'incoming-1', from: 'Alice', text: 'Hello from Bob', sentAt: '2026-10-19T10:00:00Z' }], 'group-g-1': [{ id: 'group-in', from: 'Bob', fromUserId: 2, text: 'Shared hello', sentAt: '2026-10-19T10:02:00Z' }, { id: 'group-own', from: 'Alice', fromUserId: 1, text: 'Shared reply', sentAt: '2026-10-19T10:03:00Z' }] },
      3: { 'user-1': [], 'group-g-1': [{ id: 'group-in', from: 'Bob', fromUserId: 2, text: 'Shared hello', sentAt: '2026-10-19T10:02:00Z' }, { id: 'group-own', from: 'Alice', fromUserId: 1, text: 'Shared reply', sentAt: '2026-10-19T10:03:00Z' }] },
      4: {}
    },
    privateGroups: { 'g-1': { id: 'g-1', name: 'Squad', memberIds: [1, 2, 3] } },
    bugReports: []
  };
  const friends = {
    1: [{ id: 'user-2', userId: 2 }, { id: 'user-3', userId: 3 }],
    2: [{ id: 'user-1', userId: 1 }],
    3: [{ id: 'user-1', userId: 1 }]
  };
  const emitted = [];
  const app = express();
  app.use(express.json());
  const findFriendById = (userId, friendId) => friends[userId]?.find((friend) => friend.id === friendId);
  const findPrivateGroupByConversationId = (userId, conversationId) => {
    const group = db.privateGroups[String(conversationId).replace(/^group-/, '')];
    return group?.memberIds.includes(userId) ? group : null;
  };
  const friendIdForUser = (userId) => `user-${userId}`;
  const saveData = () => {};
  const sendDirectMessage = (user, friendId, payload) => {
    const friend = findFriendById(user.id, friendId);
    if (!friend || (!payload.text && !payload.image && !payload.emoji)) return null;
    const message = { id: `forward-${Date.now()}-${Math.random()}`, from: 'me', ...payload, sentAt: new Date().toISOString() };
    const ownPayload = { friendId, message, incoming: false };
    const recipientMessage = { ...message, from: user.name };
    db.conversations[user.id][friendId].push(message);
    db.conversations[friend.userId][friendIdForUser(user.id)].push(recipientMessage);
    return { ownPayload, recipientUserId: friend.userId, recipientPayload: { friendId: friendIdForUser(user.id), message: recipientMessage, incoming: true } };
  };
  const requireAuth = (req, res, next) => {
    req.user = users.find((user) => user.id === Number(req.get('x-user')));
    return req.user ? next() : res.sendStatus(401);
  };
  registerChatMessageActions(app, {
    getDb: () => db,
    saveData,
    requireAuth,
    requireActiveUser: (_req, _res, next) => next(),
    findFriendById,
    findPrivateGroupByConversationId,
    friendIdForUser,
    sendDirectMessage,
    io: { to: (room) => ({ emit: (event, data) => emitted.push({ room, event, data }) }) }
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
  return { request, db, emitted };
}

test('forwards a conversation message to a selected friend and emits to both chat participants', async (t) => {
  const f = await fixture(t);
  const response = await f.request('/api/messages/user-3/forward', 1, { sourceFriendId: 'user-2', messageId: 'incoming-1' });
  assert.equal(response.status, 201);
  assert.equal(response.data.friendId, 'user-3');
  assert.equal(response.data.message.text, 'Hello from Bob');
  assert.deepEqual(response.data.message.forwardedFrom, { messageId: 'incoming-1' });
  assert.equal(f.db.conversations[3]['user-1'].at(-1).text, 'Hello from Bob');
  assert.deepEqual(f.emitted.map((event) => event.room), ['user:3', 'user:1']);
  assert.equal((await f.request('/api/messages/user-3/forward', 1, { sourceFriendId: 'user-2', messageId: 'missing' })).status, 404);
});

test('pinning and unpinning syncs the state to the other participant', async (t) => {
  const f = await fixture(t);
  const first = await f.request('/api/messages/user-2/incoming-1/pin');
  assert.equal(first.status, 200);
  assert.equal(first.data.pinned, true);
  assert.equal(f.db.conversations[2]['user-1'][0].pinned, true);
  assert.equal(f.emitted[0].event, 'message:pinned');
  const second = await f.request('/api/messages/user-2/incoming-1/pin');
  assert.equal(second.data.pinned, false);
  assert.equal(f.db.conversations[2]['user-1'][0].pinned, false);
  assert.equal((await f.request('/api/messages/not-a-friend/incoming-1/pin')).status, 404);
});

test('recent own text messages can be edited and the recipient copy is updated', async (t) => {
  const f = await fixture(t);
  const own = f.db.conversations[1]['user-2'].find((message) => message.id === 'own-1');
  const reciprocal = { id: 'own-1', from: 'Alice', text: 'Alice message', sentAt: own.sentAt };
  f.db.conversations[2]['user-1'].push(reciprocal);
  own.sentAt = new Date().toISOString();
  reciprocal.sentAt = own.sentAt;
  const response = await f.request('/api/messages/user-2/own-1/edit', 1, { text: 'Revised message' });
  assert.equal(response.status, 200);
  assert.equal(own.text, 'Revised message');
  assert.equal(reciprocal.text, 'Revised message');
  assert.ok(own.editedAt);
  assert.deepEqual(f.emitted.map(({ event, room }) => [event, room]), [['message:edited', 'user:1'], ['message:edited', 'user:2']]);
  assert.equal((await f.request('/api/messages/user-2/incoming-1/edit', 1, { text: 'forged' })).status, 403);
  assert.equal((await f.request('/api/messages/user-2/own-1/edit', 1, { text: '' })).status, 400);
  assert.equal((await f.request('/api/messages/user-2/own-1/edit', 3, { text: 'forged' })).status, 404);
});

test('message edit window is enforced by the server', async (t) => {
  const f = await fixture(t);
  const own = f.db.conversations[1]['user-2'].find((message) => message.id === 'own-1');
  own.sentAt = new Date(Date.now() - 5 * 60 * 1000 - 1).toISOString();
  const response = await f.request('/api/messages/user-2/own-1/edit', 1, { text: 'Too late' });
  assert.equal(response.status, 409);
  assert.match(response.data.message, /cinco minutos/);
  assert.equal(own.text, 'Alice message');
});

test('reports only incoming messages, records moderation details and blocks repeat submissions', async (t) => {
  const f = await fixture(t);
  const first = await f.request('/api/messages/user-2/incoming-1/report', 1, { reason: 'Spam' });
  assert.equal(first.status, 201);
  assert.equal(f.db.bugReports.length, 1);
  assert.equal(f.db.bugReports[0].category, 'messages');
  assert.match(f.db.bugReports[0].details, /Motivo: Spam/);
  const duplicate = await f.request('/api/messages/user-2/incoming-1/report', 1, { reason: 'Spam' });
  assert.equal(duplicate.status, 200);
  assert.equal(duplicate.data.duplicate, true);
  assert.equal((await f.request('/api/messages/user-2/own-1/report', 1, { reason: 'Spam' })).status, 400);
  assert.equal((await f.request('/api/messages/not-a-friend/incoming-1/report', 1, { reason: 'Spam' })).status, 404);
});

test('reactions toggle per user, sync to both copies and reject unknown emojis or messages', async (t) => {
  const f = await fixture(t);
  const first = await f.request('/api/messages/user-2/incoming-1/reaction', 1, { emoji: '❤️' });
  assert.equal(first.status, 200);
  assert.deepEqual(first.data.reactions, { '❤️': [1] });
  assert.deepEqual(f.db.conversations[2]['user-1'][0].reactions, { '❤️': [1] });
  assert.deepEqual(f.emitted.map((event) => event.room), ['user:1', 'user:2']);
  const toggleOff = await f.request('/api/messages/user-2/incoming-1/reaction', 1, { emoji: '❤️' });
  assert.deepEqual(toggleOff.data.reactions, {});
  assert.equal((await f.request('/api/messages/user-2/incoming-1/reaction', 1, { emoji: 'not-an-emoji' })).status, 400);
  assert.equal((await f.request('/api/messages/user-2/missing/reaction', 1, { emoji: '😂' })).status, 404);
  assert.equal((await f.request('/api/messages/user-3/incoming-1/reaction', 1, { emoji: '😂' })).status, 404);
});

test('group message actions sync pin, reaction and edit across the shared history', async (t) => {
  const f = await fixture(t);
  const pinned = await f.request('/api/messages/group-g-1/group-in/pin', 1);
  assert.equal(pinned.status, 200);
  assert.ok([1, 2, 3].every((userId) => f.db.conversations[userId]['group-g-1'][0].pinned));
  const reacted = await f.request('/api/messages/group-g-1/group-in/reaction', 3, { emoji: '🔥' });
  assert.equal(reacted.status, 200);
  assert.ok([1, 2, 3].every((userId) => f.db.conversations[userId]['group-g-1'][0].reactions['🔥'][0] === 3));
  const own = f.db.conversations[1]['group-g-1'][1];
  own.sentAt = new Date().toISOString();
  for (const userId of [2, 3]) f.db.conversations[userId]['group-g-1'][1].sentAt = own.sentAt;
  const edited = await f.request('/api/messages/group-g-1/group-own/edit', 1, { text: 'Changed for everyone' });
  assert.equal(edited.status, 200);
  assert.ok([1, 2, 3].every((userId) => f.db.conversations[userId]['group-g-1'][1].text === 'Changed for everyone'));
  assert.equal((await f.request('/api/messages/group-g-1/group-in/pin', 4)).status, 404);
});

test('reply snapshots derive author and content only from a message in the conversation', () => {
  const messages = [
    { id: 'in', from: 'Bob', text: 'A quoted message' },
    { id: 'out', from: 'me', image: { url: '/private/image.png' } }
  ];
  assert.deepEqual(createReplySnapshot(messages, 'in', 'Alice'), { messageId: 'in', author: 'Bob', text: 'A quoted message' });
  assert.deepEqual(createReplySnapshot(messages, 'out', 'Alice'), { messageId: 'out', author: 'Alice', text: '[imagem]' });
  assert.equal(createReplySnapshot(messages, 'missing', 'Alice'), undefined);
  assert.equal(createReplySnapshot(messages, null, 'Alice'), null);
});

