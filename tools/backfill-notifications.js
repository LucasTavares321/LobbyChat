// Staging-only notifications backfill. Dry-run by default; --apply replaces
// lc_notifications from the current legacy state in one transaction.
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

function collect(legacy, validUsers) {
  const result = [], ids = new Set();
  for (const [ownerKey, entries] of Object.entries(object(legacy.notifications))) {
    const userId = Number(ownerKey);
    if (!validUsers.has(userId)) continue;
    for (const notification of array(entries).slice(0, 60)) {
      const id = Number(notification?.id);
      if (!Number.isSafeInteger(id) || id < 1) throw new Error(`Notificação sem ID numérico para usuário ${userId}.`);
      if (ids.has(id)) throw new Error(`ID de notificação duplicado: ${id}.`);
      ids.add(id);
      const data = { ...notification };
      for (const key of ["id", "type", "read", "createdAt"]) delete data[key];
      result.push({ id, userId, type: String(notification.type || "general"), read: Boolean(notification.read),
        createdAt: asDate(notification.createdAt), data });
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
    const users = await client.query("SELECT id FROM public.lc_users");
    const validUsers = new Set(users.rows.map((row) => Number(row.id)));
    for (const user of array(object(state.rows[0].data).users)) {
      if (!validUsers.has(Number(user.id))) throw new Error("Migre usuários e perfis antes das notificações.");
    }
    const rows = collect(object(state.rows[0].data), validUsers);
    const plan = { notifications: rows.length, users: new Set(rows.map((row) => row.userId)).size };
    if (!process.argv.includes("--apply")) {
      await client.query("ROLLBACK");
      console.log(JSON.stringify({ mode: "dry-run", sourceUpdatedAt: state.rows[0].updated_at, plan, writes: 0 }));
      return;
    }
    await client.query("DELETE FROM public.lc_notifications");
    for (const row of rows) await client.query(`INSERT INTO public.lc_notifications (id,user_id,type,is_read,created_at,data)
      VALUES ($1,$2,$3,$4,$5,$6::jsonb)`, [row.id, row.userId, row.type, row.read, row.createdAt, JSON.stringify(row.data)]);
    await client.query(`INSERT INTO public.lc_schema_migrations (version,applied_at)
      VALUES ('202611170007_notifications_backfill',NOW()) ON CONFLICT (version) DO UPDATE SET applied_at=EXCLUDED.applied_at`);
    await client.query("COMMIT");
    const verified = await client.query(`SELECT count(*)::int AS notifications,
      count(DISTINCT user_id)::int AS users,
      (SELECT count(*)::int FROM public.lc_schema_migrations WHERE version='202611170007_notifications_backfill') AS migration_record
      FROM public.lc_notifications`);
    console.log(JSON.stringify({ mode: "applied", imported: plan, relational: verified.rows[0] }));
  } catch (error) { try { await client.query("ROLLBACK"); } catch {} throw error; }
  finally { await client.end(); }
}
main().catch((error) => { console.error(JSON.stringify({ error: error.message, code: error.code || null })); process.exitCode = 1; });
