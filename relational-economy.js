const asDate = (value, fallback = null) => {
  const date = value ? new Date(value) : fallback ? new Date(fallback) : new Date(0);
  return Number.isNaN(date.getTime()) ? new Date(0) : date;
};
const object = (value) => value && typeof value === "object" && !Array.isArray(value) ? value : {};
const array = (value) => Array.isArray(value) ? value : [];

function collectEconomySnapshot(data = {}, storeItems = [], defaultBadges = {}) {
  const users = array(data.users);
  const badgeDefinitions = new Map();
  for (const [id, badge] of Object.entries(defaultBadges)) badgeDefinitions.set(String(id), { ...badge, id: String(id) });
  for (const badge of array(data.badgeCatalog)) if (badge?.id) badgeDefinitions.set(String(badge.id), { ...badge });
  for (const user of users) for (const badge of array(user.badges)) if (badge?.id && !badgeDefinitions.has(String(badge.id))) {
    badgeDefinitions.set(String(badge.id), { ...badge, id: String(badge.id) });
  }

  const itemsById = new Map();
  for (const item of array(storeItems)) if (item?.id) itemsById.set(String(item.id), { ...item, id: String(item.id) });
  for (const item of [
    ...array(data.badgeCatalog).map((badge) => ({ ...badge, id: `badge-${String(badge.id || "").replaceAll("_", "-")}`, badgeId: badge.id, category: "badges", type: "Badge", image: badge.icon })),
    ...array(data.bannerCatalog).map((item) => ({ ...item, category: "banners", type: "Banner" })),
    ...array(data.emojiCatalog).map((item) => ({ ...item, category: "emojis", type: "Emoji" })),
    ...array(data.packCatalog).map((item) => ({ ...item, category: "packs", type: "Pacote" }))
  ]) if (item.id) itemsById.set(String(item.id), { ...item, id: String(item.id) });

  const wallets = [], inventory = [], transactions = [], userAchievements = [];
  const transactionKeys = new Set();
  for (const user of users) {
    const userId = Number(user.id);
    if (!Number.isSafeInteger(userId) || userId < 1) continue;
    wallets.push({ userId, balance: Math.max(0, Math.floor(Number(user.lobbyPoints) || 0)),
      data: { lastDailyLoginRewardAt: user.lastDailyLoginRewardAt || null, equippedFrameId: user.equippedFrameId || "", equippedBannerId: user.equippedBannerId || "" } });

    const purchases = array(user.storePurchases).slice(0, 60);
    const itemAcquiredAt = new Map();
    for (const purchase of purchases) for (const itemId of array(purchase.itemIds).map(String)) {
      if (!itemAcquiredAt.has(itemId) || asDate(purchase.createdAt) < itemAcquiredAt.get(itemId)) itemAcquiredAt.set(itemId, asDate(purchase.createdAt, user.createdAt));
    }
    for (const itemId of [...new Set(array(user.ownedStoreItems).map(String).filter(Boolean))]) {
      if (!itemsById.has(itemId)) itemsById.set(itemId, { id: itemId, category: "legacy", name: itemId, type: "Item", price: 0, enabled: false, legacy: true });
      inventory.push({ userId, itemId, acquiredAt: itemAcquiredAt.get(itemId) || asDate(user.createdAt), data: {} });
    }

    for (const purchase of purchases) {
      if (!purchase?.id) continue;
      const referenceId = `purchase:${String(purchase.id)}`;
      const key = `${userId}:store_purchase:${referenceId}`;
      if (transactionKeys.has(key)) continue;
      transactionKeys.add(key);
      transactions.push({ userId, amount: -Math.max(0, Math.floor(Number(purchase.total) || 0)), type: "store_purchase", referenceId,
        createdAt: asDate(purchase.createdAt, user.createdAt), data: { storePurchase: { ...purchase } } });
    }
    for (const transaction of array(user.walletTransactions)) {
      if (!transaction?.id || !Number.isSafeInteger(Number(transaction.amount))) continue;
      const type = String(transaction.type || "adjustment").slice(0, 60);
      const sourceId = String(transaction.id);
      const referenceId = sourceId.startsWith("legacy:") ? sourceId : `legacy:${sourceId}`;
      const key = `${userId}:${type}:${referenceId}`;
      if (transactionKeys.has(key)) continue;
      transactionKeys.add(key);
      transactions.push({ userId, amount: Math.trunc(Number(transaction.amount)), type,
        referenceId, createdAt: asDate(transaction.createdAt, user.createdAt), data: { ...transaction } });
    }

    for (const badge of array(user.badges)) {
      if (!badge?.id) continue;
      const id = String(badge.id);
      if (!badgeDefinitions.has(id)) badgeDefinitions.set(id, { ...badge, id });
      userAchievements.push({ userId, achievementId: id, acquiredAt: asDate(badge.acquiredAt, user.createdAt), data: { ...badge } });
    }
  }

  const items = [...itemsById.values()].map((item) => ({ id: item.id, category: String(item.category || "general"),
    name: String(item.name || item.id), price: Math.max(0, Math.floor(Number(item.price) || 0)),
    active: item.enabled !== false, data: item }));
  const achievements = [...badgeDefinitions.values()].map((badge) => ({ id: String(badge.id), name: String(badge.name || badge.id),
    category: String(badge.category || "general"), data: badge }));
  return { wallets, inventory, transactions, items, achievements, userAchievements };
}

async function writeEconomySnapshot(client, snapshot) {
  for (const item of snapshot.items) await client.query(`INSERT INTO public.lc_store_items (id,category,name,price_lobbypoints,is_active,data)
    VALUES ($1,$2,$3,$4,$5,$6::jsonb) ON CONFLICT (id) DO UPDATE SET category=EXCLUDED.category,name=EXCLUDED.name,
    price_lobbypoints=EXCLUDED.price_lobbypoints,is_active=EXCLUDED.is_active,data=EXCLUDED.data`,
  [item.id, item.category, item.name, item.price, item.active, JSON.stringify(item.data)]);

  for (const achievement of snapshot.achievements) await client.query(`INSERT INTO public.lc_achievements (id,name,category,data)
    VALUES ($1,$2,$3,$4::jsonb) ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name,category=EXCLUDED.category,data=EXCLUDED.data`,
  [achievement.id, achievement.name, achievement.category, JSON.stringify(achievement.data)]);

  for (const wallet of snapshot.wallets) await client.query(`INSERT INTO public.lc_user_wallets (user_id,balance,updated_at,data)
    VALUES ($1,$2,NOW(),$3::jsonb) ON CONFLICT (user_id) DO UPDATE SET balance=EXCLUDED.balance,updated_at=NOW(),data=EXCLUDED.data`,
  [wallet.userId, wallet.balance, JSON.stringify(wallet.data)]);

  const userIds = snapshot.wallets.map((wallet) => wallet.userId);
  if (userIds.length) {
    await client.query("DELETE FROM public.lc_user_inventory WHERE user_id=ANY($1::bigint[])", [userIds]);
    await client.query("DELETE FROM public.lc_user_achievements WHERE user_id=ANY($1::bigint[])", [userIds]);
  }
  for (const entry of snapshot.inventory) await client.query(`INSERT INTO public.lc_user_inventory (user_id,item_id,acquired_at,data)
    VALUES ($1,$2,$3,$4::jsonb) ON CONFLICT (user_id,item_id) DO UPDATE SET acquired_at=EXCLUDED.acquired_at,data=EXCLUDED.data`,
  [entry.userId, entry.itemId, entry.acquiredAt, JSON.stringify(entry.data)]);
  for (const entry of snapshot.userAchievements) await client.query(`INSERT INTO public.lc_user_achievements (user_id,achievement_id,acquired_at,data)
    VALUES ($1,$2,$3,$4::jsonb) ON CONFLICT (user_id,achievement_id) DO UPDATE SET acquired_at=EXCLUDED.acquired_at,data=EXCLUDED.data`,
  [entry.userId, entry.achievementId, entry.acquiredAt, JSON.stringify(entry.data)]);

  for (const transaction of snapshot.transactions) await client.query(`INSERT INTO public.lc_wallet_transactions (user_id,amount,transaction_type,reference_id,created_at,data)
    VALUES ($1,$2,$3,$4,$5,$6::jsonb) ON CONFLICT (user_id,transaction_type,reference_id)
    WHERE reference_id IS NOT NULL DO UPDATE SET amount=EXCLUDED.amount,created_at=EXCLUDED.created_at,data=EXCLUDED.data`,
  [transaction.userId, transaction.amount, transaction.type, transaction.referenceId, transaction.createdAt, JSON.stringify(transaction.data)]);
}

function hydrateEconomyData(legacyData, rows) {
  const data = { ...legacyData, users: array(legacyData.users).map((user) => ({ ...user })) };
  const usersById = new Map(data.users.map((user) => [Number(user.id), user]));
  const wallets = new Map(rows.wallets.map((row) => [Number(row.user_id), row]));
  const inventoryByUser = new Map(), achievementsByUser = new Map(), purchasesByUser = new Map(), ledgerByUser = new Map();
  for (const row of rows.inventory) { const key = Number(row.user_id); if (!inventoryByUser.has(key)) inventoryByUser.set(key, []); inventoryByUser.get(key).push(String(row.item_id)); }
  for (const row of rows.userAchievements) { const key = Number(row.user_id); if (!achievementsByUser.has(key)) achievementsByUser.set(key, []); achievementsByUser.get(key).push(object(row.data)); }
  for (const row of rows.transactions) {
    const key = Number(row.user_id), value = object(row.data);
    if (!ledgerByUser.has(key)) ledgerByUser.set(key, []);
    if (row.transaction_type !== "store_purchase") ledgerByUser.get(key).push({ id: row.reference_id || String(row.id), amount: Number(row.amount), type: row.transaction_type,
      createdAt: asDate(row.created_at).toISOString(), ...value });
    if (row.transaction_type === "store_purchase" && value.storePurchase) {
      if (!purchasesByUser.has(key)) purchasesByUser.set(key, []);
      purchasesByUser.get(key).push(value.storePurchase);
    }
  }
  for (const [userId, wallet] of wallets) {
    const user = usersById.get(userId); if (!user) continue;
    user.lobbyPoints = Math.max(0, Math.floor(Number(wallet.balance) || 0));
    const walletData = object(wallet.data);
    user.lastDailyLoginRewardAt = walletData.lastDailyLoginRewardAt || user.lastDailyLoginRewardAt || null;
    user.equippedFrameId = walletData.equippedFrameId || "";
    user.equippedBannerId = walletData.equippedBannerId || "";
    user.ownedStoreItems = inventoryByUser.get(userId) || [];
    user.badges = achievementsByUser.get(userId) || [];
    user.storePurchases = (purchasesByUser.get(userId) || []).sort((a, b) => asDate(b.createdAt) - asDate(a.createdAt)).slice(0, 60);
    user.walletTransactions = ledgerByUser.get(userId) || [];
  }

  const achievements = rows.achievements.map((row) => ({ ...object(row.data), id: String(row.id), name: String(row.name), category: String(row.category || "general") }));
  if (achievements.length) data.badgeCatalog = achievements;
  const storeItems = rows.items.map((row) => object(row.data)).filter((item) => item.id);
  for (const [key, category] of [["bannerCatalog", "banners"], ["emojiCatalog", "emojis"], ["packCatalog", "packs"]]) {
    const catalog = storeItems.filter((item) => item.category === category);
    if (catalog.length) data[key] = catalog;
  }
  return { data, storeItems };
}

module.exports = { collectEconomySnapshot, hydrateEconomyData, writeEconomySnapshot };
