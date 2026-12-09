// Staging-only backfill for saved feed posts. Dry-run by default.
const fs = require("node:fs");
const path = require("node:path");
const { Client } = require("pg");
const { collectPostSavesSnapshot, writePostSavesSnapshot } = require("../relational-post-saves");

const root = path.resolve(__dirname, "..");
const configLine = fs.readFileSync(path.join(root, ".staging-db.env"), "utf8")
  .split(/\r?\n/).find((line) => line.startsWith("STAGING_SUPABASE_DATABASE_URL="));
const connectionString = configLine?.slice("STAGING_SUPABASE_DATABASE_URL=".length).trim();
if (!connectionString || connectionString.includes("[YOUR-PASSWORD]")) throw new Error("Configure uma URI válida em .staging-db.env.");

async function main() {
  const client = new Client({ connectionString, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 10000 });
  await client.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
    const state = await client.query("SELECT data,updated_at FROM public.lobbychat_state WHERE id='main' FOR SHARE");
    if (!state.rows[0]?.data) throw new Error("Estado legado main não encontrado.");
    const table = await client.query("SELECT to_regclass('public.lc_post_saves') AS post_saves");
    if (!table.rows[0]?.post_saves) throw new Error("A tabela lc_post_saves ainda não existe.");
    const snapshot = collectPostSavesSnapshot(state.rows[0].data);
    const existing = await client.query("SELECT count(*)::int AS post_saves FROM public.lc_post_saves");
    if (!process.argv.includes("--apply")) {
      await client.query("ROLLBACK");
      console.log(JSON.stringify({ mode: "dry-run", sourceUpdatedAt: state.rows[0].updated_at,
        plannedPostSaves: snapshot.length, currentRelationalRows: existing.rows[0].post_saves, writes: 0 }));
      return;
    }
    if (Number(existing.rows[0].post_saves) > 0 && !process.argv.includes("--force")) {
      throw new Error("lc_post_saves já contém registros. Revise o dry-run; use --force apenas para reconciliar com lobbychat_state.");
    }
    await writePostSavesSnapshot(client, snapshot);
    await client.query(`INSERT INTO public.lc_schema_migrations (version,applied_at)
      VALUES ('202611170012_post_saves_backfill',NOW()) ON CONFLICT (version) DO UPDATE SET applied_at=EXCLUDED.applied_at`);
    await client.query("COMMIT");
    const verified = await client.query(`SELECT count(*)::int AS post_saves,
      (SELECT count(*)::int FROM public.lc_schema_migrations WHERE version='202611170012_post_saves_backfill') AS migration_record
      FROM public.lc_post_saves`);
    console.log(JSON.stringify({ mode: "applied", imported: snapshot.length, relational: verified.rows[0] }));
  } catch (error) { try { await client.query("ROLLBACK"); } catch {} throw error; }
  finally { await client.end(); }
}
main().catch((error) => { console.error(JSON.stringify({ error: error.message, code: error.code || null })); process.exitCode = 1; });
