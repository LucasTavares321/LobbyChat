// One-time, repeatable staging backfill for social, content, chat and community domains.
// Dry-run by default; pass --apply to write. The legacy JSON row remains untouched.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { Client } = require("pg");

const root = path.resolve(__dirname, "..");
const configLine = fs.readFileSync(path.join(root, ".staging-db.env"), "utf8")
  .split(/\r?\n/)
  .find((line) => line.startsWith("STAGING_SUPABASE_DATABASE_URL="));
const connectionString = configLine?.slice("STAGING_SUPABASE_DATABASE_URL=".length).trim();
if (!connectionString || connectionString.includes("[YOUR-PASSWORD]")) {
  throw new Error("Configure uma URI válida em .staging-db.env antes de continuar.");
}

const object = (value) => value && typeof value === "object" && !Array.isArray(value) ? value : {};
const array = (value) => Array.isArray(value) ? value : [];
const numericId = (value) => Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : null;
const asDate = (value, fallback = "1970-01-01T00:00:00.000Z") => {
  const date = value ? new Date(value) : new Date(fallback);
  return Number.isNaN(date.getTime()) ? new Date(fallback) : date;
};
const stableLegacyMessageId = (conversationId, ownerId, index, message) => {
  const value = [conversationId, ownerId, index, message.sentAt || "", message.text || ""].join("|");
  return `legacy-${crypto.createHash("sha256").update(value).digest("hex").slice(0, 32)}`;
};
const parseUserFriendKey = (key) => {
  const match = /^user-(\d+)$/.exec(String(key || ""));
  return match ? numericId(match[1]) : null;
};

function makePlan(legacy) {
  const userIds = new Set(array(legacy.users).map((user) => numericId(user.id)).filter(Boolean));
  const posts = Object.entries(object(legacy.posts)).flatMap(([ownerId, entries]) =>
    array(entries).filter(() => userIds.has(numericId(ownerId))).map((post) => ({ ownerId: numericId(ownerId), post })));
  const communities = array(legacy.communities);
  const conversations = Object.entries(object(legacy.conversations)).flatMap(([ownerId, chats]) =>
    Object.entries(object(chats)).filter(([, messages]) => userIds.has(numericId(ownerId)) && array(messages).length)
      .map(([friendKey, messages]) => ({ ownerId: numericId(ownerId), friendKey, messages: array(messages) })));
  const total = (items, selector) => items.reduce((count, item) => count + selector(item), 0);
  return {
    posts: posts.length,
    postComments: total(posts, ({ post }) => array(post.comments).length),
    friendships: new Set(Object.entries(object(legacy.friends)).flatMap(([userId, friends]) =>
      array(friends).map((friend) => {
        const a = numericId(userId), b = parseUserFriendKey(friend.id);
        return a && b && a !== b && userIds.has(a) && userIds.has(b) ? `${Math.min(a, b)}:${Math.max(a, b)}` : null;
      }).filter(Boolean))).size,
    follows: total(Object.entries(object(legacy.follows)), ([followedId, followers]) =>
      array(followers).filter((followerId) => userIds.has(numericId(followedId)) && userIds.has(numericId(followerId))).length),
    blocks: total(Object.entries(object(legacy.userBlocks)), ([blockerId, blockedIds]) =>
      array(blockedIds).filter((blockedId) => userIds.has(numericId(blockerId)) && userIds.has(numericId(blockedId))).length),
    friendRequests: array(legacy.friendRequests).length,
    conversations: conversations.length,
    messages: total(conversations, ({ messages }) => messages.length),
    notifications: total(Object.entries(object(legacy.notifications)), ([userId, entries]) =>
      userIds.has(numericId(userId)) ? array(entries).length : 0),
    communities: communities.length,
    communityMembers: total(communities, (community) => array(community.members).filter((id) => userIds.has(numericId(id))).length),
    communityPosts: total(communities, (community) => array(community.posts).length),
    forumTopics: total(communities, (community) => array(community.forumTopics).length),
    ads: array(legacy.ads).length,
    bugReports: array(legacy.bugReports).length
  };
}

async function importSnapshot(client, legacy, userIds, userById) {
  const slugs = new Map(array(legacy.users).map((user) => [String(user.slug || "").toLowerCase(), numericId(user.id)]));
  const names = new Map(array(legacy.users).map((user) => [String(user.name || "").toLowerCase(), numericId(user.id)]));
  const resolveAuthor = (entry) => numericId(entry.authorId)
    || slugs.get(String(entry.authorSlug || "").toLowerCase())
    || names.get(String(entry.author || "").toLowerCase())
    || null;

  for (const [ownerKey, entries] of Object.entries(object(legacy.posts))) {
    const ownerId = numericId(ownerKey);
    if (!userIds.has(ownerId)) continue;
    for (const post of array(entries)) {
      const postId = numericId(post.id);
      if (!postId) throw new Error("Post legado sem ID numérico; backfill cancelado sem perda de dados.");
      const content = String(post.text || "");
      const visibility = post.isPrivate ? "private" : post.isFriendsOnly ? "friends" : "public";
      const data = { ...post };
      for (const key of ["id", "text", "comments", "likedBy", "createdAt"]) delete data[key];
      await client.query(`
        INSERT INTO public.lc_posts (id, author_id, content, visibility, system_type, created_at, data)
        VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
        ON CONFLICT (id) DO UPDATE SET author_id=EXCLUDED.author_id, content=EXCLUDED.content,
          visibility=EXCLUDED.visibility, system_type=EXCLUDED.system_type, created_at=EXCLUDED.created_at, data=EXCLUDED.data
      `, [postId, ownerId, content, visibility, post.systemType || null, asDate(post.createdAt), JSON.stringify(data)]);
      for (const likerId of array(post.likedBy).map(numericId).filter((id) => userIds.has(id))) {
        await client.query(`INSERT INTO public.lc_post_reactions (post_id,user_id,reaction)
          VALUES ($1,$2,'like') ON CONFLICT DO NOTHING`, [postId, likerId]);
      }
      for (const comment of array(post.comments)) {
        const commentId = numericId(comment.id), authorId = resolveAuthor(comment);
        if (!commentId || !authorId || !userIds.has(authorId)) {
          throw new Error(`Comentário do post ${postId} sem ID ou autor reconhecido; backfill cancelado.`);
        }
        const commentData = { ...comment };
        for (const key of ["id", "text", "createdAt", "authorId", "author", "authorSlug", "likedBy"]) delete commentData[key];
        await client.query(`
          INSERT INTO public.lc_post_comments (id,post_id,author_id,parent_comment_id,content,created_at,data)
          VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)
          ON CONFLICT (id) DO UPDATE SET post_id=EXCLUDED.post_id, author_id=EXCLUDED.author_id,
            parent_comment_id=EXCLUDED.parent_comment_id, content=EXCLUDED.content, created_at=EXCLUDED.created_at, data=EXCLUDED.data
        `, [commentId, postId, authorId, numericId(comment.parentCommentId), String(comment.text || ""), asDate(comment.createdAt, post.createdAt), JSON.stringify(commentData)]);
        for (const likerId of array(comment.likedBy).map(numericId).filter((id) => userIds.has(id))) {
          await client.query(`INSERT INTO public.lc_post_reactions (post_id,user_id,reaction)
            VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [postId, likerId, `comment:${commentId}:like`]);
        }
      }
    }
  }

  const friendships = new Set();
  for (const [userKey, friends] of Object.entries(object(legacy.friends))) {
    const userId = numericId(userKey);
    if (!userIds.has(userId)) continue;
    for (const friend of array(friends)) {
      const otherId = parseUserFriendKey(friend.id);
      if (!otherId || !userIds.has(otherId) || userId === otherId) continue;
      const a = Math.min(userId, otherId), b = Math.max(userId, otherId), key = `${a}:${b}`;
      if (friendships.has(key)) continue;
      friendships.add(key);
      await client.query(`INSERT INTO public.lc_friendships (user_a_id,user_b_id)
        VALUES ($1,$2) ON CONFLICT DO NOTHING`, [a, b]);
    }
  }
  for (const [followedKey, followers] of Object.entries(object(legacy.follows))) {
    const followedId = numericId(followedKey);
    if (!userIds.has(followedId)) continue;
    for (const followerId of array(followers).map(numericId).filter((id) => userIds.has(id) && id !== followedId)) {
      await client.query(`INSERT INTO public.lc_follows (follower_id,followed_id)
        VALUES ($1,$2) ON CONFLICT DO NOTHING`, [followerId, followedId]);
    }
  }
  for (const [blockerKey, blocked] of Object.entries(object(legacy.userBlocks))) {
    const blockerId = numericId(blockerKey);
    if (!userIds.has(blockerId)) continue;
    for (const blockedId of array(blocked).map(numericId).filter((id) => userIds.has(id) && id !== blockerId)) {
      await client.query(`INSERT INTO public.lc_user_blocks (blocker_id,blocked_id)
        VALUES ($1,$2) ON CONFLICT DO NOTHING`, [blockerId, blockedId]);
    }
  }
  for (const request of array(legacy.friendRequests)) {
    const fromId = numericId(request.fromUserId), toId = numericId(request.toUserId), id = numericId(request.id);
    if (!id || !userIds.has(fromId) || !userIds.has(toId) || fromId === toId) continue;
    await client.query(`INSERT INTO public.lc_friend_requests (id,from_user_id,to_user_id,status,created_at,data)
      VALUES ($1,$2,$3,$4,$5,$6::jsonb) ON CONFLICT (id) DO UPDATE SET status=EXCLUDED.status,data=EXCLUDED.data`,
    [id, fromId, toId, String(request.status || "pending"), asDate(request.createdAt), JSON.stringify(request)]);
  }
  for (const report of array(legacy.userReports)) {
    const reporterId = numericId(report.reporterId || report.userId), reportedId = numericId(report.reportedUserId || report.targetUserId);
    if (!userIds.has(reporterId) || !userIds.has(reportedId)) continue;
    await client.query(`INSERT INTO public.lc_user_reports (reporter_id,reported_user_id,reason,status,created_at,data)
      VALUES ($1,$2,$3,$4,$5,$6::jsonb)`, [reporterId, reportedId, String(report.reason || ""), String(report.status || "open"), asDate(report.createdAt), JSON.stringify(report)]);
  }

  const groups = object(legacy.privateGroups);
  const conversationIndex = new Map();
  for (const [ownerKey, chats] of Object.entries(object(legacy.conversations))) {
    const ownerId = numericId(ownerKey);
    if (!userIds.has(ownerId)) continue;
    const owner = userById.get(ownerId);
    for (const [friendKey, rawMessages] of Object.entries(object(chats))) {
      const messages = array(rawMessages);
      if (!messages.length) continue;
      const peerId = parseUserFriendKey(friendKey);
      const groupId = friendKey.startsWith("group-") ? friendKey : null;
      const group = groupId ? groups[friendKey.replace(/^group-/, "")] : null;
      const conversationId = peerId
        ? `direct:${Math.min(ownerId, peerId)}:${Math.max(ownerId, peerId)}`
        : groupId || (friendKey === "luna" ? `bot:${ownerId}` : `legacy:${ownerId}:${friendKey}`);
      const kind = peerId ? "direct" : groupId ? "group" : friendKey === "luna" ? "bot" : "legacy";
      let memberIds = peerId ? [ownerId, peerId].filter((id) => userIds.has(id))
        : group ? array(group.memberIds).map(numericId).filter((id) => userIds.has(id)) : [ownerId];
      if (!memberIds.includes(ownerId)) memberIds.push(ownerId);
      const known = conversationIndex.get(conversationId) || { kind, group, memberIds: new Set(), ownerId, title: group?.name || null, createdAt: group?.createdAt || owner?.createdAt };
      memberIds.forEach((id) => known.memberIds.add(id));
      conversationIndex.set(conversationId, known);
      await client.query(`INSERT INTO public.lc_conversations (id,kind,owner_id,title,created_at,data)
        VALUES ($1,$2,$3,$4,$5,$6::jsonb)
        ON CONFLICT (id) DO UPDATE SET kind=EXCLUDED.kind,title=EXCLUDED.title,data=EXCLUDED.data`,
      [conversationId, kind, userIds.has(ownerId) ? ownerId : null, group?.name || null, asDate(group?.createdAt || owner?.createdAt), JSON.stringify(group || {})]);
      for (const memberId of memberIds) {
        await client.query(`INSERT INTO public.lc_conversation_members (conversation_id,user_id)
          VALUES ($1,$2) ON CONFLICT DO NOTHING`, [conversationId, memberId]);
      }
      for (const [index, message] of messages.entries()) {
        const messageId = String(message.id || stableLegacyMessageId(conversationId, ownerId, index, message));
        const senderId = numericId(message.fromUserId)
          || (message.from === "me" ? ownerId
            : peerId ? peerId
              : group ? resolveAuthor({ author: message.from })
                : null);
        const msgData = { ...message };
        for (const key of ["id", "text", "sentAt", "readAt", "from", "fromUserId"]) delete msgData[key];
        await client.query(`
          INSERT INTO public.lc_messages (id,conversation_id,sender_id,content,sent_at,edited_at,data)
          VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)
          ON CONFLICT (id) DO UPDATE SET conversation_id=EXCLUDED.conversation_id,
            sender_id=COALESCE(EXCLUDED.sender_id,public.lc_messages.sender_id),content=EXCLUDED.content,
            sent_at=EXCLUDED.sent_at,edited_at=EXCLUDED.edited_at,data=EXCLUDED.data
        `, [messageId, conversationId, userIds.has(senderId) ? senderId : null, String(message.text || ""), asDate(message.sentAt, owner?.createdAt), message.editedAt ? asDate(message.editedAt) : null, JSON.stringify(msgData)]);
        await client.query(`INSERT INTO public.lc_message_receipts (message_id,user_id,read_at)
          VALUES ($1,$2,$3) ON CONFLICT (message_id,user_id) DO UPDATE SET read_at=COALESCE(EXCLUDED.read_at,public.lc_message_receipts.read_at)`,
        [messageId, ownerId, message.readAt ? asDate(message.readAt) : null]);
      }
    }
  }
  for (const [conversationId, entry] of conversationIndex) {
    await client.query(`INSERT INTO public.lc_conversations (id,kind,owner_id,title,created_at,data)
      VALUES ($1,$2,$3,$4,$5,$6::jsonb) ON CONFLICT (id) DO UPDATE SET kind=EXCLUDED.kind,title=EXCLUDED.title,data=EXCLUDED.data`,
    [conversationId, entry.kind, userIds.has(entry.ownerId) ? entry.ownerId : null, entry.title, asDate(entry.createdAt), JSON.stringify(entry.group || {})]);
    for (const memberId of entry.memberIds) {
      await client.query(`INSERT INTO public.lc_conversation_members (conversation_id,user_id)
        VALUES ($1,$2) ON CONFLICT DO NOTHING`, [conversationId, memberId]);
    }
  }

  for (const [userKey, entries] of Object.entries(object(legacy.notifications))) {
    const userId = numericId(userKey);
    if (!userIds.has(userId)) continue;
    for (const notification of array(entries)) {
      const id = numericId(notification.id);
      if (!id) continue;
      const data = { ...notification };
      for (const key of ["id", "type", "read", "createdAt"]) delete data[key];
      await client.query(`INSERT INTO public.lc_notifications (id,user_id,type,is_read,created_at,data)
        VALUES ($1,$2,$3,$4,$5,$6::jsonb)
        ON CONFLICT (id) DO UPDATE SET user_id=EXCLUDED.user_id,type=EXCLUDED.type,is_read=EXCLUDED.is_read,created_at=EXCLUDED.created_at,data=EXCLUDED.data`,
      [id, userId, String(notification.type || "general"), Boolean(notification.read), asDate(notification.createdAt), JSON.stringify(data)]);
    }
  }

  for (const community of array(legacy.communities)) {
    const ownerId = numericId(community.ownerId);
    const data = { ...community };
    for (const key of ["id", "ownerId", "name", "visibility", "createdAt"]) delete data[key];
    await client.query(`INSERT INTO public.lc_communities (id,owner_id,name,visibility,created_at,data)
      VALUES ($1,$2,$3,$4,$5,$6::jsonb)
      ON CONFLICT (id) DO UPDATE SET owner_id=EXCLUDED.owner_id,name=EXCLUDED.name,visibility=EXCLUDED.visibility,created_at=EXCLUDED.created_at,data=EXCLUDED.data`,
    [String(community.id), userIds.has(ownerId) ? ownerId : null, String(community.name || "Comunidade"), String(community.visibility || "public"), asDate(community.createdAt), JSON.stringify(data)]);
    const memberIds = new Set(array(community.members).map(numericId).filter((id) => userIds.has(id)));
    if (userIds.has(ownerId)) memberIds.add(ownerId);
    const roles = object(community.roles);
    for (const memberId of memberIds) {
      await client.query(`INSERT INTO public.lc_community_members (community_id,user_id,role,status,joined_at,data)
        VALUES ($1,$2,$3,'active',$4,'{}'::jsonb)
        ON CONFLICT (community_id,user_id) DO UPDATE SET role=EXCLUDED.role,status=EXCLUDED.status`,
      [String(community.id), memberId, String(roles[memberId] || (memberId === ownerId ? "owner" : "member")), asDate(object(community.memberJoinedAt)[memberId], community.createdAt)]);
    }
    for (const pendingId of array(community.pendingJoins).map(numericId).filter((id) => userIds.has(id))) {
      await client.query(`INSERT INTO public.lc_community_members (community_id,user_id,role,status,joined_at,data)
        VALUES ($1,$2,'member','pending',$3,'{}'::jsonb)
        ON CONFLICT (community_id,user_id) DO UPDATE SET status='pending'`, [String(community.id), pendingId, asDate(community.createdAt)]);
    }
    for (const post of array(community.posts)) {
      const postId = numericId(post.id);
      if (!postId) throw new Error(`Post da comunidade ${community.id} sem ID; backfill cancelado.`);
      const postData = { ...post };
      for (const key of ["id", "text", "createdAt", "authorId", "comments"]) delete postData[key];
      await client.query(`INSERT INTO public.lc_community_posts (id,community_id,author_id,content,created_at,data)
        VALUES ($1,$2,$3,$4,$5,$6::jsonb)
        ON CONFLICT (id) DO UPDATE SET community_id=EXCLUDED.community_id,author_id=EXCLUDED.author_id,content=EXCLUDED.content,created_at=EXCLUDED.created_at,data=EXCLUDED.data`,
      [postId, String(community.id), userIds.has(numericId(post.authorId)) ? numericId(post.authorId) : null, String(post.text || ""), asDate(post.createdAt, community.createdAt), JSON.stringify(postData)]);
      for (const comment of array(post.comments)) {
        const commentId = numericId(comment.id);
        if (!commentId) throw new Error(`Comentário de comunidade ${postId} sem ID; backfill cancelado.`);
        await client.query(`INSERT INTO public.lc_community_comments (id,post_id,author_id,content,created_at,data)
          VALUES ($1,$2,$3,$4,$5,$6::jsonb)
          ON CONFLICT (id) DO UPDATE SET post_id=EXCLUDED.post_id,author_id=EXCLUDED.author_id,content=EXCLUDED.content,created_at=EXCLUDED.created_at,data=EXCLUDED.data`,
        [commentId, postId, userIds.has(resolveAuthor(comment)) ? resolveAuthor(comment) : null, String(comment.text || ""), asDate(comment.createdAt, post.createdAt || community.createdAt), JSON.stringify(comment)]);
      }
    }
    for (const topic of array(community.forumTopics)) {
      const topicId = numericId(topic.id);
      if (!topicId) throw new Error(`Tópico da comunidade ${community.id} sem ID; backfill cancelado.`);
      const topicData = { ...topic };
      for (const key of ["id", "title", "createdAt", "authorId", "comments"]) delete topicData[key];
      await client.query(`INSERT INTO public.lc_forum_topics (id,community_id,author_id,title,created_at,data)
        VALUES ($1,$2,$3,$4,$5,$6::jsonb)
        ON CONFLICT (id) DO UPDATE SET community_id=EXCLUDED.community_id,author_id=EXCLUDED.author_id,title=EXCLUDED.title,created_at=EXCLUDED.created_at,data=EXCLUDED.data`,
      [topicId, String(community.id), userIds.has(numericId(topic.authorId)) ? numericId(topic.authorId) : null, String(topic.title || "Tópico sem título"), asDate(topic.createdAt, community.createdAt), JSON.stringify(topicData)]);
      for (const comment of array(topic.comments)) {
        const commentId = numericId(comment.id);
        if (!commentId) throw new Error(`Comentário do tópico ${topicId} sem ID; backfill cancelado.`);
        await client.query(`INSERT INTO public.lc_forum_comments (id,topic_id,author_id,content,created_at,data)
          VALUES ($1,$2,$3,$4,$5,$6::jsonb)
          ON CONFLICT (id) DO UPDATE SET topic_id=EXCLUDED.topic_id,author_id=EXCLUDED.author_id,content=EXCLUDED.content,created_at=EXCLUDED.created_at,data=EXCLUDED.data`,
        [commentId, topicId, userIds.has(resolveAuthor(comment)) ? resolveAuthor(comment) : null, String(comment.text || ""), asDate(comment.createdAt, topic.createdAt || community.createdAt), JSON.stringify(comment)]);
      }
    }
  }

  for (const ad of array(legacy.ads)) {
    const data = { ...ad };
    for (const key of ["id", "ownerId", "status", "startsAt", "endsAt", "createdAt"]) delete data[key];
    await client.query(`INSERT INTO public.lc_ads (id,owner_id,status,starts_at,ends_at,created_at,data)
      VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)
      ON CONFLICT (id) DO UPDATE SET owner_id=EXCLUDED.owner_id,status=EXCLUDED.status,starts_at=EXCLUDED.starts_at,ends_at=EXCLUDED.ends_at,created_at=EXCLUDED.created_at,data=EXCLUDED.data`,
    [String(ad.id), userIds.has(numericId(ad.ownerId)) ? numericId(ad.ownerId) : null, String(ad.status || "pending"), ad.startsAt ? asDate(ad.startsAt) : null, ad.endsAt ? asDate(ad.endsAt) : null, asDate(ad.createdAt), JSON.stringify(data)]);
  }
  for (const report of array(legacy.bugReports)) {
    const id = numericId(report.id), userId = numericId(report.userId);
    if (!id) throw new Error("Relato de bug sem ID numérico; backfill cancelado.");
    const data = { ...report };
    for (const key of ["id", "userId", "status", "createdAt"]) delete data[key];
    await client.query(`INSERT INTO public.lc_bug_reports (id,user_id,status,created_at,data)
      VALUES ($1,$2,$3,$4,$5::jsonb)
      ON CONFLICT (id) DO UPDATE SET user_id=EXCLUDED.user_id,status=EXCLUDED.status,created_at=EXCLUDED.created_at,data=EXCLUDED.data`,
    [id, userIds.has(userId) ? userId : null, String(report.status || "open"), asDate(report.createdAt), JSON.stringify(data)]);
  }
}

async function main() {
  const client = new Client({ connectionString, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 10000 });
  await client.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
    const result = await client.query("SELECT data, updated_at FROM public.lobbychat_state WHERE id=$1 FOR SHARE", ["main"]);
    if (!result.rows[0]?.data) throw new Error("O estado legado 'main' não foi encontrado.");
    const legacy = object(result.rows[0].data);
    const sourceUpdatedAt = result.rows[0].updated_at;
    const userRows = await client.query("SELECT id FROM public.lc_users");
    const userIds = new Set(userRows.rows.map((row) => Number(row.id)));
    const legacyUserIds = new Set(array(legacy.users).map((user) => numericId(user.id)).filter(Boolean));
    for (const id of legacyUserIds) if (!userIds.has(id)) throw new Error("Migre o domínio de usuários antes dos demais domínios.");
    const userById = new Map(array(legacy.users).map((user) => [numericId(user.id), user]));
    const plan = makePlan(legacy);
    if (!process.argv.includes("--apply")) {
      console.log(JSON.stringify({ mode: "dry-run", sourceUpdatedAt, plan, writes: 0 }));
      await client.query("ROLLBACK");
      return;
    }
    await importSnapshot(client, legacy, userIds, userById);
    await client.query(`INSERT INTO public.lc_schema_migrations (version)
      VALUES ('202611170003_social_backfill') ON CONFLICT (version) DO NOTHING`);
    await client.query("COMMIT");
    const verified = await client.query(`SELECT
      (SELECT count(*)::int FROM public.lc_posts) AS posts,
      (SELECT count(*)::int FROM public.lc_post_comments) AS post_comments,
      (SELECT count(*)::int FROM public.lc_friendships) AS friendships,
      (SELECT count(*)::int FROM public.lc_follows) AS follows,
      (SELECT count(*)::int FROM public.lc_user_blocks) AS blocks,
      (SELECT count(*)::int FROM public.lc_conversations) AS conversations,
      (SELECT count(*)::int FROM public.lc_messages) AS messages,
      (SELECT count(*)::int FROM public.lc_notifications) AS notifications,
      (SELECT count(*)::int FROM public.lc_communities) AS communities,
      (SELECT count(*)::int FROM public.lc_community_members) AS community_members,
      (SELECT count(*)::int FROM public.lc_community_posts) AS community_posts,
      (SELECT count(*)::int FROM public.lc_forum_topics) AS forum_topics,
      (SELECT count(*)::int FROM public.lc_ads) AS ads,
      (SELECT count(*)::int FROM public.lc_bug_reports) AS bug_reports,
      (SELECT count(*)::int FROM public.lc_schema_migrations WHERE version='202611170003_social_backfill') AS migration_record`);
    console.log(JSON.stringify({ mode: "applied", sourceUpdatedAt, imported: plan, relational: verified.rows[0] }));
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    throw error;
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(JSON.stringify({ error: error.message, code: error.code || null }));
  process.exitCode = 1;
});
