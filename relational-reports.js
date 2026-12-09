const object = (value) => value && typeof value === "object" && !Array.isArray(value) ? value : {};
const array = (value) => Array.isArray(value) ? value : [];
const asDate = (value) => { const date = value ? new Date(value) : new Date(0); return Number.isNaN(date.getTime()) ? new Date(0) : date; };

function collectReportsSnapshot(data = {}) {
  const validUsers = new Set(array(data.users).map((user) => Number(user.id)).filter((id) => Number.isSafeInteger(id) && id > 0));
  const reportIds = new Set();
  const userReports = [];
  array(data.userReports).forEach((report, index) => {
    const reporterId = Number(report.userId ?? report.reporterId);
    const reportedUserId = Number(report.targetUserId ?? report.reportedUserId);
    if (!validUsers.has(reporterId) || !validUsers.has(reportedUserId) || reporterId === reportedUserId) return;
    const id = String(report.id || `legacy-user-report-${index + 1}`);
    if (reportIds.has(id)) throw new Error("Denúncia de usuário com ID repetido; sincronização relacional cancelada.");
    reportIds.add(id);
    const reportData = { ...report };
    for (const key of ["id", "userId", "reporterId", "targetUserId", "reportedUserId", "reason", "status", "createdAt"]) delete reportData[key];
    userReports.push({ id, reporterId, reportedUserId, reason: String(report.reason || ""),
      status: String(report.status || "open"), createdAt: asDate(report.createdAt), data: reportData });
  });

  const bugReportIds = new Set();
  const bugReports = array(data.bugReports).map((report) => {
    const id = Number(report.id);
    if (!Number.isSafeInteger(id) || id < 1 || bugReportIds.has(id)) throw new Error("Relato de bug sem ID válido ou repetido; sincronização relacional cancelada.");
    bugReportIds.add(id);
    const rawUserId = Number(report.userId);
    const userId = validUsers.has(rawUserId) ? rawUserId : null;
    const reportData = { ...report };
    for (const key of ["id", "userId", "status", "createdAt"]) delete reportData[key];
    return { id, userId, status: String(report.status || "open"), createdAt: asDate(report.createdAt), data: reportData };
  });
  return { userReports, bugReports };
}

async function writeReportsSnapshot(client, snapshot) {
  const userReportIds = snapshot.userReports.map((report) => report.id);
  if (userReportIds.length) await client.query("DELETE FROM public.lc_user_reports WHERE NOT (external_id=ANY($1::text[]))", [userReportIds]);
  else await client.query("DELETE FROM public.lc_user_reports");
  for (const report of snapshot.userReports) await client.query(`INSERT INTO public.lc_user_reports
    (external_id,reporter_id,reported_user_id,reason,status,created_at,data)
    VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb) ON CONFLICT (external_id) DO UPDATE SET
    reporter_id=EXCLUDED.reporter_id,reported_user_id=EXCLUDED.reported_user_id,reason=EXCLUDED.reason,
    status=EXCLUDED.status,created_at=EXCLUDED.created_at,data=EXCLUDED.data`,
  [report.id, report.reporterId, report.reportedUserId, report.reason, report.status, report.createdAt, JSON.stringify(report.data)]);

  const bugReportIds = snapshot.bugReports.map((report) => report.id);
  if (bugReportIds.length) await client.query("DELETE FROM public.lc_bug_reports WHERE NOT (id=ANY($1::bigint[]))", [bugReportIds]);
  else await client.query("DELETE FROM public.lc_bug_reports");
  for (const report of snapshot.bugReports) await client.query(`INSERT INTO public.lc_bug_reports (id,user_id,status,created_at,data)
    VALUES ($1,$2,$3,$4,$5::jsonb) ON CONFLICT (id) DO UPDATE SET user_id=EXCLUDED.user_id,status=EXCLUDED.status,
    created_at=EXCLUDED.created_at,data=EXCLUDED.data`,
  [report.id, report.userId, report.status, report.createdAt, JSON.stringify(report.data)]);
}

function hydrateReports(legacyData, rows) {
  const userReports = rows.userReports.map((row) => ({ ...object(row.data), id: String(row.external_id || row.id),
    userId: Number(row.reporter_id), targetUserId: Number(row.reported_user_id), reason: String(row.reason || ""),
    status: String(row.status || "open"), createdAt: row.created_at ? new Date(row.created_at).toISOString() : null }));
  const bugReports = rows.bugReports.map((row) => ({ ...object(row.data), id: Number(row.id),
    userId: row.user_id == null ? (object(row.data).userId ?? null) : Number(row.user_id),
    status: String(row.status || "open"), createdAt: row.created_at ? new Date(row.created_at).toISOString() : null }));
  return { ...legacyData, userReports, bugReports,
    nextBugReportId: Math.max(Number(legacyData.nextBugReportId) || 1, ...bugReports.map((report) => report.id + 1), 1) };
}

module.exports = { collectReportsSnapshot, hydrateReports, writeReportsSnapshot };
