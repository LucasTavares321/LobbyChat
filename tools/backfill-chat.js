// Staging-only chat backfill. Dry-run by default; --apply replaces chat tables
// from the current lobbychat_state snapshot inside one transaction.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { Client } = require("pg");

const root = path.resolve(__dirname, "..");
const configLine = fs.readFileSync(path.join(root, ".staging-db.env"), "utf8")
  .split(/\r?\n/).find((line) => line.startsWith("STAGING_SUPABASE_DATABASE_URL="));
const connectionString = configLine?.slice("STAGING_SUPABASE_DATABASE_URL=".length).trim();
if (!connectionString || connectionString.includes("[YOUR-PASSWORD]")) throw new Error("Configure uma URI válida em .staging-db.env.");

const object = (v) => v && typeof v === "object" && !Array.isArray(v) ? v : {};
const array = (v) => Array.isArray(v) ? v : [];
const userId = (v) => Number.isSafeInteger(Number(v)) && Number(v) > 0 ? Number(v) : null;
const asDate = (v, fallback = "1970-01-01T00:00:00.000Z") => {
  const date = v ? new Date(v) : new Date(fallback);
  return Number.isNaN(date.getTime()) ? new Date(fallback) : date;
};
const parsePeer = (key) => { const m = /^user-(\d+)$/.exec(String(key || "")); return m ? userId(m[1]) : null; };

function collect(legacy, validUsers) {
  const groups = object(legacy.privateGroups), users = array(legacy.users);
  const bySlug = new Map(users.map((u) => [String(u.slug || "").toLowerCase(), userId(u.id)]));
  const byName = new Map(users.map((u) => [String(u.name || "").toLowerCase(), userId(u.id)]));
  const conversations = new Map(), messages = new Map(), members = new Map(), receipts = new Map(), reactions = new Map();
  let sourceMessageCopies = 0;

  for (const [ownerKey, chats] of Object.entries(object(legacy.conversations))) {
    const ownerId = userId(ownerKey);
    if (!validUsers.has(ownerId)) continue;
    for (const [friendKey, list] of Object.entries(object(chats))) {
      const items = array(list);
      if (!items.length) continue;
      const peerId = parsePeer(friendKey);
      const groupKey = friendKey.startsWith("group-") ? friendKey : null;
      const group = groupKey ? groups[groupKey.slice("group-".length)] : null;
      if (groupKey && !group) throw new Error(`Grupo ${groupKey} sem metadados; backfill cancelado.`);
      const id = peerId ? `direct:${Math.min(ownerId, peerId)}:${Math.max(ownerId, peerId)}`
        : groupKey || (friendKey === "luna" ? `bot:${ownerId}` : `legacy:${ownerId}:${friendKey}`);
      const kind = peerId ? "direct" : groupKey ? "group" : friendKey === "luna" ? "bot" : "legacy";
      const memberIds = peerId ? [ownerId, peerId].filter((id) => validUsers.has(id))
        : group ? array(group.memberIds).map(userId).filter((id) => validUsers.has(id)) : [ownerId];
      if (!memberIds.includes(ownerId)) memberIds.push(ownerId);
      const entry = conversations.get(id) || { id, kind, ownerId, title: group?.name || null, createdAt: group?.createdAt || null, data: group || {}, memberIds: new Set() };
      memberIds.forEach((id) => entry.memberIds.add(id));
      conversations.set(id, entry);
      members.set(id, entry.memberIds);

      for (const [index, message] of items.entries()) {
        sourceMessageCopies++;
        const senderId = userId(message.fromUserId) || (message.from === "me" ? ownerId
          : peerId ? peerId : userId(bySlug.get(String(message.fromSlug || "").toLowerCase()))
            || userId(byName.get(String(message.from || message.author || "").toLowerCase())));
        const msgId = String(message.id || `legacy-${crypto.createHash("sha256").update([id, ownerId, index, message.sentAt || "", message.text || ""].join("|")).digest("hex").slice(0, 32)}`);
        const data = { ...message };
        for (const key of ["id", "fromUserId", "text", "sentAt", "editedAt", "readAt", "reactions"]) delete data[key];
        const normalized = { id: msgId, conversationId: id, senderId: validUsers.has(senderId) ? senderId : null,
          content: String(message.text || ""), sentAt: asDate(message.sentAt, entry.createdAt),
          editedAt: message.editedAt ? asDate(message.editedAt) : null, data };
        const existing = messages.get(msgId);
        if (existing && existing.conversationId !== id) throw new Error(`ID de mensagem repetido em conversas diferentes: ${msgId}`);
        if (existing && (existing.content !== normalized.content || existing.senderId !== normalized.senderId)) {
          throw new Error(`Cópias divergentes da mensagem ${msgId}; backfill cancelado para evitar perda.`);
        }
        if (!existing) messages.set(msgId, normalized);
        const receiptKey = `${msgId}:${ownerId}`;
        const readAt = message.readAt ? asDate(message.readAt) : null;
        if (!receipts.has(receiptKey) || (readAt && !receipts.get(receiptKey))) receipts.set(receiptKey, { msgId, userId: ownerId, readAt });
        for (const [emoji, ids] of Object.entries(object(message.reactions))) {
          for (const reactingId of array(ids).map(userId).filter((id) => validUsers.has(id))) {
            const key = `${msgId}:${reactingId}:${emoji}`;
            if (!reactions.has(key)) reactions.set(key, { msgId, userId: reactingId, emoji });
          }
        }
      }
    }
  }
  return { conversations: [...conversations.values()], messages: [...messages.values()],
    members: [...conversations.values()].flatMap((c) => [...c.memberIds].map((id) => ({ conversationId: c.id, userId: id }))),
    receipts: [...receipts.values()], reactions: [...reactions.values()], sourceMessageCopies };
}

async function main() {
  const client = new Client({ connectionString, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 10000 });
  await client.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
    const state = await client.query("SELECT data,updated_at FROM public.lobbychat_state WHERE id='main' FOR SHARE");
    if (!state.rows[0]?.data) throw new Error("Estado legado main não encontrado.");
    const users = await client.query("SELECT id FROM public.lc_users");
    const validUsers = new Set(users.rows.map((row) => Number(row.id)));
    const legacyUsers = array(object(state.rows[0].data).users).map((u) => userId(u.id)).filter(Boolean);
    if (legacyUsers.some((id) => !validUsers.has(id))) throw new Error("Migre usuários/perfis antes do chat.");
    const plan = collect(object(state.rows[0].data), validUsers);
    const summary = { sourceMessageCopies: plan.sourceMessageCopies, conversations: plan.conversations.length,
      members: plan.members.length, distinctMessages: plan.messages.length, receipts: plan.receipts.length, reactions: plan.reactions.length };
    if (!process.argv.includes("--apply")) {
      await client.query("ROLLBACK");
      console.log(JSON.stringify({ mode: "dry-run", sourceUpdatedAt: state.rows[0].updated_at, plan: summary, writes: 0 }));
      return;
    }
    await client.query("DELETE FROM public.lc_message_reactions");
    await client.query("DELETE FROM public.lc_message_receipts");
    await client.query("DELETE FROM public.lc_messages");
    await client.query("DELETE FROM public.lc_conversation_members");
    await client.query("DELETE FROM public.lc_conversations");
    for (const c of plan.conversations) await client.query(`INSERT INTO public.lc_conversations (id,kind,owner_id,title,created_at,data) VALUES ($1,$2,$3,$4,$5,$6::jsonb)`,
      [c.id, c.kind, c.ownerId, c.title, asDate(c.createdAt), JSON.stringify(c.data)]);
    for (const m of plan.members) await client.query("INSERT INTO public.lc_conversation_members (conversation_id,user_id) VALUES ($1,$2)", [m.conversationId, m.userId]);
    for (const m of plan.messages) await client.query(`INSERT INTO public.lc_messages (id,conversation_id,sender_id,content,sent_at,edited_at,data) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)`,
      [m.id, m.conversationId, m.senderId, m.content, m.sentAt, m.editedAt, JSON.stringify(m.data)]);
    for (const r of plan.receipts) await client.query("INSERT INTO public.lc_message_receipts (message_id,user_id,read_at) VALUES ($1,$2,$3)", [r.msgId, r.userId, r.readAt]);
    for (const r of plan.reactions) await client.query("INSERT INTO public.lc_message_reactions (message_id,user_id,reaction) VALUES ($1,$2,$3)", [r.msgId, r.userId, r.emoji]);
    await client.query(`INSERT INTO public.lc_schema_migrations (version,applied_at) VALUES ('202611170006_chat_backfill',NOW()) ON CONFLICT (version) DO UPDATE SET applied_at=EXCLUDED.applied_at`);
    await client.query("COMMIT");
    const verified = await client.query(`SELECT (SELECT count(*)::int FROM public.lc_conversations) conversations,
      (SELECT count(*)::int FROM public.lc_conversation_members) members,(SELECT count(*)::int FROM public.lc_messages) messages,
      (SELECT count(*)::int FROM public.lc_message_receipts) receipts,(SELECT count(*)::int FROM public.lc_message_reactions) reactions,
      (SELECT count(*)::int FROM public.lc_schema_migrations WHERE version='202611170006_chat_backfill') migration_record`);
    console.log(JSON.stringify({ mode: "applied", imported: summary, relational: verified.rows[0] }));
  } catch (error) { try { await client.query("ROLLBACK"); } catch {} throw error; }
  finally { await client.end(); }
}
main().catch((error) => { console.error(JSON.stringify({ error: error.message, code: error.code || null })); process.exitCode = 1; });
