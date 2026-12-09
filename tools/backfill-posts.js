// Repeatable staging-only backfill for feed posts, comments and likes.
// Dry-run by default; pass --apply to write. Production credentials are never used.
const fs = require("node:fs");
const path = require("node:path");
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
const asDate = (value, fallback) => {
  const date = value ? new Date(value) : new Date(fallback || 0);
  return Number.isNaN(date.getTime()) ? new Date(fallback || 0) : date;
};

function planSnapshot(legacy, userIds) {
  const entries = Object.entries(object(legacy.posts)).flatMap(([ownerKey, posts]) => {
    const ownerId = numericId(ownerKey);
    return ownerId && userIds.has(ownerId) ? array(posts).map((post) => ({ ownerId, post })) : [];
  });
  return {
    posts: entries.length,
    comments: entries.reduce((count, { post }) => count + array(post.comments).length, 0),
    postLikes: entries.reduce((count, { post }) => count + array(post.likedBy).length, 0),
    commentLikes: entries.reduce((count, { post }) => count + array(post.comments).reduce((total, comment) => total + array(comment.likedBy).length, 0), 0)
  };
}

async function importPosts(client, legacy, userIds, users) {
  const userBySlug = new Map(users.map((user) => [String(user.slug || "").toLowerCase(), numericId(user.id)]));
  const userByName = new Map(users.map((user) => [String(user.name || "").toLowerCase(), numericId(user.id)]));
  const postIds = [];
  const commentIds = [];

  for (const [ownerKey, rawPosts] of Object.entries(object(legacy.posts))) {
    const ownerId = numericId(ownerKey);
    if (!userIds.has(ownerId)) continue;
    for (const post of array(rawPosts)) {
      const postId = numericId(post.id);
      const authorId = numericId(post.authorId) || ownerId;
      if (!postId || !userIds.has(authorId)) throw new Error("Publicação com ID ou autor inválido; transação cancelada.");
      postIds.push(postId);
      const visibility = post.isPrivate ? "private" : post.isFriendsOnly ? "friends" : "public";
      const data = { ...post };
      for (const key of ["id", "authorId", "text", "comments", "likedBy", "likes", "createdAt", "systemType", "isPrivate", "isFriendsOnly"]) delete data[key];
      await client.query(`
        INSERT INTO public.lc_posts (id,author_id,content,visibility,system_type,created_at,data)
        VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)
        ON CONFLICT (id) DO UPDATE SET author_id=EXCLUDED.author_id,content=EXCLUDED.content,
          visibility=EXCLUDED.visibility,system_type=EXCLUDED.system_type,created_at=EXCLUDED.created_at,data=EXCLUDED.data
      `, [postId, authorId, String(post.text || ""), visibility, post.systemType || null, asDate(post.createdAt), JSON.stringify(data)]);

      for (const comment of array(post.comments)) {
        const commentId = numericId(comment.id);
        const commentAuthorId = numericId(comment.authorId)
          || userBySlug.get(String(comment.authorSlug || "").toLowerCase())
          || userByName.get(String(comment.author || "").toLowerCase())
          || authorId;
        if (!commentId || !userIds.has(commentAuthorId)) throw new Error(`Comentário sem ID ou autor reconhecido na publicação ${postId}; transação cancelada.`);
        commentIds.push(commentId);
        const commentData = { ...comment };
        for (const key of ["id", "postId", "parentCommentId", "authorId", "author", "authorSlug", "text", "createdAt", "likedBy", "likes"]) delete commentData[key];
        const parentCommentId = comment.parentCommentId == null ? null : numericId(comment.parentCommentId);
        if (comment.parentCommentId != null && !parentCommentId) throw new Error(`Comentário ${commentId} tem resposta inválida; transação cancelada.`);
        await client.query(`
          INSERT INTO public.lc_post_comments (id,post_id,author_id,parent_comment_id,content,created_at,data)
          VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)
          ON CONFLICT (id) DO UPDATE SET post_id=EXCLUDED.post_id,author_id=EXCLUDED.author_id,
            parent_comment_id=EXCLUDED.parent_comment_id,content=EXCLUDED.content,created_at=EXCLUDED.created_at,data=EXCLUDED.data
        `, [commentId, postId, commentAuthorId, parentCommentId, String(comment.text || ""), asDate(comment.createdAt, post.createdAt), JSON.stringify(commentData)]);
      }
    }
  }

  // Rebuild only reactions for feed posts; this does not touch friend, chat,
  // community or other social-domain tables.
  await client.query("DELETE FROM public.lc_post_reactions");
  for (const [ownerKey, rawPosts] of Object.entries(object(legacy.posts))) {
    const ownerId = numericId(ownerKey);
    if (!userIds.has(ownerId)) continue;
    for (const post of array(rawPosts)) {
      const postId = numericId(post.id);
      for (const userId of array(post.likedBy).map(numericId).filter((id) => userIds.has(id))) {
        await client.query("INSERT INTO public.lc_post_reactions (post_id,user_id,reaction) VALUES ($1,$2,'like') ON CONFLICT DO NOTHING", [postId, userId]);
      }
      for (const comment of array(post.comments)) {
        const commentId = numericId(comment.id);
        for (const userId of array(comment.likedBy).map(numericId).filter((id) => userIds.has(id))) {
          await client.query("INSERT INTO public.lc_post_reactions (post_id,user_id,reaction) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING", [postId, userId, `comment:${commentId}:like`]);
        }
      }
    }
  }
  await client.query("DELETE FROM public.lc_post_comments WHERE NOT (id=ANY($1::bigint[]))", [commentIds]);
  await client.query("DELETE FROM public.lc_posts WHERE NOT (id=ANY($1::bigint[]))", [postIds]);
}

async function main() {
  const client = new Client({ connectionString, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 10000 });
  await client.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
    const result = await client.query("SELECT data,updated_at FROM public.lobbychat_state WHERE id=$1 FOR SHARE", ["main"]);
    if (!result.rows[0]?.data) throw new Error("O estado legado 'main' não foi encontrado.");
    const legacy = object(result.rows[0].data);
    const users = array(legacy.users);
    const userRows = await client.query("SELECT id FROM public.lc_users");
    const userIds = new Set(userRows.rows.map((row) => Number(row.id)));
    for (const user of users) {
      const id = numericId(user.id);
      if (!id || !userIds.has(id)) throw new Error("Migre usuários e perfis antes das publicações.");
    }
    const plan = planSnapshot(legacy, userIds);
    const apply = process.argv.includes("--apply");
    if (!apply) {
      await client.query("ROLLBACK");
      console.log(JSON.stringify({ mode: "dry-run", sourceUpdatedAt: result.rows[0].updated_at, plan, writes: 0 }));
      return;
    }

    await importPosts(client, legacy, userIds, users);
    await client.query(`INSERT INTO public.lc_schema_migrations (version,applied_at)
      VALUES ('202611170004_posts_backfill',NOW())
      ON CONFLICT (version) DO UPDATE SET applied_at=EXCLUDED.applied_at`);
    await client.query("COMMIT");
    const verified = await client.query(`SELECT
      (SELECT count(*)::int FROM public.lc_posts) AS posts,
      (SELECT count(*)::int FROM public.lc_post_comments) AS comments,
      (SELECT count(*)::int FROM public.lc_post_reactions) AS reactions`);
    console.log(JSON.stringify({ mode: "applied", imported: plan, relational: verified.rows[0] }));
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
