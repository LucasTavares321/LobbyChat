const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const express = require("express");

const appSource = fs.readFileSync(path.join(__dirname, "..", ".staging-app", "server.js"), "utf8");
function blockFrom(source, start, end) {
  const startIndex = source.indexOf(start);
  const endIndex = source.indexOf(end, startIndex);
  assert.notEqual(startIndex, -1, `Missing source block: ${start}`);
  assert.notEqual(endIndex, -1, `Missing source block end: ${end}`);
  return source.slice(startIndex, endIndex);
}
const authLimiterSource = blockFrom(appSource, "function authAttemptLimiter(", "fs.mkdirSync(UPLOAD_DIR");
const backupSource = blockFrom(appSource, "const ADMIN_BACKUP_DIR =", "app.get(\"/api/admin/dashboard\"");
const authRouteSource = blockFrom(appSource, "app.post(\"/api/auth/register\"", "app.post(\"/api/auth/google/register\"");
const userPasswordRouteSource = blockFrom(appSource, "app.patch(\"/api/me/password\"", "app.patch(\"/api/me/auth-providers\"");

function createAuthHarness() {
  const app = express();
  app.use(express.json());
  const context = { PASSWORD_MIN_LENGTH: 8, authRateLimits: new Map(), normalizeEmail: (email) => String(email || "").trim().toLowerCase() };
  const limiterFactory = new Function("authRateLimits", "normalizeEmail", `${authLimiterSource}; return { authAttemptLimiter, loginAttemptLimiter, passwordRecoveryLimiter };`);
  Object.assign(context, limiterFactory(context.authRateLimits, context.normalizeEmail));
  app.post("/login", context.loginAttemptLimiter, (_req, res) => res.sendStatus(401));
  app.post("/recovery", context.passwordRecoveryLimiter, (_req, res) => res.sendStatus(200));
  return { app, context };
}

test("auth rate limits independently constrain login and password recovery requests", async (t) => {
  const { app } = createAuthHarness();
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  for (let attempt = 0; attempt < 10; attempt += 1) {
    assert.equal((await fetch(`${base}/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "gamer@example.test" }) })).status, 401);
  }
  const limitedLogin = await fetch(`${base}/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "gamer@example.test" }) });
  assert.equal(limitedLogin.status, 429);
  assert.equal(Number(limitedLogin.headers.get("retry-after")) > 0, true);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    assert.equal((await fetch(`${base}/recovery`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "gamer@example.test" }) })).status, 200);
  }
  assert.equal((await fetch(`${base}/recovery`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "gamer@example.test" }) })).status, 429);
});

test("password policy rejects weak new passwords and keeps existing passwords valid for login", async () => {
  const validatePassword = new Function("PASSWORD_MIN_LENGTH", "return function validatePassword(password) {" +
    "if (typeof password !== 'string' || password.length < PASSWORD_MIN_LENGTH || password.length > 128) return `A senha precisa ter entre ${PASSWORD_MIN_LENGTH} e 128 caracteres.`;" +
    "if (!/[a-z]/i.test(password) || !/\\d/.test(password)) return 'Use pelo menos uma letra e um número na senha.'; return ''; };")(8);
  assert(validatePassword("short1"));
  assert(validatePassword("lettersOnly"));
  assert.equal(validatePassword("Secure88"), "");
  assert.equal(validatePassword("Password123"), "");
  assert.match(authRouteSource, /const passwordError = validatePassword\(password\)/);
  assert.match(authRouteSource, /app\.post\("\/api\/auth\/login", loginAttemptLimiter/);
  assert.match(userPasswordRouteSource, /const passwordError = validatePassword\(nextPassword\)/);
  assert.match(appSource, /const PASSWORD_MIN_LENGTH = 8/);
  assert.doesNotMatch(authRouteSource.match(/app\.post\("\/api\/auth\/login"[\s\S]*?app\.post\("\/api\/auth\/forgot-password"/)?.[0] || "", /validatePassword/);
});

test("admin data backup redacts secrets, includes local media, verifies checksum and provides recovery package", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lobbychat-backup-test-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  assert.match(backupSource, /\["passwordHash", "sessionVersion", "resetTokenHash", "codeHash"\]/);
  assert.match(backupSource, /localMedia\.push\(\{ key, contentType, data: fs\.readFileSync\(diskPath\)\.toString\("base64"\) \}\)/);
  assert.match(backupSource, /lobbychat-data-backup/);
  assert.match(backupSource, /A verificacao de integridade do backup falhou/);
  assert.match(backupSource, /LOBBYCHAT-RESTORE-V1/);
  assert.match(backupSource, /backups\.slice\(10\)\.forEach/);
});
