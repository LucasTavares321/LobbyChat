// Start a local preview with isolated data and all production integrations disabled.
const path = require("node:path");
const crypto = require("node:crypto");
const fs = require("node:fs");

const dataDir = path.join(__dirname, ".staging-data");
const databaseConfigPath = path.join(__dirname, ".staging-db.env");
const port = process.env.STAGING_PORT || "3335";

function readStagingDatabaseUrl() {
  if (process.env.STAGING_SUPABASE_DATABASE_URL) return process.env.STAGING_SUPABASE_DATABASE_URL.trim();
  if (!fs.existsSync(databaseConfigPath)) return "";
  const entry = fs.readFileSync(databaseConfigPath, "utf8")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.startsWith("STAGING_SUPABASE_DATABASE_URL="));
  return entry
    ? entry.slice("STAGING_SUPABASE_DATABASE_URL=".length).trim().replace(/^(["'])(.*)\1$/, "$2")
    : "";
}

process.env.NODE_ENV = "development";
process.env.PORT = port;
process.env.BIND_HOST = "127.0.0.1";
process.env.DATA_FILE = path.join(dataDir, "gamer-data.json");
process.env.UPLOAD_DIR = path.join(dataDir, "uploads");
const jwtSecretPath = path.join(dataDir, "jwt-secret");
if (!fs.existsSync(jwtSecretPath)) fs.writeFileSync(jwtSecretPath, crypto.randomBytes(32).toString("hex"), { flag: "wx", mode: 0o600 });
process.env.JWT_SECRET = fs.readFileSync(jwtSecretPath, "utf8").trim();
process.env.PUBLIC_APP_URL = `http://127.0.0.1:${port}`;
process.env.DISCORD_REDIRECT_URI = `http://127.0.0.1:${port}/api/auth/discord/callback`;
process.env.ENABLE_STAGING_PUBLISH = "true";
process.env.STAGING_PUBLIC_ORIGIN = "https://staging.lobbychat.com.br";
// Staging only connects when an explicitly named staging URL is provided.
// Production's SUPABASE_DATABASE_URL / DATABASE_URL are never inherited here.
process.env.SUPABASE_DATABASE_URL = readStagingDatabaseUrl();
process.env.DATABASE_URL = "";

// Empty values are intentional: server.js loads .env only for unset variables.
for (const key of [
  "R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET", "R2_PUBLIC_URL",
  "SMTP_HOST", "SMTP_USER", "SMTP_PASS", "SUPPORT_EMAIL",
  "GOOGLE_CLIENT_ID", "GOOGLE_OAUTH_CLIENT_ID",
  "DISCORD_CLIENT_ID", "DISCORD_CLIENT_SECRET",
  "PAGBANK_TOKEN", "PAGBANK_PUBLIC_URL"
]) {
  process.env[key] = "";
}
process.env.PAGBANK_ENV = "sandbox";
process.env.PAGBANK_ENABLE_PRODUCTION = "false";

console.log(`Ambiente de teste isolado: http://127.0.0.1:${port}`);
console.log(process.env.SUPABASE_DATABASE_URL
  ? "Banco: Supabase/Postgres configurado exclusivamente para staging; PagBank, SMTP e R2 desativados."
  : "Banco: arquivo local separado; PagBank: sem credenciais; SMTP e R2: desativados.");
require("./server.js");
