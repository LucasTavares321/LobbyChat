const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { spawn, execFileSync } = require("node:child_process");
const { normalizeHistory, nextVersion } = require("./release-version");

const APP_DIR = __dirname;
const releaseId = String(process.argv[2] || "");
const requestId = String(process.argv[3] || crypto.randomUUID());
const action = String(process.argv[4] || "publish");
const releaseDir = path.resolve(APP_DIR, ".releases", releaseId);
const releaseRoot = path.resolve(APP_DIR, ".releases") + path.sep;
const readyPath = path.join(APP_DIR, ".publish-ready.json");
const keyPath = path.join(APP_DIR, ".publish-key");
const statePath = path.join(APP_DIR, ".production-release.json");
const historyPath = path.join(APP_DIR, ".release-history.json");
const statusPath = path.join(APP_DIR, ".publish-status.json");
const port = Number(process.env.PRODUCTION_PORT || 3334);
const logPath = path.join(APP_DIR, ".publish.log");
const live = (message) => fs.appendFileSync(logPath, `${new Date().toISOString()} ${message}\n`);
let productionEnv = {};

function verifySecret() {
  const expected = fs.readFileSync(keyPath, "utf8").trim();
  const supplied = String(process.env.LOBBYCHAT_PUBLISH_KEY || "");
  if (!expected || !supplied || expected.length !== supplied.length || !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(supplied))) {
    throw new Error("Unauthorized local publish request.");
  }
}

function httpCheck(expectedRelease = null) {
  return new Promise((resolve, reject) => {
    const req = http.get({ hostname: "127.0.0.1", port, path: "/", timeout: 4000 }, (res) => {
      res.resume();
      const serving = String(res.headers["x-lobbychat-release"] || "");
      if (res.statusCode >= 200 && res.statusCode < 400 && (!expectedRelease || serving === expectedRelease)) resolve();
      else reject(new Error(`Health check returned HTTP ${res.statusCode}`));
    });
    req.on("timeout", () => req.destroy(new Error("Health check timed out")));
    req.on("error", reject);
  });
}

function findProductionListenerPid() {
  if (process.platform !== "win32") return null;
  const output = execFileSync("netstat.exe", ["-ano", "-p", "tcp"], { encoding: "utf8", windowsHide: true });
  const pids = [...output.matchAll(/^\s*TCP\s+\S+:3334\s+\S+\s+LISTENING\s+(\d+)\s*$/gim)]
    .map((match) => Number(match[1]))
    .filter((pid) => Number.isInteger(pid) && pid > 0);
  return [...new Set(pids)][0] || null;
}

function processCommandLine(pid) {
  if (process.platform !== "win32") return "";
  const command = `(Get-CimInstance Win32_Process -Filter 'ProcessId = ${pid}').CommandLine`;
  return execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", command], {
    encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"]
  }).trim();
}

function resolveProductionPid(registeredPid) {
  const listenerPid = findProductionListenerPid();
  if (!listenerPid) throw new Error(`Nenhum processo esta escutando na porta ${port}.`);
  if (listenerPid === registeredPid) return listenerPid;
  const commandLine = processCommandLine(listenerPid);
  if (!/\bserver\.js\b/i.test(commandLine)) {
    throw new Error(`A porta ${port} esta ocupada pelo processo ${listenerPid}, que nao parece ser o servidor LobbyChat; publicacao cancelada.`);
  }
  fs.writeFileSync(path.join(APP_DIR, ".production.pid"), String(listenerPid));
  live(`recovered stale production PID ${registeredPid}; validated port ${port} listener ${listenerPid}`);
  return listenerPid;
}

function startServer(serverDir = releaseDir) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["server.js"], {
      cwd: serverDir,
      windowsHide: true,
      detached: true,
      stdio: "ignore",
      env: {
        ...process.env,
        ...productionEnv,
        NODE_ENV: "production",
        PORT: String(port),
        BIND_HOST: "127.0.0.1",
        DATA_FILE: path.resolve(APP_DIR, "..", "gamer-data.json"),
        UPLOAD_DIR: path.resolve(APP_DIR, "..", "uploads"),
        LOBBYCHAT_RELEASE_ID: path.basename(serverDir),
        LOBBYCHAT_PUBLISH_KEY: ""
      }
    });
    const timeout = setTimeout(() => reject(new Error("New production process did not become ready in time.")), 15000);
    child.once("error", (error) => { clearTimeout(timeout); reject(error); });
    const started = Date.now();
    const poll = async () => {
      try { await httpCheck(path.basename(serverDir)); clearTimeout(timeout); resolve(child); }
      catch (error) {
        if (Date.now() - started > 15000) { clearTimeout(timeout); reject(error); }
        else setTimeout(poll, 500);
      }
    };
    setTimeout(poll, 500);
  });
}

async function main() {
  verifySecret();
  if (!releaseId || !releaseDir.startsWith(releaseRoot) || !fs.existsSync(path.join(releaseDir, "server.js"))) {
    throw new Error("Invalid or missing prepared release.");
  }
  const envPath = path.resolve(APP_DIR, "..", ".env");
  if (!fs.existsSync(envPath)) throw new Error("Production .env file is missing; refusing deployment.");
  productionEnv = {};
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const i = trimmed.indexOf("=");
    if (i < 1) continue;
    productionEnv[trimmed.slice(0, i).trim()] = trimmed.slice(i + 1).trim().replace(/^["']|["']$/g, "");
  }
  if (Buffer.byteLength(String(productionEnv.JWT_SECRET || "").trim(), "utf8") < 32) {
    throw new Error("Production .env must contain a JWT_SECRET of at least 32 bytes; the current release was left running.");
  }
  const productionDataFile = path.resolve(APP_DIR, "..", "gamer-data.json");
  const productionUploads = path.resolve(APP_DIR, "..", "uploads");
  if (!fs.existsSync(productionDataFile) && !productionEnv.SUPABASE_DATABASE_URL && !productionEnv.DATABASE_URL) {
    throw new Error("Production data file and database connection are both missing; refusing deployment.");
  }
  if (!fs.existsSync(productionUploads)) throw new Error("Production uploads directory is missing; refusing deployment.");
  const registeredPid = Number(fs.readFileSync(path.join(APP_DIR, ".production.pid"), "utf8"));
  if (!Number.isInteger(registeredPid) || registeredPid <= 0) throw new Error("Invalid production PID registration.");
  const currentPid = resolveProductionPid(registeredPid);
  const oldState = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, "utf8")) : null;
  const expectedCurrentRelease = oldState?.requestId === "initial-baseline" ? null : (oldState?.releaseId || null);
  await httpCheck(expectedCurrentRelease);
  fs.writeFileSync(statusPath, JSON.stringify({ state: "publishing", releaseId, startedAt: new Date().toISOString() }));
    let history = normalizeHistory((() => {
      try { const saved = JSON.parse(fs.readFileSync(historyPath, "utf8")); return Array.isArray(saved) ? saved : []; }
      catch { return []; }
    })());
    if (!history.length && oldState?.releaseId) {
      history = normalizeHistory([{ releaseId: oldState.releaseId, version: oldState.version, deployedAt: oldState.publishedAt || null, action: "baseline" }]);
    }
    const version = action === "rollback"
      ? (history.find((entry) => entry.releaseId === releaseId)?.version || "1.0.0")
      : nextVersion(history);
    const newState = { releaseId, version, publishedAt: new Date().toISOString(), requestId };
  const tempState = `${statePath}.${process.pid}.tmp`;
  fs.writeFileSync(tempState, JSON.stringify(newState), { flag: "wx" });
  fs.renameSync(tempState, statePath);
  let priorStopped = false;
  try {
    process.kill(currentPid);
    priorStopped = true;
    const stoppedAt = Date.now();
    while (Date.now() - stoppedAt < 15000) {
      try { await httpCheck(); await new Promise((resolve) => setTimeout(resolve, 250)); }
      catch { break; }
    }
    try { await httpCheck(); throw new Error("Production server is still responding after its process was stopped."); }
    catch (error) { if (error.message.includes("still responding")) throw error; }
    const child = await startServer();
    fs.writeFileSync(path.join(APP_DIR, ".production.pid"), String(child.pid));
    const publishedAt = new Date().toISOString();
    newState.action = action;
    newState.publishedAt = publishedAt;
    fs.writeFileSync(statePath, JSON.stringify(newState));
    history.push({ releaseId, version, deployedAt: publishedAt, action });
    fs.writeFileSync(historyPath, JSON.stringify(normalizeHistory(history)));
    fs.writeFileSync(statusPath, JSON.stringify({ state: action === "rollback" ? "reverted" : "published", action, releaseId, version, publishedAt }));
    live(`publish ok ${requestId} ${releaseId}`);
    fs.rmSync(readyPath, { force: true });
    process.exit(0);
  } catch (error) {
    live(`publish failed ${requestId}: ${error.message}`);
    if (priorStopped && oldState?.releaseId) {
      const oldDir = path.join(APP_DIR, ".releases", oldState.releaseId);
      if (fs.existsSync(path.join(oldDir, "server.js"))) {
        try {
          const child = await startServer(oldDir);
          fs.writeFileSync(path.join(APP_DIR, ".production.pid"), String(child.pid));
          fs.writeFileSync(statusPath, JSON.stringify({ state: "rolled_back", releaseId: oldState.releaseId, failedRelease: releaseId, error: error.message }));
        } catch (restoreError) { live(`rollback failed: ${restoreError.message}`); fs.writeFileSync(statusPath, JSON.stringify({ state: "failed", releaseId, error: error.message, rollbackError: restoreError.message })); }
      }
    }
    fs.writeFileSync(tempState, JSON.stringify(oldState || {}));
    fs.renameSync(tempState, statePath);
    process.exit(1);
  }
}

main().catch((error) => {
  try {
    live(`publish failed ${requestId}: ${error.message}`);
    fs.writeFileSync(statusPath, JSON.stringify({ state: "failed", releaseId, error: error.message }));
  } catch {}
  process.exit(1);
});
