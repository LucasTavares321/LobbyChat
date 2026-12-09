// Staging-only ad and advertiser campaign backfill. Dry-run by default.
const fs = require("node:fs");
const path = require("node:path");
const { Client } = require("pg");
const { collectAdsSnapshot, writeAdsSnapshot } = require("../relational-ads");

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
    const table = await client.query("SELECT to_regclass('public.lc_ads') AS ads");
    if (!table.rows[0]?.ads) throw new Error("Aplique primeiro a migração relacional inicial, que cria lc_ads.");
    const legacy = state.rows[0].data;
    const ads = collectAdsSnapshot(legacy);
    const plan = { ads: ads.length, advertiserCampaigns: ads.filter((ad) => ad.ownerId != null).length,
      adminAds: ads.filter((ad) => ad.ownerId == null).length,
      paidCampaigns: ads.filter((ad) => ad.status === "active" || ad.status === "paused").length };
    const existing = await client.query("SELECT count(*)::int AS ads FROM public.lc_ads");
    if (!process.argv.includes("--apply")) {
      await client.query("ROLLBACK");
      console.log(JSON.stringify({ mode: "dry-run", sourceUpdatedAt: state.rows[0].updated_at, plan,
        currentRelationalAds: existing.rows[0].ads, writes: 0 }));
      return;
    }
    if (Number(existing.rows[0].ads) > 0 && !process.argv.includes("--force")) {
      throw new Error("lc_ads já contém dados. Revise o dry-run; use --force apenas se deseja reconciliar com lobbychat_state.");
    }
    await writeAdsSnapshot(client, ads);
    await client.query(`INSERT INTO public.lc_schema_migrations (version,applied_at)
      VALUES ('202611170010_ads_backfill',NOW()) ON CONFLICT (version) DO UPDATE SET applied_at=EXCLUDED.applied_at`);
    await client.query("COMMIT");
    const verified = await client.query(`SELECT count(*)::int AS ads,count(*) FILTER (WHERE owner_id IS NOT NULL)::int AS advertiser_campaigns,
      count(*) FILTER (WHERE owner_id IS NULL)::int AS admin_ads,
      (SELECT count(*)::int FROM public.lc_schema_migrations WHERE version='202611170010_ads_backfill') AS migration_record
      FROM public.lc_ads`);
    console.log(JSON.stringify({ mode: "applied", imported: plan, relational: verified.rows[0] }));
  } catch (error) { try { await client.query("ROLLBACK"); } catch {} throw error; }
  finally { await client.end(); }
}
main().catch((error) => { console.error(JSON.stringify({ error: error.message, code: error.code || null })); process.exitCode = 1; });
