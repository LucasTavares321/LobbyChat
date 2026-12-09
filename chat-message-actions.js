const ALLOWED_REACTIONS = new Set(["❤️", "😂", "😮", "😢", "😡", "👍", "👎", "🔥", "🎉", "👏", "🥰", "🙏", "💯", "😎", "🤔", "😭", "💀", "✨", "🙌", "🤝"]);
const MESSAGE_EDIT_WINDOW_MS = 5 * 60 * 1000;

function createReplySnapshot(messages, replyToMessageId, senderName) {
  if (!replyToMessageId) return null;
  const original = (messages || []).find((item) => String(item.id) === String(replyToMessageId));
  if (!original) return undefined;
  const content = String(original.text || (original.image?.url ? "[imagem]" : (original.emoji?.name || (original.emoji ? "[emoji]" : "[mensagem]")))).slice(0, 240);
  return {
    messageId: String(original.id),
    author: original.from === "me" ? senderName : String(original.from || "Mensagem"),
    text: content
  };
}

function registerChatMessageActions(app, { getDb, saveData, requireAuth, requireActiveUser, findFriendById, findPrivateGroupByConversationId = () => null, friendIdForUser, sendDirectMessage, io }) {
  function ownedMessage(userId, friendId, messageId) {
    const group = findPrivateGroupByConversationId(userId, friendId);
    const friend = group ? { id: friendId, isGroup: true, groupId: group.id, memberIds: group.memberIds } : findFriendById(userId, friendId);
    const messages = getDb().conversations?.[userId]?.[friendId] || [];
    const message = messages.find((item) => String(item.id) === String(messageId));
    return { friend, group, messages, message };
  }

  function syncGroupMessage(group, friendId, message, event, details) {
    if (!group) return;
    for (const memberId of group.memberIds || []) {
      const copy = getDb().conversations?.[memberId]?.[friendId]?.find((item) => String(item.id) === String(message.id));
      if (copy) Object.assign(copy, details);
      io.to(`user:${memberId}`).emit(event, { friendId, messageId: message.id, ...details });
    }
  }

  app.post("/api/messages/:friendId/forward", requireAuth, requireActiveUser, (req, res) => {
    const sourceFriendId = String(req.body.sourceFriendId || "");
    if(sourceFriendId==="lobbychat-official"||String(req.params.friendId)==="lobbychat-official")return res.status(403).json({message:"Este canal oficial é somente para comunicados."});
    const messageId = String(req.body.messageId || "");
    const { message: sourceMessage } = ownedMessage(req.user.id, sourceFriendId, messageId);
    const targetGroup = findPrivateGroupByConversationId(req.user.id, req.params.friendId);
    const targetFriend = targetGroup ? null : findFriendById(req.user.id, req.params.friendId);
    if (targetGroup) {
      return res.status(400).json({ message: "Encaminhar para uma conversa em grupo ainda não está disponível." });
    }
    if (!sourceMessage || !targetFriend) return res.status(404).json({ message: "Mensagem ou conversa não encontrada." });

    const forwarded = sendDirectMessage(req.user, req.params.friendId, {
      text: String(sourceMessage.text || ""),
      image: sourceMessage.image || null,
      emoji: sourceMessage.emoji || null,
      forwardedFrom: { messageId: sourceMessage.id }
    });
    if (!forwarded) return res.status(409).json({ message: "Não foi possível encaminhar esta mensagem." });
    if (forwarded.recipientUserId && forwarded.recipientPayload) {
      io.to(`user:${forwarded.recipientUserId}`).emit("message:new", forwarded.recipientPayload);
    }
    io.to(`user:${req.user.id}`).emit("message:new", forwarded.ownPayload);
    res.status(201).json({ ok: true, friendId: forwarded.ownPayload.friendId, message: forwarded.ownPayload.message });
  });

  app.post("/api/messages/:friendId/:messageId/pin", requireAuth, requireActiveUser, (req, res) => {
    const { friend, group, message } = ownedMessage(req.user.id, req.params.friendId, req.params.messageId);
    if (!friend || !message) return res.status(404).json({ message: "Mensagem não encontrada." });
    message.pinned = !message.pinned;
    const pinned = message.pinned;
    if (group) {
      syncGroupMessage(group, req.params.friendId, message, "message:pinned", { pinned });
    } else if (friend.userId) {
      const reciprocalFriendId = friendIdForUser(req.user.id);
      const reciprocal = getDb().conversations?.[friend.userId]?.[reciprocalFriendId]?.find((item) => String(item.id) === String(message.id));
      if (reciprocal) reciprocal.pinned = pinned;
      io.to(`user:${friend.userId}`).emit("message:pinned", { friendId: reciprocalFriendId, messageId: message.id, pinned });
    }
    saveData();
    res.json({ ok: true, pinned });
  });

  app.post("/api/messages/:friendId/:messageId/edit", requireAuth, requireActiveUser, (req, res) => {
    const { friend, group, message } = ownedMessage(req.user.id, req.params.friendId, req.params.messageId);
    if (!friend || !message) return res.status(404).json({ message: "Mensagem não encontrada." });
    if (message.from !== "me" || String(message.fromUserId || req.user.id) !== String(req.user.id) || !message.text || message.image?.url || message.emoji) {
      return res.status(403).json({ message: "Só é possível editar mensagens de texto que você enviou." });
    }
    const sentAt = Date.parse(message.sentAt || "");
    const age = Date.now() - sentAt;
    if (!Number.isFinite(sentAt) || age < 0 || age > MESSAGE_EDIT_WINDOW_MS) {
      return res.status(409).json({ message: "O prazo de cinco minutos para editar esta mensagem terminou." });
    }
    const text = String(req.body.text || "").trim();
    if (!text || text.length > 5000) return res.status(400).json({ message: "A mensagem deve ter entre 1 e 5000 caracteres." });
    message.text = text;
    message.editedAt = new Date().toISOString();
    const reciprocalFriendId = group ? null : friendIdForUser(req.user.id);
    if (group) syncGroupMessage(group, req.params.friendId, message, "message:edited", { text, editedAt: message.editedAt });
    const reciprocal = !group && friend.userId && getDb().conversations?.[friend.userId]?.[reciprocalFriendId]?.find((item) => String(item.id) === String(message.id));
    if (reciprocal) {
      reciprocal.text = text;
      reciprocal.editedAt = message.editedAt;
    }
    saveData();
    if (!group) {
      io.to(`user:${req.user.id}`).emit("message:edited", { friendId: req.params.friendId, messageId: message.id, text, editedAt: message.editedAt });
      if (friend.userId) io.to(`user:${friend.userId}`).emit("message:edited", { friendId: reciprocalFriendId, messageId: message.id, text, editedAt: message.editedAt });
    }
    res.json({ ok: true, text, editedAt: message.editedAt });
  });

  app.post("/api/messages/:friendId/:messageId/reaction", requireAuth, requireActiveUser, (req, res) => {
    const { friend, group, message } = ownedMessage(req.user.id, req.params.friendId, req.params.messageId);
    if (!friend || !message) return res.status(404).json({ message: "Mensagem não encontrada." });
    const emoji = String(req.body.emoji || "");
    if (!ALLOWED_REACTIONS.has(emoji)) return res.status(400).json({ message: "Reação inválida." });
    const userId = String(req.user.id);
    const reactions = message.reactions && typeof message.reactions === "object" ? { ...message.reactions } : {};
    const alreadyPicked = (reactions[emoji] || []).some((id) => String(id) === userId);
    for (const [key, users] of Object.entries(reactions)) {
      const filtered = (Array.isArray(users) ? users : []).filter((id) => String(id) !== userId);
      if (filtered.length) reactions[key] = filtered;
      else delete reactions[key];
    }
    if (!alreadyPicked) (reactions[emoji] ||= []).push(req.user.id);
    message.reactions = reactions;
    const reciprocalFriendId = group ? null : friendIdForUser(req.user.id);
    if (group) syncGroupMessage(group, req.params.friendId, message, "message:reaction", { reactions });
    const reciprocal = !group && friend.userId && getDb().conversations?.[friend.userId]?.[reciprocalFriendId]?.find((item) => String(item.id) === String(message.id));
    if (reciprocal) reciprocal.reactions = JSON.parse(JSON.stringify(reactions));
    saveData();
    if (!group) {
      io.to(`user:${req.user.id}`).emit("message:reaction", { friendId: req.params.friendId, messageId: message.id, reactions });
      if (friend.userId) io.to(`user:${friend.userId}`).emit("message:reaction", { friendId: reciprocalFriendId, messageId: message.id, reactions });
    }
    res.json({ ok: true, reactions, picked: alreadyPicked ? null : emoji });
  });

  app.post("/api/messages/:friendId/:messageId/report", requireAuth, requireActiveUser, (req, res) => {
    const { friend, group, message } = ownedMessage(req.user.id, req.params.friendId, req.params.messageId);
    if (!friend || !message) return res.status(404).json({ message: "Mensagem não encontrada." });
    if (message.from === "me" || String(message.fromUserId || friend.userId || "") === String(req.user.id)) return res.status(400).json({ message: "Você não pode denunciar sua própria mensagem." });
    const reason = String(req.body.reason || "").trim().slice(0, 120);
    if (!reason) return res.status(400).json({ message: "Informe o motivo da denúncia." });

    const db = getDb();
    const reportedAuthorId = message.fromUserId || friend.userId || null;
    db.bugReports ||= [];
    const duplicate = db.bugReports.some((report) => report.userId === req.user.id && report.messageId === String(message.id) && Date.now() - new Date(report.createdAt || 0).getTime() < 10000);
    if (duplicate) return res.json({ ok: true, duplicate: true });
    db.nextBugReportId ||= 1;
    db.bugReports.unshift({
      id: db.nextBugReportId++,
      userId: req.user.id,
      userName: req.user.name,
      userSlug: req.user.slug,
      category: "messages",
      priority: "normal",
      details: `Denúncia de mensagem privada. Motivo: ${reason}. Conteúdo: ${String(message.text || (message.image?.url ? "[imagem]" : (message.emoji?.name || "[emoji]"))).slice(0, 1500)}`,
      page: "Mensagens",
      userAgent: String(req.get("user-agent") || "").slice(0, 300),
      attachment: null,
      messageId: String(message.id),
      messageAuthorId: reportedAuthorId,
      status: "open",
      createdAt: new Date().toISOString()
    });
    saveData();
    res.status(201).json({ ok: true });
  });

}

module.exports = { registerChatMessageActions, createReplySnapshot, ALLOWED_REACTIONS, MESSAGE_EDIT_WINDOW_MS };
