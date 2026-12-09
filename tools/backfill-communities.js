// Staging-only community and forum backfill. Dry-run by default; --apply replaces
// the relational community domain from lobbychat_state in a single transaction.
const fs = require("node:fs");
const path = require("node:path");
const { Client } = require("pg");

const root = path.resolve(__dirname, "..");
const configLine = fs.readFileSync(path.join(root, ".staging-db.env"), "utf8")
  .split(/\r?\n/).find((line) => line.startsWith("STAGING_SUPABASE_DATABASE_URL="));
const connectionString = configLine?.slice("STAGING_SUPABASE_DATABASE_URL=".length).trim();
if (!connectionString || connectionString.includes("[YOUR-PASSWORD]")) throw new Error("Configure uma URI válida em .staging-db.env.");

const object = (v) => v && typeof v === "object" && !Array.isArray(v) ? v : {};
const array = (v) => Array.isArray(v) ? v : [];
const asDate = (v) => { const d = v ? new Date(v) : new Date(0); return Number.isNaN(d.getTime()) ? new Date(0) : d; };
const validId = (v) => Number.isSafeInteger(Number(v)) && Number(v) > 0 ? Number(v) : null;

function collect(legacy, validUsers) {
  const users = array(legacy.users);
  const names = new Map(users.map((user) => [String(user.name || "").toLowerCase(), validId(user.id)]));
  const slugs = new Map(users.map((user) => [String(user.slug || "").toLowerCase(), validId(user.id)]));
  const resolveAuthor = (item, fallback = null) => {
    const id = validId(item?.authorId);
    if (validUsers.has(id)) return id;
    return validUsers.has(slugs.get(String(item?.authorSlug || "").toLowerCase())) ? slugs.get(String(item.authorSlug).toLowerCase())
      : validUsers.has(names.get(String(item?.author || "").toLowerCase())) ? names.get(String(item.author).toLowerCase()) : fallback;
  };
  const result = { communities: [], members: [], posts: [], comments: [], topics: [], forumComments: [] };
  const seen = { communities: new Set(), posts: new Set(), comments: new Set(), topics: new Set(), forumComments: new Set() };
  const uniqueId = (kind, raw, label) => {
    const id = validId(raw);
    if (!id || seen[kind].has(id)) throw new Error(`${label} sem ID válido ou repetido (${raw}).`);
    seen[kind].add(id); return id;
  };
  for (const community of array(legacy.communities)) {
    const id = String(community?.id || "").trim();
    if (!id || seen.communities.has(id)) throw new Error(`ID de comunidade ausente ou repetido: ${id || "(vazio)"}.`);
    seen.communities.add(id);
    const ownerId = validId(community.ownerId);
    const data = { ...community };
    for (const key of ["id", "ownerId", "name", "visibility", "createdAt", "members", "pendingJoins", "roles", "memberJoinedAt", "posts", "forumTopics"]) delete data[key];
    result.communities.push({ id, ownerId: validUsers.has(ownerId) ? ownerId : null, name: String(community.name || "Comunidade"),
      visibility: String(community.visibility || "public"), createdAt: asDate(community.createdAt), data });
    const states = new Map();
    for (const id of array(community.members).map(validId)) if (validUsers.has(id)) states.set(id, "active");
    for (const id of array(community.pendingJoins).map(validId)) if (validUsers.has(id)) states.set(id, "pending");
    if (validUsers.has(ownerId)) states.set(ownerId, "active");
    const roles = object(community.roles), joined = object(community.memberJoinedAt);
    for (const [userId, status] of states) result.members.push({ communityId: id, userId,
      role: String(roles[userId] || (userId === ownerId ? "owner" : "member")), status,
      joinedAt: asDate(joined[userId] || community.createdAt), data: {} });
    for (const post of array(community.posts)) {
      const postId = uniqueId("posts", post?.id, `Post da comunidade ${id}`);
      const postData = { ...post };
      for (const key of ["id", "authorId", "text", "createdAt", "comments"]) delete postData[key];
      result.posts.push({ id: postId, communityId: id, authorId: resolveAuthor(post, validUsers.has(ownerId) ? ownerId : null),
        content: String(post.text || ""), createdAt: asDate(post.createdAt || community.createdAt), data: postData });
      for (const comment of array(post.comments)) {
        const commentId = uniqueId("comments", comment?.id, `Comentário do post ${postId}`);
        const commentData = { ...comment };
        for (const key of ["id", "authorId", "text", "createdAt"]) delete commentData[key];
        result.comments.push({ id: commentId, postId, authorId: resolveAuthor(comment), content: String(comment.text || ""),
          createdAt: asDate(comment.createdAt || post.createdAt || community.createdAt), data: commentData });
      }
    }
    for (const topic of array(community.forumTopics)) {
      const topicId = uniqueId("topics", topic?.id, `Tópico da comunidade ${id}`);
      const topicData = { ...topic };
      for (const key of ["id", "authorId", "title", "createdAt", "comments"]) delete topicData[key];
      result.topics.push({ id: topicId, communityId: id, authorId: resolveAuthor(topic, validUsers.has(ownerId) ? ownerId : null),
        title: String(topic.title || "Tópico sem título"), createdAt: asDate(topic.createdAt || community.createdAt), data: topicData });
      for (const comment of array(topic.comments)) {
        const commentId = uniqueId("forumComments", comment?.id, `Comentário do tópico ${topicId}`);
        const commentData = { ...comment };
        for (const key of ["id", "authorId", "text", "createdAt"]) delete commentData[key];
        result.forumComments.push({ id: commentId, topicId, authorId: resolveAuthor(comment), content: String(comment.text || ""),
          createdAt: asDate(comment.createdAt || topic.createdAt || community.createdAt), data: commentData });
      }
    }
  }
  return result;
}

async function main() {
  const client = new Client({ connectionString, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 10000 });
  await client.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
    const state = await client.query("SELECT data,updated_at FROM public.lobbychat_state WHERE id='main' FOR SHARE");
    if (!state.rows[0]?.data) throw new Error("Estado legado main não encontrado.");
    const userRows = await client.query("SELECT id FROM public.lc_users");
    const validUsers = new Set(userRows.rows.map((row) => Number(row.id)));
    for (const user of array(object(state.rows[0].data).users)) if (!validUsers.has(Number(user.id))) throw new Error("Migre usuários/perfis antes das comunidades.");
    const plan = collect(object(state.rows[0].data), validUsers);
    const counts = Object.fromEntries(Object.entries(plan).map(([key, rows]) => [key, rows.length]));
    if (!process.argv.includes("--apply")) {
      await client.query("ROLLBACK");
      console.log(JSON.stringify({ mode: "dry-run", sourceUpdatedAt: state.rows[0].updated_at, plan: counts, writes: 0 }));
      return;
    }
    for (const table of ["lc_forum_comments", "lc_forum_topics", "lc_community_comments", "lc_community_posts", "lc_community_members", "lc_communities"]) await client.query(`DELETE FROM public.${table}`);
    for (const item of plan.communities) await client.query("INSERT INTO public.lc_communities (id,owner_id,name,visibility,created_at,data) VALUES ($1,$2,$3,$4,$5,$6::jsonb)", [item.id, item.ownerId, item.name, item.visibility, item.createdAt, JSON.stringify(item.data)]);
    for (const item of plan.members) await client.query("INSERT INTO public.lc_community_members (community_id,user_id,role,status,joined_at,data) VALUES ($1,$2,$3,$4,$5,$6::jsonb)", [item.communityId, item.userId, item.role, item.status, item.joinedAt, JSON.stringify(item.data)]);
    for (const item of plan.posts) await client.query("INSERT INTO public.lc_community_posts (id,community_id,author_id,content,created_at,data) VALUES ($1,$2,$3,$4,$5,$6::jsonb)", [item.id, item.communityId, item.authorId, item.content, item.createdAt, JSON.stringify(item.data)]);
    for (const item of plan.comments) await client.query("INSERT INTO public.lc_community_comments (id,post_id,author_id,content,created_at,data) VALUES ($1,$2,$3,$4,$5,$6::jsonb)", [item.id, item.postId, item.authorId, item.content, item.createdAt, JSON.stringify(item.data)]);
    for (const item of plan.topics) await client.query("INSERT INTO public.lc_forum_topics (id,community_id,author_id,title,created_at,data) VALUES ($1,$2,$3,$4,$5,$6::jsonb)", [item.id, item.communityId, item.authorId, item.title, item.createdAt, JSON.stringify(item.data)]);
    for (const item of plan.forumComments) await client.query("INSERT INTO public.lc_forum_comments (id,topic_id,author_id,content,created_at,data) VALUES ($1,$2,$3,$4,$5,$6::jsonb)", [item.id, item.topicId, item.authorId, item.content, item.createdAt, JSON.stringify(item.data)]);
    await client.query("INSERT INTO public.lc_schema_migrations (version,applied_at) VALUES ('202611170008_communities_backfill',NOW()) ON CONFLICT (version) DO UPDATE SET applied_at=EXCLUDED.applied_at");
    await client.query("COMMIT");
    const verified = await client.query(`SELECT (SELECT count(*)::int FROM public.lc_communities) communities,
      (SELECT count(*)::int FROM public.lc_community_members) members,(SELECT count(*)::int FROM public.lc_community_posts) posts,
      (SELECT count(*)::int FROM public.lc_community_comments) comments,(SELECT count(*)::int FROM public.lc_forum_topics) topics,
      (SELECT count(*)::int FROM public.lc_forum_comments) forum_comments,
      (SELECT count(*)::int FROM public.lc_schema_migrations WHERE version='202611170008_communities_backfill') migration_record`);
    console.log(JSON.stringify({ mode: "applied", imported: counts, relational: verified.rows[0] }));
  } catch (error) { try { await client.query("ROLLBACK"); } catch {} throw error; }
  finally { await client.end(); }
}
main().catch((error) => { console.error(JSON.stringify({ error: error.message, code: error.code || null })); process.exitCode = 1; });
