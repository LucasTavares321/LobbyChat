// Staging-only user-report and bug-report backfill. Dry-run by default.
const fs = require("node:fs");
const path = require("node:path");
const { Client } = require("pg");
const { collectReportsSnapshot, writeReportsSnapshot } = require("../relational-reports");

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
      const schema = fs.readFileSync(path.join(root, "supabase", "migrations", "202611170011_reports_schema.sql"), "utf8");
      await client.query(schema);
      console.log(JSON.stringify({ mode: "schema-applied", migration: "202611170011_reports_schema" }));
      return;
    }
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
    const state = await client.query("SELECT data,updated_at FROM public.lobbychat_state WHERE id='main' FOR SHARE");
    if (!state.rows[0]?.data) throw new Error("Estado legado main não encontrado.");
    const columns = await client.query(`SELECT count(*)::int AS columns FROM information_schema.columns
      WHERE table_schema='public' AND table_name='lc_user_reports' AND column_name='external_id'`);
    if (!columns.rows[0]?.columns) throw new Error("Aplique primeiro a migração 202611170011_reports_schema.sql no banco staging.");
    const tables = await client.query("SELECT to_regclass('public.lc_user_reports') AS user_reports,to_regclass('public.lc_bug_reports') AS bug_reports");
    if (!tables.rows[0]?.user_reports || !tables.rows[0]?.bug_reports) throw new Error("As tabelas relacionais de denúncias não existem.");
    const snapshot = collectReportsSnapshot(state.rows[0].data);
    const plan = { userReports: snapshot.userReports.length, bugReports: snapshot.bugReports.length };
    const current = await client.query("SELECT (SELECT count(*)::int FROM public.lc_user_reports) user_reports,(SELECT count(*)::int FROM public.lc_bug_reports) bug_reports");
    if (!process.argv.includes("--apply")) {
      await client.query("ROLLBACK");
      console.log(JSON.stringify({ mode: "dry-run", sourceUpdatedAt: state.rows[0].updated_at, plan, currentRelationalRows: current.rows[0], writes: 0 }));
      return;
    }
    if (Object.values(current.rows[0]).some((count) => Number(count) > 0) && !process.argv.includes("--force")) {
      throw new Error("As tabelas de denúncias já contêm registros. Revise o dry-run; use --force apenas se deseja reconciliá-las com lobbychat_state.");
    }
    await writeReportsSnapshot(client, snapshot);
    await client.query(`INSERT INTO public.lc_schema_migrations (version,applied_at)
      VALUES ('202611170011_reports_backfill',NOW()) ON CONFLICT (version) DO UPDATE SET applied_at=EXCLUDED.applied_at`);
    await client.query("COMMIT");
    const verified = await client.query(`SELECT
      (SELECT count(*)::int FROM public.lc_user_reports) user_reports,
      (SELECT count(*)::int FROM public.lc_bug_reports) bug_reports,
      (SELECT count(*)::int FROM public.lc_schema_migrations WHERE version='202611170011_reports_backfill') migration_record`);
    console.log(JSON.stringify({ mode: "applied", imported: plan, relational: verified.rows[0] }));
  } catch (error) { try { await client.query("ROLLBACK"); } catch {} throw error; }
  finally { await client.end(); }
}
main().catch((error) => { console.error(JSON.stringify({ error: error.message, code: error.code || null })); process.exitCode = 1; });
