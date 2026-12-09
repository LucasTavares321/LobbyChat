// Staging-only badges, inventory, wallet, store catalog, and purchase history backfill.
// Dry-run by default; --apply imports the current compatibility JSON in one transaction.
const fs = require("node:fs");
const path = require("node:path");
const { Client } = require("pg");
const { collectEconomySnapshot, writeEconomySnapshot } = require("../relational-economy");

const root = path.resolve(__dirname, "..");
const configLine = fs.readFileSync(path.join(root, ".staging-db.env"), "utf8")
  .split(/\r?\n/).find((line) => line.startsWith("STAGING_SUPABASE_DATABASE_URL="));
const connectionString = configLine?.slice("STAGING_SUPABASE_DATABASE_URL=".length).trim();
if (!connectionString || connectionString.includes("[YOUR-PASSWORD]")) throw new Error("Configure uma URI válida em .staging-db.env.");

async function main() {
  const client = new Client({ connectionString, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 10000 });
  await client.connect();
  try {
    if (process.argv.includes("--schema")) {
      const schema = fs.readFileSync(path.join(root, "supabase", "migrations", "202611170009_economy_schema.sql"), "utf8");
      await client.query(schema);
      console.log(JSON.stringify({ mode: "schema-applied", migration: "202611170009_economy_schema" }));
      return;
    }
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
    const state = await client.query("SELECT data,updated_at FROM public.lobbychat_state WHERE id='main' FOR SHARE");
    if (!state.rows[0]?.data) throw new Error("Estado legado main não encontrado.");
    const tables = await client.query(`SELECT to_regclass('public.lc_users') AS users,to_regclass('public.lc_store_items') AS items,
      to_regclass('public.lc_user_inventory') AS inventory,to_regclass('public.lc_wallet_transactions') AS transactions,
      to_regclass('public.lc_achievements') AS achievements,to_regclass('public.lc_user_achievements') AS user_achievements,
      to_regclass('public.lc_user_wallets') AS wallets`);
    if (Object.values(tables.rows[0] || {}).some((value) => !value)) throw new Error("Aplique primeiro a migração 202611170009_economy_schema.sql no banco staging.");
    const users = await client.query("SELECT id FROM public.lc_users");
    const userIds = new Set(users.rows.map((row) => Number(row.id)));
    const legacy = state.rows[0].data;
    for (const user of Array.isArray(legacy.users) ? legacy.users : []) if (!userIds.has(Number(user.id))) {
      throw new Error("Migre usuários/perfis antes do saldo, inventário e badges.");
    }
    const snapshot = collectEconomySnapshot(legacy, [], {});
    const plan = Object.fromEntries(Object.entries(snapshot).map(([key, rows]) => [key, rows.length]));
    const existing = await client.query(`SELECT
      (SELECT count(*)::int FROM public.lc_user_wallets) wallets,
      (SELECT count(*)::int FROM public.lc_store_items) store_items,
      (SELECT count(*)::int FROM public.lc_user_inventory) inventory,
      (SELECT count(*)::int FROM public.lc_wallet_transactions) wallet_transactions,
      (SELECT count(*)::int FROM public.lc_achievements) achievements,
      (SELECT count(*)::int FROM public.lc_user_achievements) user_achievements`);
    if (!process.argv.includes("--apply")) {
      await client.query("ROLLBACK");
      console.log(JSON.stringify({ mode: "dry-run", sourceUpdatedAt: state.rows[0].updated_at, plan, currentRelationalRows: existing.rows[0], writes: 0 }));
      return;
    }
    if (Object.values(existing.rows[0]).some((count) => Number(count) > 0) && !process.argv.includes("--force")) {
      throw new Error("As tabelas de loja/conquistas já têm dados. Revise o dry-run; use --force apenas se deseja reconciliar esses dados com lobbychat_state.");
    }
    await writeEconomySnapshot(client, snapshot);
    await client.query(`INSERT INTO public.lc_schema_migrations (version,applied_at)
      VALUES ('202611170009_economy_backfill',NOW()) ON CONFLICT (version) DO UPDATE SET applied_at=EXCLUDED.applied_at`);
    await client.query("COMMIT");
    const verified = await client.query(`SELECT
      (SELECT count(*)::int FROM public.lc_user_wallets) wallets,
      (SELECT count(*)::int FROM public.lc_store_items) store_items,
      (SELECT count(*)::int FROM public.lc_user_inventory) inventory,
      (SELECT count(*)::int FROM public.lc_wallet_transactions) wallet_transactions,
      (SELECT count(*)::int FROM public.lc_achievements) achievements,
      (SELECT count(*)::int FROM public.lc_user_achievements) user_achievements,
      (SELECT count(*)::int FROM public.lc_schema_migrations WHERE version='202611170009_economy_backfill') migration_record`);
    console.log(JSON.stringify({ mode: "applied", imported: plan, relational: verified.rows[0] }));
  } catch (error) { try { await client.query("ROLLBACK"); } catch {} throw error; }
  finally { await client.end(); }
}
main().catch((error) => { console.error(JSON.stringify({ error: error.message, code: error.code || null })); process.exitCode = 1; });
