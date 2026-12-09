const object = (value) => value && typeof value === "object" && !Array.isArray(value) ? value : {};
const array = (value) => Array.isArray(value) ? value : [];
const asDate = (value) => { const date = value ? new Date(value) : new Date(0); return Number.isNaN(date.getTime()) ? new Date(0) : date; };

function collectAdsSnapshot(data = {}) {
  const validUsers = new Set(array(data.users).map((user) => Number(user.id)).filter((id) => Number.isSafeInteger(id) && id > 0));
  const ids = new Set();
  return array(data.ads).map((ad) => {
    const id = String(ad?.id ?? "").trim();
    if (!id || ids.has(id)) throw new Error("Anúncio sem ID ou com ID repetido; sincronização relacional cancelada.");
    ids.add(id);
    const ownerId = Number(ad.ownerId);
    const record = { ...ad };
    for (const key of ["id", "status", "startsAt", "endsAt", "createdAt"]) delete record[key];
    return { id, ownerId: validUsers.has(ownerId) ? ownerId : null, status: String(ad.status || "pending"),
      startsAt: asDate(ad.startsAt || ad.requestedStartAt || ad.createdAt),
      endsAt: ad.endsAt ? asDate(ad.endsAt) : null, createdAt: asDate(ad.createdAt), data: record };
  });
}

async function writeAdsSnapshot(client, ads) {
  const ids = ads.map((ad) => ad.id);
  if (ids.length) await client.query("DELETE FROM public.lc_ads WHERE NOT (id=ANY($1::text[]))", [ids]);
  else await client.query("DELETE FROM public.lc_ads");
  for (const ad of ads) await client.query(`INSERT INTO public.lc_ads (id,owner_id,status,starts_at,ends_at,created_at,data)
    VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb) ON CONFLICT (id) DO UPDATE SET owner_id=EXCLUDED.owner_id,status=EXCLUDED.status,
    starts_at=EXCLUDED.starts_at,ends_at=EXCLUDED.ends_at,created_at=EXCLUDED.created_at,data=EXCLUDED.data`,
  [ad.id, ad.ownerId, ad.status, ad.startsAt, ad.endsAt, ad.createdAt, JSON.stringify(ad.data)]);
}

function hydrateAds(legacyData, rows) {
  const ads = rows.map((row) => {
    const data = object(row.data);
    return { ...data, id: String(row.id), ownerId: row.owner_id == null ? (data.ownerId ?? null) : Number(row.owner_id),
      status: String(row.status || data.status || "pending"),
      startsAt: row.starts_at ? new Date(row.starts_at).toISOString() : data.startsAt || data.requestedStartAt || null,
      endsAt: row.ends_at ? new Date(row.ends_at).toISOString() : data.endsAt || null,
      createdAt: row.created_at ? new Date(row.created_at).toISOString() : data.createdAt || null };
  });
  return { ...legacyData, ads, nextAdId: Math.max(Number(legacyData.nextAdId) || 1,
    ...ads.map((ad) => Number(ad.id) + 1).filter(Number.isFinite), 1) };
}

module.exports = { collectAdsSnapshot, hydrateAds, writeAdsSnapshot };
