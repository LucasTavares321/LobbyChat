function privateGroupConversationId(groupId) {
  return `group-${String(groupId || "").replace(/^group-/, "")}`;
}

function findPrivateGroupByConversationId(db, userId, conversationId) {
  const groupId = String(conversationId || "").replace(/^group-/, "");
  const group = db.privateGroups?.[groupId];
  return group && (group.memberIds || []).some((memberId) => String(memberId) === String(userId)) ? group : null;
}

function privateGroupSummary(db, group) {
  const members = (group.memberIds || []).map((id) => db.users.find((user) => String(user.id) === String(id))).filter(Boolean);
  return {
    id: privateGroupConversationId(group.id),
    groupId: group.id,
    name: group.name,
    isGroup: true,
    ownerId: group.ownerId,
    createdAt: group.createdAt,
    members: members.map((user) => ({ id: user.id, name: user.name, slug: user.slug, avatar: user.avatar })),
    memberCount: members.length
  };
}

function sendPrivateGroupMessage(db, user, conversationId, payload, { saveData, createReplySnapshot, userSummary, chatEmojiForUser }) {
  const group = findPrivateGroupByConversationId(db, user.id, conversationId);
  if (!group) return null;
  const text = String(payload?.text || "").trim();
  const image = payload?.image || null;
  const emoji = payload?.emojiId ? chatEmojiForUser?.(user, payload.emojiId) : (payload?.emoji || null);
  if (payload?.emojiId && !emoji) return { error: "Compre este emoji na loja antes de usar." };
  if (!text && !image && !emoji) return null;
  const groupConversationId = privateGroupConversationId(group.id);
  const previousMessages = db.conversations[user.id]?.[groupConversationId] || [];
  const senderName = db.users.find((item) => String(item.id) === String(user.id))?.name || user.name;
  const replyTo = createReplySnapshot(previousMessages, payload?.replyToMessageId, senderName);
  if (replyTo === undefined) return null;
  const sentAt = new Date().toISOString();
  const id = `gm-${Date.now()}-${require("crypto").randomBytes(5).toString("hex")}`;
  const payloads = [];
  for (const memberId of group.memberIds) {
    const copy = { id, from: String(memberId) === String(user.id) ? "me" : senderName, fromUserId: user.id, text, image, emoji, replyTo, sentAt, readAt: null };
    db.conversations[memberId] ||= {};
    db.conversations[memberId][groupConversationId] ||= [];
    db.conversations[memberId][groupConversationId].push(copy);
    payloads.push({ userId: memberId, payload: { friendId: groupConversationId, message: copy, incoming: String(memberId) !== String(user.id), fromUser: userSummary({ ...user, name: senderName }) } });
  }
  saveData();
  return { group, payloads, ownPayload: payloads.find((entry) => String(entry.userId) === String(user.id))?.payload };
}

function emitPrivateGroupMessage(io, result) {
  result?.payloads.forEach(({ userId, payload }) => io.to(`user:${userId}`).emit("message:new", payload));
}

function registerPrivateGroupChat(app, { getDb, saveData, requireAuth, requireActiveUser, findFriendById, friendIdForUser, userSummary, chatEmojiForUser, createReplySnapshot, createNotification, io }) {
  app.post("/api/message-groups", requireAuth, requireActiveUser, (req, res) => {
    const db = getDb();
    db.privateGroups ||= {};
    const selectedIds = [...new Set((Array.isArray(req.body.friendIds) ? req.body.friendIds : []).map((id) => String(id || "").trim()).filter(Boolean))];
    if (selectedIds.length < 2 || selectedIds.length > 50) return res.status(400).json({ message: "Selecione pelo menos duas pessoas e no máximo 50." });
    if (selectedIds.some((id) => id.startsWith("group-"))) return res.status(400).json({ message: "Selecione contatos individuais para criar um grupo." });
    const recipients = selectedIds.map((id) => {
      const friend = findFriendById(req.user.id, id);
      const peer = db.users.find((user) => String(user.id) === String(friend?.userId));
      return { id, friend, peer };
    });
    if (recipients.some(({ friend, peer }) => !friend?.userId || !peer)) return res.status(404).json({ message: "Um ou mais contatos não estão disponíveis." });
    if (recipients.some(({ id, peer }) => req.user.chatPreferences?.[id]?.blocked || peer.chatPreferences?.[friendIdForUser(req.user.id)]?.blocked)) {
      return res.status(403).json({ message: "Não é possível criar um grupo com um contato bloqueado." });
    }
    const memberIds = [...new Set([req.user.id, ...recipients.map(({ peer }) => peer.id)])];
    if (recipients.some(({ id, peer }) => req.user.chatPreferences?.[id]?.blocked || peer.chatPreferences?.[friendIdForUser(req.user.id)]?.blocked)) {
      return res.status(403).json({ message: "Não é possível criar um grupo com um contato bloqueado." });
    }
    const groupId = `g-${require("crypto").randomUUID()}`;
    const requestedName = String(req.body.name || "").trim().slice(0, 60);
    const defaultName = memberIds.map((id) => db.users.find((user) => String(user.id) === String(id))?.name).filter(Boolean).join(", ").slice(0, 60);
    const group = { id: groupId, name: requestedName || defaultName || "Conversa em grupo", ownerId: req.user.id, memberIds, createdAt: new Date().toISOString() };
    db.privateGroups[groupId] = group;
    const conversationId = privateGroupConversationId(groupId);
    memberIds.forEach((memberId) => {
      db.conversations[memberId] ||= {};
      db.conversations[memberId][conversationId] ||= [];
      if (String(memberId) !== String(req.user.id)) {
        createNotification?.(memberId, {
          type: "message",
          actorId: req.user.id,
          actorName: req.user.name,
          text: `Você foi adicionado ao grupo ${group.name}.`,
          targetRoute: "messages",
          targetFriendId: conversationId,
          link: "#messages"
        });
      }
    });
    saveData();
    const summary = privateGroupSummary(db, group);
    memberIds.filter((id) => String(id) !== String(req.user.id)).forEach((memberId) => {
      io.to(`user:${memberId}`).emit("message:group-created", { group: summary, conversationId, fromUser: userSummary(req.user) });
    });
    res.status(201).json({ ok: true, group: summary, conversationId });
  });

  app.post("/api/message-groups/:conversationId/messages", requireAuth, requireActiveUser, (req, res) => {
    const result = sendPrivateGroupMessage(getDb(), req.user, req.params.conversationId, { text: req.body.text, emojiId: req.body.emojiId, replyToMessageId: req.body.replyToMessageId }, { saveData, createReplySnapshot, userSummary, chatEmojiForUser });
    if (result?.error) return res.status(403).json({ message: result.error });
    if (!result) return res.status(404).json({ message: "Conversa em grupo não encontrada ou mensagem inválida." });
    emitPrivateGroupMessage(io, result);
    res.status(201).json({ ok: true, friendId: result.ownPayload.friendId, message: result.ownPayload.message });
  });
}

module.exports = { privateGroupConversationId, findPrivateGroupByConversationId, privateGroupSummary, sendPrivateGroupMessage, emitPrivateGroupMessage, registerPrivateGroupChat };
