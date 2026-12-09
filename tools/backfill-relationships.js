// Repeatable staging-only backfill for friendships, follows, blocks and requests.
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
const asDate = (value) => {
  const date = value ? new Date(value) : new Date();
  return Number.isNaN(date.getTime()) ? new Date() : date;
};
const parseFriendKey = (value) => {
  const match = /^user-(\d+)$/.exec(String(value || ""));
  return match ? numericId(match[1]) : null;
};

function collectSnapshot(legacy, userIds) {
  const friendships = new Map();
  for (const [ownerKey, entries] of Object.entries(object(legacy.friends))) {
    const ownerId = numericId(ownerKey);
    if (!userIds.has(ownerId)) continue;
    for (const friend of array(entries)) {
      const otherId = numericId(friend?.userId) || parseFriendKey(friend?.id);
      if (!otherId || !userIds.has(otherId) || ownerId === otherId) continue;
      const a = Math.min(ownerId, otherId), b = Math.max(ownerId, otherId);
      const key = `${a}:${b}`;
      const current = friendships.get(key);
      if (!current || (!current.createdAt && friend.createdAt)) friendships.set(key, { a, b, createdAt: friend.createdAt || null });
    }
  }
  const follows = new Set();
  for (const [followedKey, entries] of Object.entries(object(legacy.follows))) {
    const followedId = numericId(followedKey);
    if (!userIds.has(followedId)) continue;
    for (const followerId of array(entries).map(numericId)) {
      if (followerId && userIds.has(followerId) && followerId !== followedId) follows.add(`${followerId}:${followedId}`);
    }
  }
  const blocks = new Set();
  for (const [blockerKey, entries] of Object.entries(object(legacy.userBlocks))) {
    const blockerId = numericId(blockerKey);
    if (!userIds.has(blockerId)) continue;
    for (const blockedId of array(entries).map(numericId)) {
      if (blockedId && userIds.has(blockedId) && blockedId !== blockerId) blocks.add(`${blockerId}:${blockedId}`);
    }
  }
  const requests = [];
  const requestIds = new Set();
  for (const request of array(legacy.friendRequests)) {
    const id = numericId(request.id), fromId = numericId(request.fromUserId), toId = numericId(request.toUserId);
    if (!id || requestIds.has(id) || !userIds.has(fromId) || !userIds.has(toId) || fromId === toId) continue;
    requestIds.add(id);
    requests.push({ id, fromId, toId, status: String(request.status || "pending"), createdAt: request.createdAt || null, data: request });
  }
  return { friendships: [...friendships.values()], follows: [...follows], blocks: [...blocks], requests };
}

async function replaceRelationships(client, snapshot) {
  await client.query("DELETE FROM public.lc_friend_requests");
  await client.query("DELETE FROM public.lc_follows");
  await client.query("DELETE FROM public.lc_user_blocks");
  await client.query("DELETE FROM public.lc_friendships");
  for (const friendship of snapshot.friendships) {
    await client.query("INSERT INTO public.lc_friendships (user_a_id,user_b_id,created_at) VALUES ($1,$2,$3)",
      [friendship.a, friendship.b, asDate(friendship.createdAt)]);
  }
  for (const key of snapshot.follows) {
    const [followerId, followedId] = key.split(":").map(Number);
    await client.query("INSERT INTO public.lc_follows (follower_id,followed_id) VALUES ($1,$2)", [followerId, followedId]);
  }
  for (const key of snapshot.blocks) {
    const [blockerId, blockedId] = key.split(":").map(Number);
    await client.query("INSERT INTO public.lc_user_blocks (blocker_id,blocked_id) VALUES ($1,$2)", [blockerId, blockedId]);
  }
  for (const request of snapshot.requests) {
    await client.query(`INSERT INTO public.lc_friend_requests (id,from_user_id,to_user_id,status,created_at,data)
      VALUES ($1,$2,$3,$4,$5,$6::jsonb)`,
    [request.id, request.fromId, request.toId, request.status, asDate(request.createdAt), JSON.stringify(request.data)]);
  }
}

async function main() {
  const client = new Client({ connectionString, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 10000 });
  await client.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
    const result = await client.query("SELECT data,updated_at FROM public.lobbychat_state WHERE id=$1 FOR SHARE", ["main"]);
    if (!result.rows[0]?.data) throw new Error("O estado legado 'main' não foi encontrado.");
    const legacy = object(result.rows[0].data);
    const userIds = new Set(array(legacy.users).map((user) => numericId(user.id)).filter(Boolean));
    const relationalUsers = await client.query("SELECT id FROM public.lc_users");
    const importedUserIds = new Set(relationalUsers.rows.map((row) => Number(row.id)));
    for (const userId of userIds) if (!importedUserIds.has(userId)) throw new Error("Migre usuários e perfis antes das relações sociais.");

    const snapshot = collectSnapshot(legacy, userIds);
    const plan = {
      friendships: snapshot.friendships.length,
      follows: snapshot.follows.length,
      blocks: snapshot.blocks.length,
      friendRequests: snapshot.requests.length
    };
    if (!process.argv.includes("--apply")) {
      await client.query("ROLLBACK");
      console.log(JSON.stringify({ mode: "dry-run", sourceUpdatedAt: result.rows[0].updated_at, plan, writes: 0 }));
      return;
    }

    await replaceRelationships(client, snapshot);
    await client.query(`INSERT INTO public.lc_schema_migrations (version,applied_at)
      VALUES ('202611170005_relationships_backfill',NOW())
      ON CONFLICT (version) DO UPDATE SET applied_at=EXCLUDED.applied_at`);
    await client.query("COMMIT");
    const verified = await client.query(`SELECT
      (SELECT count(*)::int FROM public.lc_friendships) AS friendships,
      (SELECT count(*)::int FROM public.lc_follows) AS follows,
      (SELECT count(*)::int FROM public.lc_user_blocks) AS blocks,
      (SELECT count(*)::int FROM public.lc_friend_requests) AS friend_requests`);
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
