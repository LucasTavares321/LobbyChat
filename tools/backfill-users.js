// Copy only the users/profile domain from legacy JSON into relational staging tables.
// Dry-run by default; pass --apply to write. Never points at production credentials.
const fs = require("node:fs");
const path = require("node:path");
const { Client } = require("pg");

const root = path.resolve(__dirname, "..");
const configPath = path.join(root, ".staging-db.env");
const configLine = fs.readFileSync(configPath, "utf8")
  .split(/\r?\n/)
  .find((line) => line.startsWith("STAGING_SUPABASE_DATABASE_URL="));
const connectionString = configLine?.slice("STAGING_SUPABASE_DATABASE_URL=".length).trim();
if (!connectionString || connectionString.includes("[YOUR-PASSWORD]")) {
  throw new Error("Configure uma URI válida em .staging-db.env antes de continuar.");
}

const asObject = (value) => value && typeof value === "object" && !Array.isArray(value) ? value : {};
const asArray = (value) => Array.isArray(value) ? value : [];
const asDate = (value) => {
  const date = value ? new Date(value) : new Date(0);
  return Number.isNaN(date.getTime()) ? new Date(0) : date;
};

async function main() {
  const client = new Client({
    connectionString,
    ssl: { rejectUnauthorized: false },
    connectionTimeoutMillis: 10000
  });
  await client.connect();
  try {
    const legacyResult = await client.query("SELECT data FROM public.lobbychat_state WHERE id = $1", ["main"]);
    if (!legacyResult.rows[0]?.data) throw new Error("O estado legado 'main' não foi encontrado.");
    const legacy = asObject(legacyResult.rows[0].data);
    const users = asArray(legacy.users);
    const platforms = asObject(legacy.platforms);
    const ids = new Set();
    for (const user of users) {
      const id = Number(user?.id);
      if (!Number.isSafeInteger(id) || id < 1 || ids.has(id)) throw new Error("A origem contém ID de usuário inválido ou repetido.");
      ids.add(id);
      if (!String(user.email || "").trim() || !String(user.slug || "").trim() || !String(user.name || "").trim()) {
        throw new Error(`O usuário ${id} não possui e-mail, slug ou nome para as colunas relacionais.`);
      }
    }
    const platformRows = Object.values(platforms).reduce((sum, entries) => sum + asArray(entries).length, 0);
    const plan = { users: users.length, profiles: users.length, platforms: platformRows };
    if (!process.argv.includes("--apply")) {
      console.log(JSON.stringify({ mode: "dry-run", plan, writes: 0 }));
      return;
    }

    await client.query("BEGIN");
    try {
      for (const user of users) {
        const id = Number(user.id);
        const data = { ...user };
        for (const key of ["id", "email", "slug", "name", "passwordHash", "avatar", "bio", "games"]) delete data[key];
        await client.query(`
          INSERT INTO public.lc_users (id, email, slug, display_name, password_hash, created_at, data)
          VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
          ON CONFLICT (id) DO UPDATE SET
            email = EXCLUDED.email,
            slug = EXCLUDED.slug,
            display_name = EXCLUDED.display_name,
            password_hash = EXCLUDED.password_hash,
            created_at = EXCLUDED.created_at,
            data = EXCLUDED.data
        `, [id, String(user.email).trim().toLowerCase(), String(user.slug), String(user.name), user.passwordHash || null, asDate(user.createdAt), JSON.stringify(data)]);
        await client.query(`
          INSERT INTO public.lc_user_profiles (user_id, avatar, bio, favorite_games, data)
          VALUES ($1, $2, $3, $4, $5::jsonb)
          ON CONFLICT (user_id) DO UPDATE SET
            avatar = EXCLUDED.avatar,
            bio = EXCLUDED.bio,
            favorite_games = EXCLUDED.favorite_games,
            data = EXCLUDED.data
        `, [id, user.avatar || null, String(user.bio || ""), asArray(user.games).map(String), JSON.stringify({ source: "legacy-users", importedAt: new Date().toISOString() })]);

        for (const platform of asArray(platforms[id])) {
          const platformId = String(platform?.id || "").trim();
          if (!platformId) continue;
          await client.query(`
            INSERT INTO public.lc_user_platforms (user_id, platform_id, connected, data)
            VALUES ($1, $2, $3, $4::jsonb)
            ON CONFLICT (user_id, platform_id) DO UPDATE SET
              connected = EXCLUDED.connected,
              data = EXCLUDED.data
          `, [id, platformId, Boolean(platform.connected), JSON.stringify(platform)]);
        }
      }
      await client.query(`
        INSERT INTO public.lc_schema_migrations (version)
        VALUES ('202611170002_users_backfill')
        ON CONFLICT (version) DO NOTHING
      `);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }

    const verified = await client.query(`
      SELECT
        (SELECT count(*)::int FROM public.lc_users) AS users,
        (SELECT count(*)::int FROM public.lc_user_profiles) AS profiles,
        (SELECT count(*)::int FROM public.lc_user_platforms) AS platforms,
        (SELECT count(*)::int FROM public.lc_schema_migrations WHERE version = '202611170002_users_backfill') AS migration_record
    `);
    console.log(JSON.stringify({ mode: "applied", imported: plan, relational: verified.rows[0] }));
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(JSON.stringify({ error: error.message, code: error.code || null }));
  process.exitCode = 1;
});
