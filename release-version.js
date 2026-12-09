function parseVersion(value) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(value || ""));
  return match ? match.slice(1).map(Number) : null;
}

function formatVersion(parts) {
  return parts.join(".");
}

function compareVersions(left, right) {
  for (let index = 0; index < 3; index += 1) {
    if (left[index] !== right[index]) return left[index] - right[index];
  }
  return 0;
}

function normalizeHistory(history) {
  const versionsByRelease = new Map();
  let maximum = [1, 0, 0];
  const entries = history.map((entry) => {
    const known = versionsByRelease.get(entry.releaseId);
    const parsed = parseVersion(known || entry.version);
    const next = parsed || (versionsByRelease.size === 0 ? [1, 0, 0] : [maximum[0], maximum[1], maximum[2] + 1]);
    versionsByRelease.set(entry.releaseId, formatVersion(next));
    if (compareVersions(next, maximum) > 0) maximum = next;
    return { ...entry, version: formatVersion(next) };
  });
  return entries;
}

function nextVersion(history) {
  const normalized = normalizeHistory(history);
  if (!normalized.length) return "1.0.0";
  const maximum = normalized.reduce((current, entry) => {
    const parsed = parseVersion(entry.version);
    return compareVersions(parsed, current) > 0 ? parsed : current;
  }, [1, 0, 0]);
  return formatVersion([maximum[0], maximum[1], maximum[2] + 1]);
}

module.exports = { parseVersion, normalizeHistory, nextVersion };
