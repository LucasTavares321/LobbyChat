const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { normalizeHistory, nextVersion } = require("./release-version");

const APP_DIR = __dirname;
const READY_FILE = path.join(APP_DIR, ".publish-ready.json");
const RELEASE_ROOT = path.join(APP_DIR, ".releases");
const PUBLISH_KEY_FILE = path.join(APP_DIR, ".publish-key");
const HISTORY_FILE = path.join(APP_DIR, ".release-history.json");
const COPY_OPTIONS = { recursive: true, filter: (src) => !/(?:\.env(?:\..*)?|\.publish-key|\.publish-ready\.json|\.publish-status\.json|\.production-release\.json|\.production\.pid|\.releases|\.production-data|\.staging-data)$/.test(src) };

function safeResolve(root, relative) {
  const resolved = path.resolve(root, relative);
  if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) throw new Error("Caminho de release invalido.");
  return resolved;
}

function readReady() {
  try {
    const value = JSON.parse(fs.readFileSync(READY_FILE, "utf8"));
    return value && typeof value.releaseId === "string" && typeof value.token === "string" ? value : null;
  } catch { return null; }
}

function status() {
  const ready = readReady();
  const persisted = readHistory();
  const currentRelease = persisted.at(-1) || null;
  const seenVersions = new Set();
  const versions = persisted.slice().reverse().filter((entry) => {
    if (seenVersions.has(entry.releaseId)) return false;
    seenVersions.add(entry.releaseId);
    return true;
  }).map((entry) => ({ ...entry, isCurrent: entry.releaseId === currentRelease?.releaseId }));
  return {
    configured: fs.existsSync(path.join(APP_DIR, ".production-release.json")) && fs.existsSync(path.join(APP_DIR, ".production.pid")) && fs.existsSync(path.resolve(APP_DIR, "..", ".env")),
    ready: Boolean(ready && ready.releaseId && fs.existsSync(path.join(RELEASE_ROOT, ready.releaseId))),
    releaseId: ready?.releaseId || null,
    createdAt: ready?.createdAt || null,
    currentRelease,
    previousRelease: persisted.length > 1 ? persisted.at(-2) : null,
    rollbackAvailable: persisted.length > 1 && fs.existsSync(safeResolve(RELEASE_ROOT, persisted.at(-2).releaseId)),
    versions,
    nextVersion: nextVersion(persisted)
  };
}

function readHistory() {
  try {
    const rows = JSON.parse(fs.readFileSync(HISTORY_FILE, "utf8"));
    if (Array.isArray(rows)) {
      const releases = rows.filter((row) => row && typeof row.releaseId === "string" && fs.existsSync(safeResolve(RELEASE_ROOT, row.releaseId)));
      const normalized = normalizeHistory(releases);
      if (JSON.stringify(releases) !== JSON.stringify(normalized)) fs.writeFileSync(HISTORY_FILE, JSON.stringify(normalized));
      return normalized;
    }
  } catch {}
  try {
    const current = JSON.parse(fs.readFileSync(path.join(APP_DIR, ".production-release.json"), "utf8"));
    if (current?.releaseId && fs.existsSync(safeResolve(RELEASE_ROOT, current.releaseId))) {
      const baseline = normalizeHistory([{ releaseId: current.releaseId, deployedAt: current.publishedAt || null, action: "baseline" }]);
      fs.writeFileSync(HISTORY_FILE, JSON.stringify(baseline));
      return baseline;
    }
  } catch {}
  return [];
}

function releaseFilesFrom(source) {
  return [
    ...fs.readdirSync(source).filter((entry) => /\.(?:js|cjs|css|html)$/.test(entry) && entry !== "staging-server.js"),
    "package.json", "package-lock.json", "players-games.json", "assets", "supabase"
  ];
}

function snapshotFrom(sourceDir, { hideStagingControls = false } = {}) {
  const source = path.resolve(sourceDir);
  const files = releaseFilesFrom(source);
  const releaseId = new Date().toISOString().replace(/[:.]/g, "-") + "-" + crypto.randomBytes(4).toString("hex");
  const releaseDir = safeResolve(RELEASE_ROOT, releaseId);
  fs.mkdirSync(releaseDir, { recursive: true });
  try {
    for (const entry of files) {
      const from = safeResolve(source, entry);
      if (!fs.existsSync(from)) throw new Error(`Arquivo do site ausente: ${entry}`);
      fs.cpSync(from, safeResolve(releaseDir, entry), COPY_OPTIONS);
    }
    if (hideStagingControls) {
      const indexPath = path.join(releaseDir, "index.html");
      const html = fs.readFileSync(indexPath, "utf8").replace(/\s*<!-- STAGING-PUBLISH-CONTROL-START -->[\s\S]*?<!-- STAGING-PUBLISH-CONTROL-END -->\s*/g, "\n");
      fs.writeFileSync(indexPath, html);
    }
    return { releaseId, createdAt: new Date().toISOString() };
  } catch (error) {
    fs.rmSync(releaseDir, { recursive: true, force: true });
    throw error;
  }
}

function prepare() {
  const release = snapshotFrom(APP_DIR, { hideStagingControls: true });
  const token = crypto.randomBytes(32).toString("hex");
  fs.writeFileSync(READY_FILE, JSON.stringify({ ...release, token }), { mode: 0o600 });
  return status();
}

async function publish({ token, requestId }) {
  const ready = readReady();
  if (!ready || !token || !crypto.timingSafeEqual(Buffer.from(token), Buffer.from(ready.token))) {
    const error = new Error("Prepare primeiro a publicacao nesta sessao."); error.status = 409; throw error;
  }
  const helper = path.join(APP_DIR, "publish-local.js");
  const child = spawn(process.execPath, [helper, ready.releaseId, requestId || crypto.randomUUID()], {
    cwd: APP_DIR,
    windowsHide: true,
    detached: true,
    stdio: "ignore",
    env: { ...process.env, LOBBYCHAT_PUBLISH_KEY: getPublishKey() }
  });
  child.unref();
  return { accepted: true, message: "Publicacao iniciada. O servidor publico vai reiniciar e validar a nova versao." };
}

function getPublishKey() {
  if (!fs.existsSync(PUBLISH_KEY_FILE)) {
    fs.writeFileSync(PUBLISH_KEY_FILE, crypto.randomBytes(48).toString("hex"), { mode: 0o600, flag: "wx" });
  }
  return fs.readFileSync(PUBLISH_KEY_FILE, "utf8").trim();
}

function prepareAndPublish() {
  if (!fs.existsSync(path.join(APP_DIR, ".production-release.json")) || !fs.existsSync(path.join(APP_DIR, ".production.pid"))) {
    const error = new Error("O publicador local ainda nao foi configurado para este servidor de producao."); error.status = 503; throw error;
  }
  const ready = prepare();
  const statusPath = path.join(APP_DIR, ".publish-status.json");
  const next = { state: "starting", releaseId: ready.releaseId, startedAt: new Date().toISOString() };
  fs.writeFileSync(statusPath, JSON.stringify(next), { mode: 0o600 });
  const child = spawn(process.execPath, [path.join(APP_DIR, "publish-local.js"), ready.releaseId, crypto.randomUUID()], {
    cwd: APP_DIR,
    env: { ...process.env, LOBBYCHAT_PUBLISH_KEY: getPublishKey() },
    windowsHide: true,
    detached: true,
    stdio: "ignore"
  });
  child.unref();
  return { accepted: true, ...status() };
}

function rollbackTo(releaseId) {
  const deployment = status();
  if (!deployment.configured) { const error = new Error("O publicador local ainda nao foi configurado."); error.status = 503; throw error; }
  if (typeof releaseId !== "string" || !deployment.versions.some((entry) => entry.releaseId === releaseId)) { const error = new Error("A versao selecionada nao existe no historico."); error.status = 404; throw error; }
  if (deployment.currentRelease?.releaseId === releaseId) { const error = new Error("Esta versao ja esta publicada atualmente."); error.status = 409; throw error; }
  const requestId = crypto.randomUUID();
  const target = releaseId;
  const statusPath = path.join(APP_DIR, ".publish-status.json");
  fs.writeFileSync(statusPath, JSON.stringify({ state: "starting-rollback", action: "rollback", releaseId: target, startedAt: new Date().toISOString() }), { mode: 0o600 });
  const child = spawn(process.execPath, [path.join(APP_DIR, "publish-local.js"), target, requestId, "rollback"], {
    cwd: APP_DIR,
    env: { ...process.env, LOBBYCHAT_PUBLISH_KEY: getPublishKey() },
    windowsHide: true,
    detached: true,
    stdio: "ignore"
  });
  child.unref();
  return { accepted: true, targetRelease: target };
}

function readPublishStatus() {
  try { return JSON.parse(fs.readFileSync(path.join(APP_DIR, ".publish-status.json"), "utf8")); }
  catch { return { state: "idle" }; }
}

module.exports = { prepare, snapshotFrom, publish, prepareAndPublish, rollbackTo, readPublishStatus, status, getPublishKey };
