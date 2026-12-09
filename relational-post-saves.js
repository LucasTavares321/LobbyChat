const array = (value) => Array.isArray(value) ? value : [];
const asDate = (value) => { const date = value ? new Date(value) : new Date(0); return Number.isNaN(date.getTime()) ? new Date(0) : date; };

function collectPostSavesSnapshot(data = {}) {
  const userIds = new Set(array(data.users).map((user) => Number(user.id)).filter((id) => Number.isSafeInteger(id) && id > 0));
  const postIds = new Set(Object.values(data.posts && typeof data.posts === "object" ? data.posts : {})
    .flatMap(array).map((post) => Number(post.id)).filter((id) => Number.isSafeInteger(id) && id > 0));
  const saves = new Map();
  const add = (userId, postId, createdAt) => {
    userId = Number(userId); postId = Number(postId);
    if (!userIds.has(userId) || !postIds.has(postId)) return;
    const key = `${userId}:${postId}`;
    if (!saves.has(key)) saves.set(key, { userId, postId, createdAt: asDate(createdAt) });
  };
  array(data.postSaves).forEach((save) => add(save?.userId, save?.postId, save?.createdAt));
  array(data.users).forEach((user) => {
    array(user.savedPosts || user.savedPostIds).forEach((postId) => add(user.id, postId, null));
  });
  return [...saves.values()].sort((a, b) => a.userId - b.userId || a.postId - b.postId);
}

async function writePostSavesSnapshot(client, snapshot) {
  if (!Array.isArray(snapshot)) throw new Error("Snapshot de posts salvos inválido; sincronização cancelada.");
  await client.query("DELETE FROM public.lc_post_saves");
  for (const save of snapshot) {
    await client.query(`INSERT INTO public.lc_post_saves (post_id,user_id,created_at)
      VALUES ($1,$2,$3) ON CONFLICT (post_id,user_id) DO UPDATE SET created_at=EXCLUDED.created_at`,
    [save.postId, save.userId, save.createdAt]);
  }
}

function hydratePostSaves(legacyData, rows) {
  const postSaves = rows.map((row) => ({ userId: Number(row.user_id), postId: Number(row.post_id),
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : null }));
  return { ...legacyData, postSaves };
}

module.exports = { collectPostSavesSnapshot, hydratePostSaves, writePostSavesSnapshot };
