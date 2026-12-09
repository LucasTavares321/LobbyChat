const object = (value) => value && typeof value === "object" && !Array.isArray(value) ? value : {};
const array = (value) => Array.isArray(value) ? value : [];

function collectGameStatsSnapshot(data = {}) {
  const users = new Set(array(data.users).map((user) => Number(user.id)).filter((id) => Number.isSafeInteger(id) && id > 0));
  const seen = new Set();
  const stats = [];
  for (const [ownerId, rows] of Object.entries(object(data.stats))) {
    const userId = Number(ownerId);
    if (!users.has(userId)) continue;
    for (const row of array(rows)) {
      const game = String(row?.game || "").trim();
      if (!game) continue;
      const gameKey = game.toLocaleLowerCase("pt-BR");
      const key = `${userId}:${gameKey}`;
      if (seen.has(key)) throw new Error(`Estatística de jogo duplicada (${game}) para o usuário ${userId}; sincronização relacional cancelada.`);
      seen.add(key);
      const data = { ...row };
      for (const field of ["game", "hours", "achievements", "rank"]) delete data[field];
      stats.push({ userId, game, gameKey, hours: Math.max(0, Number(row.hours) || 0),
        achievements: Math.max(0, Math.floor(Number(row.achievements) || 0)), rank: String(row.rank || ""), data });
    }
  }
  return stats.sort((a, b) => a.userId - b.userId || a.gameKey.localeCompare(b.gameKey));
}

async function writeGameStatsSnapshot(client, snapshot) {
  if (!Array.isArray(snapshot)) throw new Error("Snapshot de estatísticas por jogo inválido; sincronização cancelada.");
  // Reconcile the whole small per-user stats collection so removed games and
  // users with an empty list cannot linger in the relational table.
  await client.query("DELETE FROM public.lc_user_game_stats");
  for (const item of snapshot) await client.query(`INSERT INTO public.lc_user_game_stats
    (user_id,game_key,game_name,hours,achievements,rank,data)
    VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)
    ON CONFLICT (user_id,game_key) DO UPDATE SET game_name=EXCLUDED.game_name,hours=EXCLUDED.hours,
    achievements=EXCLUDED.achievements,rank=EXCLUDED.rank,data=EXCLUDED.data`,
  [item.userId, item.gameKey, item.game, item.hours, item.achievements, item.rank, JSON.stringify(item.data)]);
}

async function ensureGameStatsSchema(client, data) {
  const baseTables = await client.query(`SELECT to_regclass('public.lc_users') AS users,
    to_regclass('public.lc_schema_migrations') AS migrations,
    to_regclass('public.lobbychat_state') AS legacy_state`);
  if (!baseTables.rows[0]?.users || !baseTables.rows[0]?.migrations || !baseTables.rows[0]?.legacy_state) {
    throw new Error("As tabelas base do PostgreSQL ainda não estão instaladas.");
  }
  await client.query(`CREATE TABLE IF NOT EXISTS public.lc_user_game_stats (
    user_id BIGINT NOT NULL REFERENCES public.lc_users(id) ON DELETE CASCADE,
    game_key TEXT NOT NULL,
    game_name TEXT NOT NULL,
    hours NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (hours >= 0),
    achievements INTEGER NOT NULL DEFAULT 0 CHECK (achievements >= 0),
    rank TEXT NOT NULL DEFAULT '',
    data JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, game_key)
  )`);
  await client.query("CREATE INDEX IF NOT EXISTS lc_user_game_stats_game_idx ON public.lc_user_game_stats (game_key)");
  await client.query("CREATE INDEX IF NOT EXISTS lc_user_game_stats_user_idx ON public.lc_user_game_stats (user_id)");
  await client.query("ALTER TABLE public.lc_user_game_stats ENABLE ROW LEVEL SECURITY");
  await client.query("REVOKE ALL PRIVILEGES ON TABLE public.lc_user_game_stats FROM PUBLIC, anon, authenticated");
  await client.query(`INSERT INTO public.lc_schema_migrations (version,applied_at)
    VALUES ('202611170013_game_stats_schema',NOW()) ON CONFLICT (version) DO NOTHING`);

  const backfill = await client.query(`SELECT 1 FROM public.lc_schema_migrations
    WHERE version='202611170013_game_stats_backfill'`);
  if (!backfill.rows.length) {
    await writeGameStatsSnapshot(client, collectGameStatsSnapshot(data));
    await client.query(`INSERT INTO public.lc_schema_migrations (version,applied_at)
      VALUES ('202611170013_game_stats_backfill',NOW())
      ON CONFLICT (version) DO UPDATE SET applied_at=EXCLUDED.applied_at`);
  }
}

function hydrateGameStats(legacyData, rows) {
  const stats = Object.fromEntries(Object.keys(object(legacyData.stats)).map((userId) => [userId, []]));
  const relationalIds = new Set();
  for (const row of rows) {
    const userId = Number(row.user_id);
    relationalIds.add(userId);
    if (!stats[userId]) stats[userId] = [];
    const data = object(row.data);
    stats[userId].push({ ...data, game: String(row.game_name || ""), hours: Number(row.hours) || 0,
      achievements: Number(row.achievements) || 0, rank: String(row.rank || "") });
  }
  // Empty relational collections replace stale legacy arrays too.
  for (const id of relationalIds) stats[id] ||= [];
  return { ...legacyData, stats };
}

module.exports = { collectGameStatsSnapshot, writeGameStatsSnapshot, ensureGameStatsSchema, hydrateGameStats };
