const fs = require("fs");
const path = require("path");
const http = require("http");
const crypto = require("crypto");
const zlib = require("zlib");
const express = require("express");
const cors = require("cors");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const nodemailer = require("nodemailer");
const { Server } = require("socket.io");
const multer = require("multer");
const sharp = require("sharp");
const { S3Client, PutObjectCommand, DeleteObjectCommand, GetObjectCommand } = require("@aws-sdk/client-s3");
const { Pool } = require("pg");
const { createReplySnapshot } = require("./chat-message-actions");
const { privateGroupConversationId, findPrivateGroupByConversationId: getPrivateGroupByConversationId, privateGroupSummary, sendPrivateGroupMessage, emitPrivateGroupMessage, registerPrivateGroupChat } = require("./private-group-chat");
const { registerCoverGuess } = require("./cover-guess");
const { registerWordGame } = require("./word-game");
const { normalizeProfileGames } = require("./profile-games-catalog");
const { collectEconomySnapshot, hydrateEconomyData, writeEconomySnapshot } = require("./relational-economy");
const { collectAdsSnapshot, hydrateAds, writeAdsSnapshot } = require("./relational-ads");
const { collectReportsSnapshot, hydrateReports, writeReportsSnapshot } = require("./relational-reports");
const { collectPostSavesSnapshot, hydratePostSaves, writePostSavesSnapshot } = require("./relational-post-saves");
const { collectGameStatsSnapshot, hydrateGameStats, writeGameStatsSnapshot, ensureGameStatsSchema } = require("./relational-game-stats");
const LOBBY_PARTY_GAMES = require("./players-games.json");

function loadEnvFile() {
  const envPath = path.join(__dirname, ".env");
  if (!fs.existsSync(envPath)) return;

  fs.readFileSync(envPath, "utf8")
    .split(/\r?\n/)
    .forEach((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) return;
      const separatorIndex = trimmed.indexOf("=");
      if (separatorIndex === -1) return;
      const key = trimmed.slice(0, separatorIndex).trim();
      const value = trimmed.slice(separatorIndex + 1).trim().replace(/^["']|["']$/g, "");
      if (key && process.env[key] === undefined) {
        process.env[key] = value;
      }
    });
}

loadEnvFile();

const PORT = process.env.PORT || 3334;
const PASSWORD_MIN_LENGTH = 8;
const LOBBYCHAT_OFFICIAL_CONVERSATION_ID = "lobbychat-official";
const JWT_SECRET_FALLBACK = "gamer-com-dev-secret";
const configuredJwtSecret = String(process.env.JWT_SECRET || "").trim();
if (process.env.NODE_ENV === "production" && Buffer.byteLength(configuredJwtSecret, "utf8") < 32) {
  throw new Error("JWT_SECRET must be configured with at least 32 bytes before starting LobbyChat in production.");
}
const JWT_SECRET = configuredJwtSecret || JWT_SECRET_FALLBACK;
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || process.env.GOOGLE_OAUTH_CLIENT_ID || "";
const GOOGLE_CERTS_URL = "https://www.googleapis.com/oauth2/v1/certs";
const DISCORD_CLIENT_ID = process.env.DISCORD_CLIENT_ID || "";
const DISCORD_CLIENT_SECRET = process.env.DISCORD_CLIENT_SECRET || "";
const DISCORD_REDIRECT_URI = process.env.DISCORD_REDIRECT_URI || "";
const PUBLIC_APP_URL = String(process.env.PUBLIC_APP_URL || process.env.APP_PUBLIC_URL || "https://www.lobbychat.com.br").replace(/\/+$/, "");
function normalizeOrigin(value) {
  try { return new URL(String(value || "")).origin; }
  catch { return ""; }
}
const ALLOWED_CORS_ORIGINS = new Set([
  "https://lobbychat.com.br",
  "https://www.lobbychat.com.br",
  "https://staging.lobbychat.com.br",
  "http://localhost:3334",
  "http://127.0.0.1:3334",
  "http://localhost:3335",
  "http://127.0.0.1:3335",
  normalizeOrigin(PUBLIC_APP_URL),
  normalizeOrigin(process.env.STAGING_PUBLIC_ORIGIN)
].filter(Boolean));
function allowCorsOrigin(origin, callback) {
  callback(null, Boolean(origin && ALLOWED_CORS_ORIGINS.has(origin)));
}
const SMTP_HOST = process.env.SMTP_HOST || "";
const SMTP_PORT = Number(process.env.SMTP_PORT || 587);
const SMTP_SECURE = process.env.SMTP_SECURE === "true";
const SMTP_USER = process.env.SMTP_USER || "";
const SMTP_PASS = process.env.SMTP_PASS || "";
const SMTP_FROM = process.env.SMTP_FROM || SMTP_USER || "no-reply@lobbychat.com.br";
const DATA_FILE = path.resolve(process.env.DATA_FILE || path.join(__dirname, "gamer-data.json"));
const DATABASE_URL = process.env.SUPABASE_DATABASE_URL || process.env.DATABASE_URL || "";
const DATABASE_SSL = process.env.DATABASE_SSL === "false" ? false : { rejectUnauthorized: false };
const POSTGRES_ENABLED = Boolean(DATABASE_URL);
const pgPool = POSTGRES_ENABLED ? new Pool({
  connectionString: DATABASE_URL,
  ssl: DATABASE_SSL,
  connectionTimeoutMillis: 10000
}) : null;
let postgresAvailable = POSTGRES_ENABLED;
let relationalUsersAvailable = false;
let relationalUsersSnapshot = null;
let relationalPostsAvailable = false;
let relationalPostsSnapshot = null;
let relationalRelationshipsAvailable = false;
let relationalRelationshipsSnapshot = null;
let relationalChatAvailable = false;
let relationalChatSnapshot = null;
let relationalNotificationsAvailable = false;
let relationalNotificationsSnapshot = null;
let relationalCommunitiesAvailable = false;
let relationalCommunitiesSnapshot = null;
let relationalEconomyAvailable = false;
let relationalEconomySnapshot = null;
let relationalAdsAvailable = false;
let relationalAdsSnapshot = null;
let relationalReportsAvailable = false;
let relationalReportsSnapshot = null;
let relationalPostSavesAvailable = false;
let relationalPostSavesSnapshot = null;
let relationalGameStatsAvailable = false;
let relationalGameStatsSnapshot = null;
let legacyStateUpdatedAt = 0;
let saveDataQueue = Promise.resolve();
const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || path.join(__dirname, "uploads"));
const POST_UPLOAD_DIR = path.join(UPLOAD_DIR, "posts");
const CHAT_UPLOAD_DIR = path.join(UPLOAD_DIR, "chat");
const BUG_REPORT_UPLOAD_DIR = path.join(UPLOAD_DIR, "bug-reports");
const R2_ACCOUNT_ID = process.env.R2_ACCOUNT_ID || "";
const R2_ACCESS_KEY_ID = process.env.R2_ACCESS_KEY_ID || "";
const R2_SECRET_ACCESS_KEY = process.env.R2_SECRET_ACCESS_KEY || "";
const R2_BUCKET = process.env.R2_BUCKET || "";
const R2_PUBLIC_URL = String(process.env.R2_PUBLIC_URL || "").replace(/\/+$/, "");
const R2_ENABLED = Boolean(R2_ACCOUNT_ID && R2_ACCESS_KEY_ID && R2_SECRET_ACCESS_KEY && R2_BUCKET && R2_PUBLIC_URL);
const r2Client = R2_ENABLED ? new S3Client({
  region: "auto",
  endpoint: `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  credentials: {
    accessKeyId: R2_ACCESS_KEY_ID,
    secretAccessKey: R2_SECRET_ACCESS_KEY
  }
}) : null;
const BOT_FRIEND = {
  id: "luna",
  name: "V3R0N1C4",
  game: "Assistente da LobbyChat",
  online: true,
  bot: true,
  avatar: "/assets/veronica-avatar.svg"
};
const WELCOME_POST_TEXT = "Acabei de entrar na LobbyChat. Quem chama para uma partida?";
const VERONICA_ID = BOT_FRIEND.id;
const ADMIN_MASTER_USER_ID = 3;
const ADMIN_MASTER_SLUG = "lucastavares321";
const BETA_END_ISO = "2026-12-31T23:59:59.999Z";
const BADGES = {
  beta_tester: {
    id: "beta_tester",
    name: "Beta Tester",
    icon: "/assets/badges/beta-tester-store-v1.png",
    rarity: "rare",
    description: "Badger gratuito para quem quer apoiar a fase beta da LobbyChat."
  },
  world_cup_2026: {
    id: "world_cup_2026",
    name: "World Cup 2026",
    icon: "/assets/badge-world-cup-2026-uniform-v4.png",
    rarity: "legendary",
    description: "Badger comemorativo da Copa do Mundo 2026."
  }
};
const STARTING_LOBBY_POINTS = 1000;
const DAILY_LOGIN_REWARD_LP = 300;
const DAILY_LOGIN_REWARD_INTERVAL_MS = 24 * 60 * 60 * 1000;
const LOBBY_GHOST_EMOJIS = [
  { id: "emoji-lobby-ghost-tongue", name: "Fantasma Zueira", image: "/assets/emojis/lobby-ghost-zueira-2026.png", popularity: 5 },
  { id: "emoji-lobby-ghost-like", name: "Fantasma Joinha", image: "/assets/emojis/lobby-ghost-like-2026-fit.png", popularity: 6 },
  { id: "emoji-lobby-ghost-sparkle", name: "Fantasma Brilho", image: "/assets/emojis/lobby-ghost-sparkle.png", popularity: 7 },
  { id: "emoji-lobby-ghost-heart", name: "Fantasma Amor", image: "/assets/emojis/lobby-ghost-heart.png", popularity: 8 },
  { id: "emoji-lobby-ghost-laugh", name: "Fantasma Risada", image: "/assets/emojis/lobby-ghost-laugh.png", popularity: 9 },
  { id: "emoji-lobby-ghost-cry", name: "Fantasma Choro", image: "/assets/emojis/lobby-ghost-cry.png", popularity: 10 }
];
let STORE_ITEMS = [
  { id: "badge-founder", category: "badges", name: "Fundador", type: "Badge", price: 500, visual: "★", popularity: 15, description: "Badge de apoiador fundador." },
  { id: "badge-veteran", category: "badges", name: "Veterano", type: "Badge", price: 250, visual: "☆", popularity: 16, description: "Badge para jogadores de longa data." },
  { id: "badge-vip", category: "badges", name: "Membro VIP", type: "Badge", price: 350, visual: "♛", popularity: 17, description: "Badge social VIP." },
  { id: "badge-event-2024", category: "badges", name: "Evento 2024", type: "Badge", price: 200, visual: "24", popularity: 18, description: "Badge comemorativa de evento." },
  { id: "badge-active", category: "badges", name: "Ativo", type: "Badge", price: 150, visual: "◆", popularity: 19, description: "Badge para quem vive no lobby." },
];
STORE_ITEMS = STORE_ITEMS
  .filter((item) => !["badges", "themes", "packs", "emojis"].includes(item.category))
  .concat(
    ...LOBBY_GHOST_EMOJIS.map((emoji) => ({
      ...emoji,
      category: "emojis",
      type: "Emoji",
      price: 90,
      description: "Emoji exclusivo para usar nas mensagens privadas."
    })),
    {
      id: "badge-beta-tester",
      category: "badges",
      badgeId: "beta_tester",
      name: "Beta Tester",
      type: "Badger",
      price: 0,
      image: "/assets/badges/beta-tester-store-v1.png",
      popularity: 1,
      description: "Badger gratuito para apoiar a fase beta da LobbyChat."
    },
    {
      id: "badge-world-cup-2026",
      category: "badges",
      badgeId: "world_cup_2026",
      name: "World Cup 2026",
      type: "Badger",
      price: 450,
      image: "/assets/badge-world-cup-2026-uniform-v4.png",
      popularity: 2,
      description: "Badger comemorativo da Copa do Mundo 2026."
    },
    {
      id: "banner-world-cup-2026",
      category: "banners",
      name: "World Cup Stadium",
      type: "Banner",
      price: 350,
      image: "/assets/banner-world-cup-2026.jpeg",
      popularity: 3,
      description: "Banner low poly com estadio, bola e trofeu da Copa."
    },
    {
      id: "pack-world-cup-2026",
      category: "packs",
      name: "Pacote Copa 2026",
      type: "Pacote",
      price: 900,
      image: "/assets/pack-world-cup-2026.png",
      popularity: 4,
      bundleItemIds: ["banner-world-cup-2026", "badge-world-cup-2026"],
      description: "Inclui banner da Copa e badger World Cup 2026."
    }
  );
const DEFAULT_COMMUNITIES = [
  {
    id: "valorant-ranked",
    name: "Valorant Ranked BR",
    game: "Valorant",
    description: "Calls, duo queue, VOD review e treinos para subir de elo.",
    tags: ["FPS", "Ranked", "Competitivo"]
  },
  {
    id: "fortnite-squad",
    name: "Fortnite Squad Up",
    game: "Fortnite",
    description: "Monte squad, publique highlights e encontre gente para zerar missoes.",
    tags: ["Battle Royale", "Squad", "Casual"]
  },
  {
    id: "rpg-night",
    name: "RPG Night Lobby",
    game: "Elden Ring",
    description: "Discussoes de builds, bosses, exploracao e jogos soulslike.",
    tags: ["RPG", "Co-op", "Builds"]
  },
  {
    id: "rocket-arena",
    name: "Rocket Arena Club",
    game: "Rocket League",
    description: "Treinos de mecanica, partidas privadas e times para torneios.",
    tags: ["Esporte", "Treino", "Times"]
  }
];
const FORUM_TOPIC_TAGS = ["Ajuda", "Bug", "Tutorial", "Duvida", "Sugestao", "Discussao", "Aviso"];

const app = express();
const authRateLimits = new Map();
if (process.env.LOBBYCHAT_RELEASE_ID) {
  app.use((req, res, next) => {
    res.setHeader("X-LobbyChat-Release", process.env.LOBBYCHAT_RELEASE_ID);
    next();
  });
}
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: allowCorsOrigin,
    methods: ["GET", "POST"],
    allowedHeaders: ["Authorization", "Content-Type"]
  }
});
app.set("trust proxy", true);
const onlineUsers = new Map();
const recentlyOnlineUsers = new Map();
const googleCertCache = {
  certs: null,
  expiresAt: 0
};
const STATIC_CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8"
};

app.use(cors({
  origin: allowCorsOrigin,
  methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Authorization", "Content-Type"]
}));
app.use(express.json({ limit: "8mb", verify:(req,res,buffer)=>{if(req.originalUrl.split('?')[0]==='/api/pagbank/webhook')req.rawBody=Buffer.from(buffer);} }));
// Keep private source and persisted state out of the static file server.
app.use((req, res, next) => {
  let requested;
  try { requested = path.posix.normalize(decodeURIComponent(req.path).replace(/\\/g, "/")).toLowerCase(); }
  catch { return res.sendStatus(400); }
  if (/^\/(?:server\.js|release-manager\.js|release-version\.js|publish-local\.js|quiz-bank\.js|quiz-theme-bank\.js|quiz-expanded-bank\.js|quiz-service\.js|quiz-admin-service\.js|lobbyarcade-admin-service\.js|advertiser-service\.js|pagbank-payments\.js|pagbank-audit\.js|quiz-leagues\.js|quiz-daily\.js|badge-admin-service\.js|banner-admin-service\.js|store-admin-service\.js|help-service\.js|ad-audience\.js|post-media\.js|chat-preferences\.js|players-service\.js|chat-message-actions\.js|private-group-chat\.js|cover-guess\.js|word-game\.js|gamer-data\.json|package(?:-lock)?\.json)$/.test(requested)
    || requested.startsWith("/node_modules/") || requested.startsWith("/tests/") || requested.startsWith("/tools/")) return res.sendStatus(404);
  next();
});
app.use("/uploads", express.static(UPLOAD_DIR, { fallthrough: false }));
app.use(express.static(__dirname, {
  setHeaders: (res, filePath) => {
    const contentType = STATIC_CONTENT_TYPES[path.extname(filePath).toLowerCase()];
    if (contentType) {
      res.setHeader("Content-Type", contentType);
    }
  }
}));

function authAttemptLimiter({ windowMs, maxAttempts, keyForRequest }) {
  return (req, res, next) => {
    const now = Date.now();
    for (const [key, entry] of authRateLimits) {
      if (entry.resetAt <= now) authRateLimits.delete(key);
    }
    const key = keyForRequest(req);
    let entry = authRateLimits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      authRateLimits.set(key, entry);
    }
    if (entry.count >= maxAttempts) {
      res.setHeader("Retry-After", String(Math.max(1, Math.ceil((entry.resetAt - now) / 1000))));
      return res.status(429).json({ message: "Muitas tentativas. Aguarde alguns minutos e tente novamente." });
    }
    entry.count += 1;
    next();
  };
}

const loginAttemptLimiter = authAttemptLimiter({
  windowMs: 15 * 60 * 1000,
  maxAttempts: 10,
  keyForRequest: (req) => `login:${req.ip || req.socket.remoteAddress || "unknown"}:${normalizeEmail(req.body?.email)}`
});
const passwordRecoveryLimiter = authAttemptLimiter({
  windowMs: 15 * 60 * 1000,
  maxAttempts: 5,
  keyForRequest: (req) => `recovery:${req.ip || req.socket.remoteAddress || "unknown"}:${normalizeEmail(req.body?.email)}`
});

function validatePassword(password) {
  if (typeof password !== "string" || password.length < PASSWORD_MIN_LENGTH || password.length > 128) {
    return `A senha precisa ter entre ${PASSWORD_MIN_LENGTH} e 128 caracteres.`;
  }
  if (!/[a-z]/i.test(password) || !/\d/.test(password)) {
    return "Use pelo menos uma letra e um número na senha.";
  }
  return "";
}

fs.mkdirSync(UPLOAD_DIR, { recursive: true });
fs.mkdirSync(POST_UPLOAD_DIR, { recursive: true });
fs.mkdirSync(CHAT_UPLOAD_DIR, { recursive: true });
fs.mkdirSync(BUG_REPORT_UPLOAD_DIR, { recursive: true });

function safeUploadExtension(file, fallback = ".bin") {
  const extension = path.extname(file?.originalname || "").toLowerCase();
  if (extension && /^[a-z0-9.]+$/.test(extension)) return extension;
  const mime = String(file?.mimetype || "").toLowerCase();
  if (mime === "image/jpeg") return ".jpg";
  if (mime === "image/png") return ".png";
  if (mime === "image/webp") return ".webp";
  if (mime === "image/gif") return ".gif";
  if (mime === "video/mp4") return ".mp4";
  if (mime === "video/webm") return ".webm";
  return fallback;
}

function localUploadPath(folder, filename) {
  if (folder === "posts") return path.join(POST_UPLOAD_DIR, filename);
  if (folder === "chat") return path.join(CHAT_UPLOAD_DIR, filename);
  if (folder === "bug-reports") return path.join(BUG_REPORT_UPLOAD_DIR, filename);
  if (folder) return path.join(UPLOAD_DIR, folder, filename);
  return path.join(UPLOAD_DIR, filename);
}

function localUploadUrl(folder, filename) {
  return folder ? `/uploads/${folder}/${filename}` : `/uploads/${filename}`;
}

async function saveUploadedBuffer({ buffer, folder = "", filename, contentType = "application/octet-stream" }) {
  if (!buffer?.length) throw new Error("Arquivo vazio.");
  const cleanFolder = String(folder || "").replace(/^\/+|\/+$/g, "");
  const cleanFilename = path.basename(filename);
  const key = cleanFolder ? `${cleanFolder}/${cleanFilename}` : cleanFilename;

  if (R2_ENABLED) {
    await r2Client.send(new PutObjectCommand({
      Bucket: R2_BUCKET,
      Key: key,
      Body: buffer,
      ContentType: contentType
    }));
    return {
      storage: "r2",
      key,
      filename: cleanFilename,
      url: `${R2_PUBLIC_URL}/${key}`,
      mimeType: contentType,
      size: buffer.length
    };
  }

  const targetPath = localUploadPath(cleanFolder, cleanFilename);
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  fs.writeFileSync(targetPath, buffer);
  return {
    storage: "local",
    key,
    filename: cleanFilename,
    url: localUploadUrl(cleanFolder, cleanFilename),
    mimeType: contentType,
    size: buffer.length
  };
}

async function saveMulterFile(file, { folder = "", prefix = "upload", filename } = {}) {
  if (!file) return null;
  const extension = safeUploadExtension(file);
  const finalName = filename || `${prefix}-${Date.now()}${extension}`;
  return saveUploadedBuffer({
    buffer: file.buffer,
    folder,
    filename: finalName,
    contentType: file.mimetype || "application/octet-stream"
  });
}

async function removeStoredMedia(media, fallbackFolder = "posts") {
  try {
    if (!media) return;
    if (media.storage === "r2" && media.key && R2_ENABLED) {
      await r2Client.send(new DeleteObjectCommand({
        Bucket: R2_BUCKET,
        Key: media.key
      }));
      return;
    }
    if (!media.filename) return;
    const folder = media.key?.includes("/") ? path.dirname(media.key) : fallbackFolder;
    const imagePath = localUploadPath(folder === "." ? fallbackFolder : folder, path.basename(media.filename));
    if (fs.existsSync(imagePath)) {
      fs.unlinkSync(imagePath);
    }
  } catch (error) {
    console.warn("Nao foi possivel remover midia antiga:", error.message);
  }
}

const avatarUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 3 * 1024 * 1024 },
  fileFilter: (req, file, callback) => {
    if (!file.mimetype.startsWith("image/")) {
      callback(new Error("Envie apenas arquivos de imagem."));
      return;
    }
    callback(null, true);
  }
});

const postMediaUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 30 * 1024 * 1024 },
  fileFilter: (req, file, callback) => {
    if (!file.mimetype.startsWith("image/") && !file.mimetype.startsWith("video/")) {
      callback(new Error("Envie apenas arquivos de imagem ou video."));
      return;
    }
    callback(null, true);
  }
});

const adMediaUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter: (req, file, callback) => {
    if (!file.mimetype.startsWith("image/") && !file.mimetype.startsWith("video/")) {
      callback(new Error("Envie apenas arquivos de imagem ou video."));
      return;
    }
    callback(null, true);
  }
});

const chatImageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 6 * 1024 * 1024 },
  fileFilter: (req, file, callback) => {
    if (!file.mimetype.startsWith("image/")) {
      callback(new Error("Envie apenas arquivos de imagem."));
      return;
    }
    callback(null, true);
  }
});

const bugReportUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter: (req, file, callback) => {
    if (!file.mimetype.startsWith("image/") && !file.mimetype.startsWith("video/")) {
      callback(new Error("Envie apenas arquivos de imagem ou video."));
      return;
    }
    callback(null, true);
  }
});

function createData() {
  return {
    nextUserId: 1,
    nextPostId: 1,
    users: [],
    postSaves: [],
    platforms: {},
    stats: {},
    friends: {},
    follows: {},
    userBlocks: {},
    userReports: [],
    posts: {},
    conversations: {},
    privateGroups: {},
    notifications: {},
    nextNotificationId: 1,
    ads: [],
    nextAdId: 1,
    nextCommentId: 1,
    communities: [],
    nextCommunityPostId: 1,
    nextForumTopicId: 1,
    nextRequestId: 1,
    friendRequests: [],
    bugReports: [],
    nextBugReportId: 1,
    betaSettings: {
      enabled: true,
      endAt: BETA_END_ISO
    }
  };
}

function betaIsActive() {
  const settings = db.betaSettings || {};
  if (settings.enabled === false) return false;
  const endAt = settings.endAt || BETA_END_ISO;
  return Date.now() <= new Date(endAt).getTime();
}

function ensureUserBadges(user) {
  user.badges ||= [];
  user.badges = user.badges.map((badge) => {
    const base = BADGES[badge.id];
    if (!base) return badge;
    return {
      ...badge,
      name: base.name,
      icon: base.icon,
      rarity: base.rarity,
      category: base.category || badge.category || "Especiais",
      description: base.description
    };
  });
}

function grantBadge(user, badgeId, acquiredAt = new Date().toISOString()) {
  ensureUserBadges(user);
  if (user.badges.some((badge) => badge.id === badgeId)) return false;
  const base = BADGES[badgeId];
  if (!base) return false;
  user.badges.push({
    id: base.id,
    name: base.name,
    icon: base.icon,
    rarity: base.rarity,
    description: base.description,
    category: base.category || "Especiais",
    acquiredAt
  });
  return true;
}

function recordWalletTransaction(user, amount, type, details = {}) {
  user.walletTransactions ||= [];
  user.walletTransactions.push({ id: crypto.randomUUID(), amount: Math.trunc(Number(amount) || 0), type: String(type || "adjustment"),
    createdAt: new Date().toISOString(), ...details });
}

function ensureUserEconomy(user) {
  if (!Number.isFinite(Number(user.lobbyPoints))) {
    user.lobbyPoints = STARTING_LOBBY_POINTS;
  } else {
    user.lobbyPoints = Math.max(0, Math.floor(Number(user.lobbyPoints)));
  }
  user.ownedStoreItems ||= [];
  user.storePurchases ||= [];
  user.equippedFrameId = "";
  user.equippedBannerId ||= "";
  const equippedBanner = user.equippedBannerId
    ? STORE_ITEMS.find((item) => item.id === user.equippedBannerId && item.category === "banners")
    : null;
  if (user.equippedBannerId && (!equippedBanner || !user.ownedStoreItems.includes(user.equippedBannerId))) {
    user.equippedBannerId = "";
  }
}

function grantDailyLoginReward(user, nowMs = Date.now()) {
  ensureUserEconomy(user);
  const lastRewardMs = user.lastDailyLoginRewardAt
    ? new Date(user.lastDailyLoginRewardAt).getTime()
    : 0;
  if (Number.isFinite(lastRewardMs) && lastRewardMs > 0 && nowMs - lastRewardMs < DAILY_LOGIN_REWARD_INTERVAL_MS) {
    return null;
  }

  const grantedAt = new Date(nowMs).toISOString();
  user.lobbyPoints = Math.max(0, Math.floor(Number(user.lobbyPoints || 0))) + DAILY_LOGIN_REWARD_LP;
  user.lastDailyLoginRewardAt = grantedAt;
  recordWalletTransaction(user, DAILY_LOGIN_REWARD_LP, "daily_login", { grantedAt });
  return {
    amount: DAILY_LOGIN_REWARD_LP,
    balance: user.lobbyPoints,
    grantedAt,
    nextAt: new Date(nowMs + DAILY_LOGIN_REWARD_INTERVAL_MS).toISOString()
  };
}

function storeItemForUser(item, user) {
  const owned = (user.ownedStoreItems || []).includes(item.id);
  return { ...item, owned };
}

function storePayload(user) {
  ensureUserEconomy(user);
  const items = STORE_ITEMS
    .filter((item) => badgeAvailable(item) || (user.ownedStoreItems || []).includes(item.id))
    .map((item) => ({ ...storeItemForUser(item, user), available: badgeAvailable(item) }));
  return {
    balance: user.lobbyPoints,
    items,
    popular: [...items].sort((a, b) => Number(a.popularity || 99) - Number(b.popularity || 99)).slice(0, 5)
  };
}

function chatEmojiForUser(user, emojiId) {
  ensureUserEconomy(user);
  const item = STORE_ITEMS.find((entry) => entry.id === String(emojiId || "") && entry.category === "emojis");
  if (!item || !user.ownedStoreItems.includes(item.id)) return null;
  return {
    id: item.id,
    name: item.name,
    image: item.image
  };
}

function loadLocalData() {
  if (!fs.existsSync(DATA_FILE)) {
    const freshData = createData();
    fs.writeFileSync(DATA_FILE, JSON.stringify(freshData, null, 2));
    return freshData;
  }

  return JSON.parse(fs.readFileSync(DATA_FILE, "utf8").replace(/^\uFEFF/, ""));
}

async function ensurePostgresDataTable() {
  await pgPool.query("CREATE TABLE IF NOT EXISTS public.lobbychat_state (id TEXT PRIMARY KEY, data JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())");
}

async function loadData() {
  if (!postgresAvailable) {
    return loadLocalData();
  }

  try {
    await ensurePostgresDataTable();
    const result = await pgPool.query("SELECT data, updated_at FROM public.lobbychat_state WHERE id = $1", ["main"]);
    if (result.rows[0]?.data) {
      legacyStateUpdatedAt = new Date(result.rows[0].updated_at || 0).getTime();
      if (fs.existsSync(DATA_FILE)) {
        const localStat = fs.statSync(DATA_FILE);
        const remoteUpdatedAt = new Date(result.rows[0].updated_at || 0).getTime();
        if (localStat.mtimeMs > remoteUpdatedAt + 1000) {
          const localData = loadLocalData();
          await pgPool.query(`
            INSERT INTO public.lobbychat_state (id, data, updated_at)
            VALUES ($1, $2::jsonb, NOW())
            ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()
          `, ["main", JSON.stringify(localData)]);
          legacyStateUpdatedAt = Date.now();
          console.log("Supabase atualizado com dados locais mais recentes.");
          return localData;
        }
      }
      return result.rows[0].data;
    }

    const initialData = fs.existsSync(DATA_FILE) ? loadLocalData() : createData();
    await pgPool.query(`
      INSERT INTO public.lobbychat_state (id, data, updated_at)
      VALUES ($1, $2::jsonb, NOW())
      ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()
    `, ["main", JSON.stringify(initialData)]);
    fs.writeFileSync(DATA_FILE, JSON.stringify(initialData, null, 2));
    legacyStateUpdatedAt = Date.now();
    console.log("Banco Supabase inicializado com os dados locais.");
    return initialData;
  } catch (error) {
    postgresAvailable = false;
    console.warn("Nao foi possivel carregar o Supabase/Postgres. Usando gamer-data.json:", error.message);
    return loadLocalData();
  }
}

function jsonObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function postgresDate(value) {
  const date = value ? new Date(value) : new Date(0);
  return Number.isNaN(date.getTime()) ? new Date(0) : date;
}

function relationalUserSnapshot(data = db) {
  return {
    users: Array.isArray(data.users) ? data.users : [],
    platforms: jsonObject(data.platforms)
  };
}

async function loadRelationalUsers(legacyData) {
  if (!postgresAvailable) return legacyData;
  try {
    const tables = await pgPool.query("SELECT to_regclass('public.lc_users') AS users, to_regclass('public.lc_schema_migrations') AS migrations");
    if (!tables.rows[0]?.users || !tables.rows[0]?.migrations) return legacyData;
    const marker = await pgPool.query(`
      SELECT applied_at FROM public.lc_schema_migrations
      WHERE version = '202611170002_users_backfill'
    `);
    if (!marker.rows.length) return legacyData;
    relationalUsersAvailable = true;

    // If the compatibility JSON changed after the last relational user write,
    // treat it as the fresher snapshot and sync it forward on the next save.
    const usersUpdatedAt = new Date(marker.rows[0].applied_at || 0).getTime();
    if (legacyStateUpdatedAt > usersUpdatedAt + 1000) {
      relationalUsersSnapshot = null;
      return legacyData;
    }

    const client = await pgPool.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
      const usersResult = await client.query(`
        SELECT u.id,u.email,u.slug,u.display_name,u.password_hash,u.created_at,u.data,
          p.user_id AS profile_user_id,p.avatar,p.bio,p.favorite_games
        FROM public.lc_users u
        LEFT JOIN public.lc_user_profiles p ON p.user_id = u.id
        ORDER BY u.id
      `);
      const platformsResult = await client.query("SELECT user_id,data FROM public.lc_user_platforms ORDER BY user_id,platform_id");
      await client.query("COMMIT");

      const users = new Map((Array.isArray(legacyData.users) ? legacyData.users : []).map((user) => [Number(user.id), user]));
      const relationalIds = new Set();
      for (const row of usersResult.rows) {
        const id = Number(row.id);
        relationalIds.add(id);
        const prior = users.get(id) || {};
        const current = {
          ...prior,
          ...jsonObject(row.data),
          id,
          email: row.email,
          slug: row.slug,
          name: row.display_name,
          passwordHash: row.password_hash || "",
          createdAt: row.created_at ? new Date(row.created_at).toISOString() : prior.createdAt || null
        };
        if (row.profile_user_id !== null) {
          current.avatar = row.avatar || "";
          current.bio = row.bio || "";
          current.games = Array.isArray(row.favorite_games) ? row.favorite_games : [];
        }
        users.set(id, current);
      }

      const platformsByUser = new Map();
      for (const row of platformsResult.rows) {
        const id = Number(row.user_id);
        if (!platformsByUser.has(id)) platformsByUser.set(id, []);
        platformsByUser.get(id).push(jsonObject(row.data));
      }
      const platforms = { ...jsonObject(legacyData.platforms) };
      for (const id of relationalIds) platforms[id] = platformsByUser.get(id) || [];
      const merged = { ...legacyData, users: [...users.values()], platforms };
      relationalUsersSnapshot = null;
      return merged;
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch {}
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    relationalUsersAvailable = false;
    relationalUsersSnapshot = null;
    console.warn("Tabelas relacionais de usuários indisponíveis; usando o estado legado:", error.message);
    return legacyData;
  }
}

async function loadRelationalGameStats(legacyData) {
  if (!postgresAvailable) return legacyData;
  let client = null;
  try {
    client = await pgPool.connect();
    await client.query("BEGIN");
    await ensureGameStatsSchema(client, legacyData);
    const marker = await client.query(`SELECT applied_at FROM public.lc_schema_migrations
      WHERE version='202611170013_game_stats_backfill'`);
    const backfillUpdatedAt = new Date(marker.rows[0]?.applied_at || 0).getTime();
    if (legacyStateUpdatedAt > backfillUpdatedAt + 1000) {
      await client.query("COMMIT");
      relationalGameStatsAvailable = true;
      relationalGameStatsSnapshot = null;
      return legacyData;
    }
    const result = await client.query(`SELECT user_id,game_name,hours,achievements,rank,data
      FROM public.lc_user_game_stats ORDER BY user_id,game_key`);
    await client.query("COMMIT");
    relationalGameStatsAvailable = true;
    relationalGameStatsSnapshot = null;
    return hydrateGameStats(legacyData, result.rows);
  } catch (error) {
    if (client) { try { await client.query("ROLLBACK"); } catch {} }
    relationalGameStatsAvailable = false;
    relationalGameStatsSnapshot = null;
    console.warn("Migração automática das estatísticas por jogo indisponível; usando o estado legado:", error.message);
    return legacyData;
  } finally {
    client?.release();
  }
}

function createRelationalPostsSnapshot(data = db) {
  return jsonObject(data.posts);
}

async function loadRelationalPosts(legacyData) {
  if (!postgresAvailable) return legacyData;
  try {
    const tables = await pgPool.query("SELECT to_regclass('public.lc_posts') AS posts, to_regclass('public.lc_post_comments') AS comments, to_regclass('public.lc_schema_migrations') AS migrations");
    if (!tables.rows[0]?.posts || !tables.rows[0]?.comments || !tables.rows[0]?.migrations) return legacyData;
    const marker = await pgPool.query(`
      SELECT applied_at FROM public.lc_schema_migrations
      WHERE version = '202611170004_posts_backfill'
    `);
    if (!marker.rows.length) return legacyData;
    relationalPostsAvailable = true;

    // A newer compatibility snapshot wins until the next queued save mirrors it.
    const postsUpdatedAt = new Date(marker.rows[0].applied_at || 0).getTime();
    if (legacyStateUpdatedAt > postsUpdatedAt + 1000) {
      relationalPostsSnapshot = null;
      return legacyData;
    }

    const client = await pgPool.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
      const postsResult = await client.query(`
        SELECT p.id,p.author_id,p.content,p.visibility,p.system_type,p.created_at,p.data,
          u.display_name AS author_name,u.slug AS author_slug,profile.avatar AS author_avatar
        FROM public.lc_posts p
        LEFT JOIN public.lc_users u ON u.id=p.author_id
        LEFT JOIN public.lc_user_profiles profile ON profile.user_id=p.author_id
        ORDER BY p.created_at,p.id
      `);
      const commentsResult = await client.query(`
        SELECT c.id,c.post_id,c.author_id,c.parent_comment_id,c.content,c.created_at,c.data,
          u.display_name AS author_name,u.slug AS author_slug,profile.avatar AS author_avatar
        FROM public.lc_post_comments c
        LEFT JOIN public.lc_users u ON u.id=c.author_id
        LEFT JOIN public.lc_user_profiles profile ON profile.user_id=c.author_id
        ORDER BY c.created_at,c.id
      `);
      const reactionsResult = await client.query("SELECT post_id,user_id,reaction FROM public.lc_post_reactions ORDER BY post_id,user_id,reaction");
      await client.query("COMMIT");

      const reactionsByPost = new Map();
      for (const row of reactionsResult.rows) {
        const postId = Number(row.post_id);
        if (!reactionsByPost.has(postId)) reactionsByPost.set(postId, []);
        reactionsByPost.get(postId).push({ userId: Number(row.user_id), reaction: String(row.reaction || "") });
      }
      const commentsByPost = new Map();
      for (const row of commentsResult.rows) {
        const postId = Number(row.post_id);
        const reactions = reactionsByPost.get(postId) || [];
        const data = jsonObject(row.data);
        const commentId = Number(row.id);
        const comment = {
          ...data,
          id: commentId,
          parentCommentId: row.parent_comment_id === null ? data.parentCommentId ?? null : Number(row.parent_comment_id),
          authorId: Number(row.author_id),
          author: row.author_name || data.author || "Jogador",
          authorSlug: row.author_slug || data.authorSlug || null,
          authorAvatar: data.authorAvatar || row.author_avatar || null,
          text: row.content,
          createdAt: row.created_at ? new Date(row.created_at).toISOString() : data.createdAt || null,
          likedBy: reactions.filter((item) => item.reaction === `comment:${commentId}:like`).map((item) => item.userId)
        };
        if (!commentsByPost.has(postId)) commentsByPost.set(postId, []);
        commentsByPost.get(postId).push(comment);
      }

      const posts = {};
      for (const row of postsResult.rows) {
        const id = Number(row.id), authorId = Number(row.author_id);
        const data = jsonObject(row.data);
        const reactions = reactionsByPost.get(id) || [];
        const visibility = String(row.visibility || "public");
        const post = {
          ...data,
          id,
          authorId,
          author: row.author_name || data.author || "Jogador",
          authorSlug: row.author_slug || data.authorSlug || null,
          authorAvatar: data.authorAvatar || row.author_avatar || null,
          text: row.content,
          createdAt: row.created_at ? new Date(row.created_at).toISOString() : data.createdAt || null,
          systemType: row.system_type || data.systemType || null,
          isPrivate: visibility === "private",
          isFriendsOnly: visibility === "friends",
          comments: commentsByPost.get(id) || [],
          likedBy: reactions.filter((item) => item.reaction === "like").map((item) => item.userId)
        };
        if (!posts[authorId]) posts[authorId] = [];
        posts[authorId].push(post);
      }
      relationalPostsSnapshot = null;
      return { ...legacyData, posts };
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch {}
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    relationalPostsAvailable = false;
    relationalPostsSnapshot = null;
    console.warn("Tabelas relacionais de publicações indisponíveis; usando o estado legado:", error.message);
    return legacyData;
  }
}

async function loadRelationalPostSaves(legacyData) {
  if (!postgresAvailable) return legacyData;
  try {
    const tables = await pgPool.query(`SELECT to_regclass('public.lc_post_saves') AS post_saves,
      to_regclass('public.lc_schema_migrations') AS migrations`);
    if (!tables.rows[0]?.post_saves || !tables.rows[0]?.migrations) return legacyData;
    const marker = await pgPool.query("SELECT applied_at FROM public.lc_schema_migrations WHERE version='202611170012_post_saves_backfill'");
    if (!marker.rows.length) return legacyData;
    relationalPostSavesAvailable = true;
    if (legacyStateUpdatedAt > new Date(marker.rows[0].applied_at || 0).getTime() + 1000) {
      relationalPostSavesSnapshot = null;
      return legacyData;
    }
    const result = await pgPool.query("SELECT post_id,user_id,created_at FROM public.lc_post_saves ORDER BY created_at DESC,user_id,post_id");
    const hydrated = hydratePostSaves(legacyData, result.rows);
    relationalPostSavesSnapshot = JSON.stringify(collectPostSavesSnapshot(hydrated));
    return hydrated;
  } catch (error) {
    relationalPostSavesAvailable = false;
    relationalPostSavesSnapshot = null;
    console.warn("Tabela relacional de posts salvos indisponível; usando o estado legado:", error.message);
    return legacyData;
  }
}

function createRelationalRelationshipsSnapshot(data = db) {
  return {
    friends: jsonObject(data.friends),
    follows: jsonObject(data.follows),
    userBlocks: jsonObject(data.userBlocks),
    friendRequests: Array.isArray(data.friendRequests) ? data.friendRequests : [],
    nextRequestId: Number(data.nextRequestId) || 1
  };
}

async function loadRelationalRelationships(legacyData) {
  if (!postgresAvailable) return legacyData;
  try {
    const tables = await pgPool.query(`SELECT
      to_regclass('public.lc_friendships') AS friendships,
      to_regclass('public.lc_friend_requests') AS requests,
      to_regclass('public.lc_follows') AS follows,
      to_regclass('public.lc_user_blocks') AS blocks,
      to_regclass('public.lc_schema_migrations') AS migrations`);
    if (!tables.rows[0]?.friendships || !tables.rows[0]?.requests || !tables.rows[0]?.follows
      || !tables.rows[0]?.blocks || !tables.rows[0]?.migrations) return legacyData;
    const marker = await pgPool.query(`SELECT applied_at FROM public.lc_schema_migrations
      WHERE version='202611170005_relationships_backfill'`);
    if (!marker.rows.length) return legacyData;
    relationalRelationshipsAvailable = true;

    const relationshipsUpdatedAt = new Date(marker.rows[0].applied_at || 0).getTime();
    if (legacyStateUpdatedAt > relationshipsUpdatedAt + 1000) {
      relationalRelationshipsSnapshot = null;
      return legacyData;
    }

    const client = await pgPool.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
      const friendships = await client.query("SELECT user_a_id,user_b_id,created_at FROM public.lc_friendships ORDER BY user_a_id,user_b_id");
      const requests = await client.query("SELECT id,from_user_id,to_user_id,status,created_at,data FROM public.lc_friend_requests ORDER BY id");
      const follows = await client.query("SELECT follower_id,followed_id FROM public.lc_follows ORDER BY followed_id,follower_id");
      const blocks = await client.query("SELECT blocker_id,blocked_id FROM public.lc_user_blocks ORDER BY blocker_id,blocked_id");
      await client.query("COMMIT");

      const users = Array.isArray(legacyData.users) ? legacyData.users : [];
      const friends = {};
      const followsByTarget = {};
      const blocksByOwner = {};
      const userIds = new Set(users.map((user) => Number(user.id)));
      for (const user of users) {
        const id = Number(user.id);
        const legacySystemFriends = (jsonObject(legacyData.friends)[id] || [])
          .filter((friend) => friend?.id === VERONICA_ID);
        friends[id] = legacySystemFriends.length ? legacySystemFriends.map((friend) => ({ ...friend, ...BOT_FRIEND })) : [{ ...BOT_FRIEND }];
      }
      for (const row of friendships.rows) {
        const a = Number(row.user_a_id), b = Number(row.user_b_id);
        if (!userIds.has(a) || !userIds.has(b)) continue;
        const createdAt = row.created_at ? new Date(row.created_at).toISOString() : null;
        friends[a].push({ id: friendIdForUser(b), userId: b, createdAt });
        friends[b].push({ id: friendIdForUser(a), userId: a, createdAt });
      }
      for (const row of follows.rows) {
        const followerId = Number(row.follower_id), followedId = Number(row.followed_id);
        if (userIds.has(followerId) && userIds.has(followedId)) (followsByTarget[followedId] ||= []).push(followerId);
      }
      for (const row of blocks.rows) {
        const blockerId = Number(row.blocker_id), blockedId = Number(row.blocked_id);
        if (userIds.has(blockerId) && userIds.has(blockedId)) (blocksByOwner[blockerId] ||= []).push(blockedId);
      }
      const friendRequests = requests.rows
        .filter((row) => userIds.has(Number(row.from_user_id)) && userIds.has(Number(row.to_user_id)))
        .map((row) => ({
          ...jsonObject(row.data),
          id: Number(row.id),
          fromUserId: Number(row.from_user_id),
          toUserId: Number(row.to_user_id),
          status: String(row.status || "pending"),
          createdAt: row.created_at ? new Date(row.created_at).toISOString() : null
        }));
      const nextRequestId = Math.max(Number(legacyData.nextRequestId) || 1, ...friendRequests.map((request) => request.id + 1), 1);
      relationalRelationshipsSnapshot = null;
      return {
        ...legacyData,
        friends,
        follows: followsByTarget,
        userBlocks: blocksByOwner,
        friendRequests,
        nextRequestId
      };
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch {}
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    relationalRelationshipsAvailable = false;
    relationalRelationshipsSnapshot = null;
    console.warn("Tabelas relacionais de relações sociais indisponíveis; usando o estado legado:", error.message);
    return legacyData;
  }
}

function relationalChatId(ownerId, friendKey) {
  const peerMatch = /^user-(\d+)$/.exec(String(friendKey || ""));
  if (peerMatch) {
    const peerId = Number(peerMatch[1]);
    return `direct:${Math.min(Number(ownerId), peerId)}:${Math.max(Number(ownerId), peerId)}`;
  }
  if (String(friendKey).startsWith("group-")) return String(friendKey);
  if (friendKey === "luna") return `bot:${ownerId}`;
  return `legacy:${ownerId}:${friendKey}`;
}

function createRelationalChatSnapshot(data = db) {
  const users = Array.isArray(data.users) ? data.users : [];
  const validUsers = new Set(users.map((user) => Number(user.id)));
  const userByName = new Map(users.flatMap((user) => [[String(user.name || "").toLowerCase(), Number(user.id)], [String(user.slug || "").toLowerCase(), Number(user.id)]]));
  const conversations = new Map(), messages = new Map(), members = new Map(), receipts = new Map(), reactions = new Map();
  const groups = jsonObject(data.privateGroups);
  for (const [ownerKey, chats] of Object.entries(jsonObject(data.conversations))) {
    const ownerId = Number(ownerKey);
    if (!validUsers.has(ownerId)) continue;
    for (const [friendKey, entries] of Object.entries(jsonObject(chats))) {
      const list = Array.isArray(entries) ? entries : [];
      const peerMatch = /^user-(\d+)$/.exec(friendKey);
      const peerId = peerMatch ? Number(peerMatch[1]) : null;
      const isGroup = friendKey.startsWith("group-");
      const groupId = isGroup ? friendKey.slice("group-".length) : null;
      const group = groupId ? groups[groupId] : null;
      const id = relationalChatId(ownerId, friendKey);
      const kind = peerId ? "direct" : isGroup ? "group" : friendKey === "luna" ? "bot" : "legacy";
      let memberIds = peerId ? [ownerId, peerId].filter((id) => validUsers.has(id))
        : group ? (Array.isArray(group.memberIds) ? group.memberIds : []).map(Number).filter((id) => validUsers.has(id)) : [ownerId];
      if (!memberIds.includes(ownerId)) memberIds.push(ownerId);
      const conversation = conversations.get(id) || { id, kind, ownerId, title: group?.name || null,
        createdAt: group?.createdAt || users.find((user) => Number(user.id) === ownerId)?.createdAt || null,
        data: group || (kind === "legacy" ? { legacyFriendKey: friendKey } : {}), memberIds: new Set() };
      memberIds.forEach((id) => conversation.memberIds.add(id));
      conversations.set(id, conversation);
      members.set(id, conversation.memberIds);

      for (const [messageIndex, rawMessage] of list.entries()) {
        const message = rawMessage && typeof rawMessage === "object" && !Array.isArray(rawMessage)
          ? rawMessage : (list[messageIndex] = { text: String(rawMessage || "") });
        if (!message.id) message.id = `legacy-${crypto.randomUUID()}`;
        if (!message.sentAt) message.sentAt = new Date().toISOString();
        const messageId = String(message.id);
        const senderId = Number(message.fromUserId) || (message.from === "me" ? ownerId
          : peerId || Number(userByName.get(String(message.from || "").toLowerCase())) || null);
        const messageData = { ...message };
        for (const key of ["id", "fromUserId", "text", "sentAt", "editedAt", "readAt", "reactions"]) delete messageData[key];
        const next = { id: messageId, conversationId: id, senderId: validUsers.has(senderId) ? senderId : null,
          content: String(message.text || ""), sentAt: postgresDate(message.sentAt),
          editedAt: message.editedAt ? postgresDate(message.editedAt) : null, data: messageData };
        const existing = messages.get(messageId);
        if (existing && (existing.conversationId !== id || existing.content !== next.content || existing.senderId !== next.senderId)) {
          throw new Error(`Cópias divergentes da mensagem ${messageId}; sincronização relacional cancelada.`);
        }
        if (!existing) messages.set(messageId, next);
        const receiptKey = `${messageId}:${ownerId}`;
        const readAt = message.readAt ? postgresDate(message.readAt) : null;
        if (!receipts.has(receiptKey) || (readAt && !receipts.get(receiptKey).readAt)) receipts.set(receiptKey, { messageId, userId: ownerId, readAt });
        for (const [emoji, ids] of Object.entries(jsonObject(message.reactions))) {
          for (const reactingId of (Array.isArray(ids) ? ids : []).map(Number).filter((id) => validUsers.has(id))) {
            const key = `${messageId}:${reactingId}:${emoji}`;
            if (!reactions.has(key)) reactions.set(key, { messageId, userId: reactingId, reaction: emoji });
          }
        }
      }
    }
  }
  for (const [groupId, group] of Object.entries(groups)) {
    const id = `group-${groupId}`;
    if (conversations.has(id)) continue;
    const memberIds = (Array.isArray(group.memberIds) ? group.memberIds : []).map(Number).filter((id) => validUsers.has(id));
    if (!memberIds.length) continue;
    conversations.set(id, { id, kind: "group", ownerId: Number(group.ownerId) || memberIds[0], title: group.name || null,
      createdAt: group.createdAt || null, data: group, memberIds: new Set(memberIds) });
  }
  return {
    conversations: [...conversations.values()].map(({ memberIds, ...conversation }) => conversation),
    members: [...conversations.values()].flatMap((conversation) => [...conversation.memberIds].map((userId) => ({ conversationId: conversation.id, userId }))),
    messages: [...messages.values()], receipts: [...receipts.values()], reactions: [...reactions.values()]
  };
}

async function loadRelationalChat(legacyData) {
  if (!postgresAvailable) return legacyData;
  try {
    const tables = await pgPool.query(`SELECT to_regclass('public.lc_conversations') AS conversations,
      to_regclass('public.lc_conversation_members') AS members,to_regclass('public.lc_messages') AS messages,
      to_regclass('public.lc_message_receipts') AS receipts,to_regclass('public.lc_message_reactions') AS reactions,
      to_regclass('public.lc_schema_migrations') AS migrations`);
    if (!tables.rows[0]?.conversations || !tables.rows[0]?.members || !tables.rows[0]?.messages
      || !tables.rows[0]?.receipts || !tables.rows[0]?.reactions || !tables.rows[0]?.migrations) return legacyData;
    const marker = await pgPool.query("SELECT applied_at FROM public.lc_schema_migrations WHERE version='202611170006_chat_backfill'");
    if (!marker.rows.length) return legacyData;
    relationalChatAvailable = true;
    const chatUpdatedAt = new Date(marker.rows[0].applied_at || 0).getTime();
    if (legacyStateUpdatedAt > chatUpdatedAt + 1000) {
      relationalChatSnapshot = null;
      return legacyData;
    }

    const client = await pgPool.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
      const conversations = await client.query("SELECT id,kind,owner_id,title,created_at,data FROM public.lc_conversations ORDER BY id");
      const members = await client.query("SELECT conversation_id,user_id FROM public.lc_conversation_members ORDER BY conversation_id,user_id");
      const messages = await client.query("SELECT id,conversation_id,sender_id,content,sent_at,edited_at,data FROM public.lc_messages ORDER BY conversation_id,sent_at,id");
      const receipts = await client.query("SELECT message_id,user_id,read_at FROM public.lc_message_receipts");
      const reactions = await client.query("SELECT message_id,user_id,reaction FROM public.lc_message_reactions ORDER BY message_id,user_id");
      await client.query("COMMIT");
      const users = Array.isArray(legacyData.users) ? legacyData.users : [];
      const usersById = new Map(users.map((user) => [Number(user.id), user]));
      const membersByConversation = new Map();
      for (const row of members.rows) (membersByConversation.get(row.conversation_id) || (membersByConversation.set(row.conversation_id, []), membersByConversation.get(row.conversation_id))).push(Number(row.user_id));
      const receiptsByMessage = new Map(receipts.rows.map((row) => [`${row.message_id}:${row.user_id}`, row.read_at ? new Date(row.read_at).toISOString() : null]));
      const reactionsByMessage = new Map();
      for (const row of reactions.rows) {
        const map = reactionsByMessage.get(row.message_id) || {};
        (map[row.reaction] ||= []).push(Number(row.user_id));
        reactionsByMessage.set(row.message_id, map);
      }
      const next = { ...legacyData, conversations: {}, privateGroups: { ...jsonObject(legacyData.privateGroups) } };
      const convById = new Map(conversations.rows.map((row) => [row.id, row]));
      for (const row of conversations.rows) {
        const data = jsonObject(row.data);
        if (row.kind === "group") {
          const groupId = String(row.id).replace(/^group-/, "");
          next.privateGroups[groupId] = { ...data, id: groupId, name: row.title || data.name || "Conversa em grupo",
            ownerId: Number(row.owner_id) || Number(data.ownerId) || null,
            memberIds: membersByConversation.get(row.id) || [],
            createdAt: row.created_at ? new Date(row.created_at).toISOString() : data.createdAt || null };
        }
      }
      for (const row of messages.rows) {
        const conversation = convById.get(row.conversation_id);
        if (!conversation) continue;
        const data = jsonObject(row.data), senderId = row.sender_id == null ? null : Number(row.sender_id);
        let key;
        if (conversation.kind === "direct") {
          const pair = String(conversation.id).match(/^direct:(\d+):(\d+)$/);
          if (!pair) continue;
          const [a, b] = [Number(pair[1]), Number(pair[2])];
          for (const ownerId of [a, b]) {
            key = `user-${ownerId === a ? b : a}`;
            next.conversations[ownerId] ||= {};
            next.conversations[ownerId][key] ||= [];
            next.conversations[ownerId][key].push({ ...data, id: row.id, from: senderId === ownerId ? "me" : usersById.get(senderId)?.name || data.from || "Mensagem", ...(senderId ? { fromUserId: senderId } : {}), text: row.content, sentAt: new Date(row.sent_at).toISOString(), ...(row.edited_at ? { editedAt: new Date(row.edited_at).toISOString() } : {}), readAt: receiptsByMessage.get(`${row.id}:${ownerId}`) || null, ...(reactionsByMessage.has(row.id) ? { reactions: reactionsByMessage.get(row.id) } : {}) });
          }
          continue;
        }
        const owners = membersByConversation.get(row.conversation_id) || [];
        for (const ownerId of owners) {
          key = conversation.kind === "group" ? row.conversation_id
            : conversation.kind === "bot" ? "luna"
              : String(data.legacyFriendKey || String(conversation.id).split(":").slice(2).join(":"));
          next.conversations[ownerId] ||= {};
          next.conversations[ownerId][key] ||= [];
          next.conversations[ownerId][key].push({ ...data, id: row.id, from: senderId === ownerId ? "me" : usersById.get(senderId)?.name || data.from || "Assistente", ...(senderId ? { fromUserId: senderId } : {}), text: row.content, sentAt: new Date(row.sent_at).toISOString(), ...(row.edited_at ? { editedAt: new Date(row.edited_at).toISOString() } : {}), readAt: receiptsByMessage.get(`${row.id}:${ownerId}`) || null, ...(reactionsByMessage.has(row.id) ? { reactions: reactionsByMessage.get(row.id) } : {}) });
        }
      }
      relationalChatSnapshot = JSON.stringify(createRelationalChatSnapshot(next));
      return next;
    } catch (error) { try { await client.query("ROLLBACK"); } catch {} throw error; }
    finally { client.release(); }
  } catch (error) {
    relationalChatAvailable = false;
    relationalChatSnapshot = null;
    console.warn("Tabelas relacionais do chat indisponíveis; usando o estado legado:", error.message);
    return legacyData;
  }
}

function createRelationalNotificationsSnapshot(data = db) {
  const users = new Set((Array.isArray(data.users) ? data.users : []).map((user) => Number(user.id)));
  const notifications = [];
  for (const [ownerKey, entries] of Object.entries(jsonObject(data.notifications))) {
    const userId = Number(ownerKey);
    if (!users.has(userId)) continue;
    for (const notification of (Array.isArray(entries) ? entries : []).slice(0, 60)) {
      const id = Number(notification?.id);
      if (!Number.isSafeInteger(id) || id < 1) throw new Error("Notificação sem ID numérico; sincronização cancelada.");
      const extra = { ...notification };
      for (const key of ["id", "type", "read", "createdAt"]) delete extra[key];
      notifications.push({ id, userId, type: String(notification.type || "general"), read: Boolean(notification.read),
        createdAt: postgresDate(notification.createdAt), data: extra });
    }
  }
  const seen = new Set();
  for (const item of notifications) {
    if (seen.has(item.id)) throw new Error(`ID de notificação repetido (${item.id}); sincronização cancelada.`);
    seen.add(item.id);
  }
  return { notifications };
}

async function loadRelationalNotifications(legacyData) {
  if (!postgresAvailable) return legacyData;
  try {
    const tables = await pgPool.query(`SELECT to_regclass('public.lc_notifications') AS notifications,
      to_regclass('public.lc_schema_migrations') AS migrations`);
    if (!tables.rows[0]?.notifications || !tables.rows[0]?.migrations) return legacyData;
    const marker = await pgPool.query("SELECT applied_at FROM public.lc_schema_migrations WHERE version='202611170007_notifications_backfill'");
    if (!marker.rows.length) return legacyData;
    relationalNotificationsAvailable = true;
    const markerTime = new Date(marker.rows[0].applied_at || 0).getTime();
    if (legacyStateUpdatedAt > markerTime + 1000) {
      relationalNotificationsSnapshot = null;
      return legacyData;
    }
    const result = await pgPool.query(`SELECT id,user_id,type,is_read,created_at,data FROM public.lc_notifications
      ORDER BY user_id,created_at DESC,id DESC`);
    const notifications = {};
    let maxId = Number(legacyData.nextNotificationId) || 1;
    const validUsers = new Set((Array.isArray(legacyData.users) ? legacyData.users : []).map((user) => Number(user.id)));
    for (const row of result.rows) {
      const userId = Number(row.user_id), id = Number(row.id);
      if (!validUsers.has(userId)) continue;
      (notifications[userId] ||= []).push({ ...jsonObject(row.data), id, type: String(row.type || "general"),
        read: Boolean(row.is_read), createdAt: row.created_at ? new Date(row.created_at).toISOString() : null });
      maxId = Math.max(maxId, id + 1);
    }
    for (const entries of Object.values(notifications)) entries.splice(60);
    const next = { ...legacyData, notifications, nextNotificationId: maxId };
    relationalNotificationsSnapshot = JSON.stringify(createRelationalNotificationsSnapshot(next));
    return next;
  } catch (error) {
    relationalNotificationsAvailable = false;
    relationalNotificationsSnapshot = null;
    console.warn("Tabela relacional de notificações indisponível; usando o estado legado:", error.message);
    return legacyData;
  }
}

function createRelationalCommunitiesSnapshot(data = db) {
  const users = Array.isArray(data.users) ? data.users : [];
  const validUsers = new Set(users.map((user) => Number(user.id)));
  const byAuthor = new Map(users.flatMap((user) => [[String(user.name || "").toLowerCase(), Number(user.id)], [String(user.slug || "").toLowerCase(), Number(user.id)]]));
  const resolveAuthor = (item, fallback = null) => {
    const id = Number(item?.authorId);
    return validUsers.has(id) ? id : Number(byAuthor.get(String(item?.authorSlug || item?.author || "").toLowerCase())) || fallback;
  };
  const communities = [], members = [], posts = [], comments = [], topics = [], forumComments = [];
  const communityIds = new Set(), postIds = new Set(), commentIds = new Set(), topicIds = new Set(), forumCommentIds = new Set();
  for (const community of Array.isArray(data.communities) ? data.communities : []) {
    const id = String(community?.id || "").trim();
    if (!id || communityIds.has(id)) throw new Error("Comunidade sem ID ou com ID repetido; sincronização cancelada.");
    communityIds.add(id);
    const ownerId = Number(community.ownerId);
    const extra = { ...community };
    for (const key of ["id", "ownerId", "name", "visibility", "createdAt", "members", "pendingJoins", "roles", "memberJoinedAt", "posts", "forumTopics"]) delete extra[key];
    communities.push({ id, ownerId: validUsers.has(ownerId) ? ownerId : null, name: String(community.name || "Comunidade"),
      visibility: String(community.visibility || "public"), createdAt: postgresDate(community.createdAt), data: extra });

    const memberStatus = new Map();
    for (const userId of (Array.isArray(community.members) ? community.members : []).map(Number)) if (validUsers.has(userId)) memberStatus.set(userId, "active");
    for (const userId of (Array.isArray(community.pendingJoins) ? community.pendingJoins : []).map(Number)) if (validUsers.has(userId)) memberStatus.set(userId, "pending");
    if (validUsers.has(ownerId)) memberStatus.set(ownerId, "active");
    const roles = jsonObject(community.roles), joinedAt = jsonObject(community.memberJoinedAt);
    for (const [userId, status] of memberStatus) members.push({ communityId: id, userId,
      role: String(roles[userId] || (userId === ownerId ? "owner" : "member")), status,
      joinedAt: postgresDate(joinedAt[userId] || community.createdAt), data: {} });

    for (const post of Array.isArray(community.posts) ? community.posts : []) {
      const postId = Number(post?.id);
      if (!Number.isSafeInteger(postId) || postId < 1 || postIds.has(postId)) throw new Error(`Post inválido ou duplicado na comunidade ${id}; sincronização cancelada.`);
      postIds.add(postId);
      const authorId = resolveAuthor(post);
      const postData = { ...post };
      for (const key of ["id", "authorId", "text", "createdAt", "comments"]) delete postData[key];
      posts.push({ id: postId, communityId: id, authorId: validUsers.has(authorId) ? authorId : null,
        content: String(post.text || ""), createdAt: postgresDate(post.createdAt || community.createdAt), data: postData });
      for (const comment of Array.isArray(post.comments) ? post.comments : []) {
        const commentId = Number(comment?.id);
        if (!Number.isSafeInteger(commentId) || commentId < 1 || commentIds.has(commentId)) throw new Error(`Comentário inválido ou duplicado no post ${postId}; sincronização cancelada.`);
        commentIds.add(commentId);
        const commentData = { ...comment };
        for (const key of ["id", "authorId", "text", "createdAt"]) delete commentData[key];
        comments.push({ id: commentId, postId, authorId: resolveAuthor(comment), content: String(comment.text || ""),
          createdAt: postgresDate(comment.createdAt || post.createdAt || community.createdAt), data: commentData });
      }
    }
    for (const topic of Array.isArray(community.forumTopics) ? community.forumTopics : []) {
      const topicId = Number(topic?.id);
      if (!Number.isSafeInteger(topicId) || topicId < 1 || topicIds.has(topicId)) throw new Error(`Tópico inválido ou duplicado na comunidade ${id}; sincronização cancelada.`);
      topicIds.add(topicId);
      const topicData = { ...topic };
      for (const key of ["id", "authorId", "title", "createdAt", "comments"]) delete topicData[key];
      topics.push({ id: topicId, communityId: id, authorId: resolveAuthor(topic),
        title: String(topic.title || "Tópico sem título"), createdAt: postgresDate(topic.createdAt || community.createdAt), data: topicData });
      for (const comment of Array.isArray(topic.comments) ? topic.comments : []) {
        const commentId = Number(comment?.id);
        if (!Number.isSafeInteger(commentId) || commentId < 1 || forumCommentIds.has(commentId)) throw new Error(`Comentário inválido ou duplicado no tópico ${topicId}; sincronização cancelada.`);
        forumCommentIds.add(commentId);
        const commentData = { ...comment };
        for (const key of ["id", "authorId", "text", "createdAt"]) delete commentData[key];
        forumComments.push({ id: commentId, topicId, authorId: resolveAuthor(comment), content: String(comment.text || ""),
          createdAt: postgresDate(comment.createdAt || topic.createdAt || community.createdAt), data: commentData });
      }
    }
  }
  return { communities, members, posts, comments, topics, forumComments };
}

async function loadRelationalCommunities(legacyData) {
  if (!postgresAvailable) return legacyData;
  try {
    const tables = await pgPool.query(`SELECT to_regclass('public.lc_communities') AS communities,
      to_regclass('public.lc_community_members') AS members,to_regclass('public.lc_community_posts') AS posts,
      to_regclass('public.lc_community_comments') AS comments,to_regclass('public.lc_forum_topics') AS topics,
      to_regclass('public.lc_forum_comments') AS forum_comments,to_regclass('public.lc_schema_migrations') AS migrations`);
    if (!tables.rows[0]?.communities || !tables.rows[0]?.members || !tables.rows[0]?.posts || !tables.rows[0]?.comments
      || !tables.rows[0]?.topics || !tables.rows[0]?.forum_comments || !tables.rows[0]?.migrations) return legacyData;
    const marker = await pgPool.query("SELECT applied_at FROM public.lc_schema_migrations WHERE version='202611170008_communities_backfill'");
    if (!marker.rows.length) return legacyData;
    relationalCommunitiesAvailable = true;
    if (legacyStateUpdatedAt > new Date(marker.rows[0].applied_at || 0).getTime() + 1000) {
      relationalCommunitiesSnapshot = null;
      return legacyData;
    }
    const client = await pgPool.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
      const communities = await client.query("SELECT id,owner_id,name,visibility,created_at,data FROM public.lc_communities ORDER BY created_at,id");
      const members = await client.query("SELECT community_id,user_id,role,status,joined_at,data FROM public.lc_community_members ORDER BY community_id,user_id");
      const posts = await client.query("SELECT id,community_id,author_id,content,created_at,data FROM public.lc_community_posts ORDER BY created_at,id");
      const comments = await client.query("SELECT id,post_id,author_id,content,created_at,data FROM public.lc_community_comments ORDER BY created_at,id");
      const topics = await client.query("SELECT id,community_id,author_id,title,created_at,data FROM public.lc_forum_topics ORDER BY created_at,id");
      const forumComments = await client.query("SELECT id,topic_id,author_id,content,created_at,data FROM public.lc_forum_comments ORDER BY created_at,id");
      await client.query("COMMIT");
      const users = Array.isArray(legacyData.users) ? legacyData.users : [];
      const usersById = new Map(users.map((user) => [Number(user.id), user]));
      const result = [];
      const byCommunity = new Map();
      for (const row of communities.rows) {
        const item = { ...jsonObject(row.data), id: String(row.id), ownerId: row.owner_id == null ? null : Number(row.owner_id),
          name: row.name, visibility: row.visibility, createdAt: new Date(row.created_at).toISOString(), members: [], pendingJoins: [],
          roles: {}, memberJoinedAt: {}, posts: [], forumTopics: [] };
        result.push(item); byCommunity.set(item.id, item);
      }
      const postsById = new Map(), topicsById = new Map();
      for (const row of members.rows) {
        const item = byCommunity.get(String(row.community_id)); if (!item) continue;
        const id = Number(row.user_id), status = String(row.status || "active");
        if (status === "pending") item.pendingJoins.push(id); else item.members.push(id);
        item.roles[id] = String(row.role || "member");
        if (row.joined_at) item.memberJoinedAt[id] = new Date(row.joined_at).toISOString();
      }
      for (const row of posts.rows) {
        const community = byCommunity.get(String(row.community_id)); if (!community) continue;
        const authorId = row.author_id == null ? null : Number(row.author_id);
        const postData = jsonObject(row.data);
        const item = { ...postData, id: Number(row.id), authorId, author: usersById.get(authorId)?.name || postData.author || "Jogador",
          authorSlug: usersById.get(authorId)?.slug || postData.authorSlug || null, text: row.content, createdAt: new Date(row.created_at).toISOString(), comments: [] };
        community.posts.push(item); postsById.set(Number(row.id), item);
      }
      for (const row of comments.rows) {
        const post = postsById.get(Number(row.post_id)); if (!post) continue;
        const authorId = row.author_id == null ? null : Number(row.author_id);
        const commentData = jsonObject(row.data);
        post.comments.push({ ...commentData, id: Number(row.id), authorId, author: usersById.get(authorId)?.name || commentData.author || "Jogador",
          authorSlug: usersById.get(authorId)?.slug || commentData.authorSlug || null, text: row.content, createdAt: new Date(row.created_at).toISOString() });
      }
      for (const row of topics.rows) {
        const community = byCommunity.get(String(row.community_id)); if (!community) continue;
        const authorId = row.author_id == null ? null : Number(row.author_id);
        const topicData = jsonObject(row.data);
        const item = { ...topicData, id: Number(row.id), authorId, author: usersById.get(authorId)?.name || topicData.author || "Jogador",
          authorSlug: usersById.get(authorId)?.slug || topicData.authorSlug || null, title: row.title, createdAt: new Date(row.created_at).toISOString(), comments: [] };
        community.forumTopics.push(item); topicsById.set(Number(row.id), item);
      }
      for (const row of forumComments.rows) {
        const topic = topicsById.get(Number(row.topic_id)); if (!topic) continue;
        const authorId = row.author_id == null ? null : Number(row.author_id);
        const commentData = jsonObject(row.data);
        topic.comments.push({ ...commentData, id: Number(row.id), authorId, author: usersById.get(authorId)?.name || commentData.author || "Jogador",
          authorSlug: usersById.get(authorId)?.slug || commentData.authorSlug || null, text: row.content, createdAt: new Date(row.created_at).toISOString() });
      }
      const next = { ...legacyData, communities: result,
        nextCommunityPostId: Math.max(Number(legacyData.nextCommunityPostId) || 1, ...posts.rows.map((row) => Number(row.id) + 1), 1),
        nextForumTopicId: Math.max(Number(legacyData.nextForumTopicId) || 1, ...topics.rows.map((row) => Number(row.id) + 1), 1),
        nextCommentId: Math.max(Number(legacyData.nextCommentId) || 1, ...comments.rows.map((row) => Number(row.id) + 1), ...forumComments.rows.map((row) => Number(row.id) + 1), 1) };
      relationalCommunitiesSnapshot = JSON.stringify(createRelationalCommunitiesSnapshot(next));
      return next;
    } catch (error) { try { await client.query("ROLLBACK"); } catch {} throw error; }
    finally { client.release(); }
  } catch (error) {
    relationalCommunitiesAvailable = false; relationalCommunitiesSnapshot = null;
    console.warn("Tabelas relacionais de comunidades indisponíveis; usando o estado legado:", error.message);
    return legacyData;
  }
}

async function loadRelationalEconomy(legacyData) {
  if (!postgresAvailable) return legacyData;
  try {
    const tables = await pgPool.query(`SELECT to_regclass('public.lc_user_wallets') AS wallets,
      to_regclass('public.lc_store_items') AS items,to_regclass('public.lc_user_inventory') AS inventory,
      to_regclass('public.lc_wallet_transactions') AS transactions,to_regclass('public.lc_achievements') AS achievements,
      to_regclass('public.lc_user_achievements') AS user_achievements,to_regclass('public.lc_schema_migrations') AS migrations`);
    if (Object.values(tables.rows[0] || {}).some((value) => !value)) return legacyData;
    const marker = await pgPool.query("SELECT applied_at FROM public.lc_schema_migrations WHERE version='202611170009_economy_backfill'");
    if (!marker.rows.length) return legacyData;
    relationalEconomyAvailable = true;
    if (legacyStateUpdatedAt > new Date(marker.rows[0].applied_at || 0).getTime() + 1000) {
      relationalEconomySnapshot = null;
      return legacyData;
    }
    const client = await pgPool.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
      const wallets = await client.query("SELECT user_id,balance,data FROM public.lc_user_wallets ORDER BY user_id");
      const items = await client.query("SELECT id,data FROM public.lc_store_items ORDER BY category,name,id");
      const inventory = await client.query("SELECT user_id,item_id,acquired_at,data FROM public.lc_user_inventory ORDER BY user_id,item_id");
      const transactions = await client.query("SELECT id,user_id,amount,transaction_type,reference_id,created_at,data FROM public.lc_wallet_transactions ORDER BY created_at DESC,id DESC");
      const achievements = await client.query("SELECT id,name,category,data FROM public.lc_achievements ORDER BY category,name,id");
      const userAchievements = await client.query("SELECT user_id,achievement_id,acquired_at,data FROM public.lc_user_achievements ORDER BY user_id,achievement_id");
      await client.query("COMMIT");
      const hydrated = hydrateEconomyData(legacyData, { wallets: wallets.rows, items: items.rows, inventory: inventory.rows,
        transactions: transactions.rows, achievements: achievements.rows, userAchievements: userAchievements.rows });
      if (hydrated.storeItems.length) STORE_ITEMS = hydrated.storeItems;
      relationalEconomySnapshot = JSON.stringify(collectEconomySnapshot(hydrated.data, STORE_ITEMS, BADGES));
      return hydrated.data;
    } catch (error) { try { await client.query("ROLLBACK"); } catch {} throw error; }
    finally { client.release(); }
  } catch (error) {
    relationalEconomyAvailable = false;
    relationalEconomySnapshot = null;
    console.warn("Tabelas relacionais da loja e conquistas indisponíveis; usando o estado legado:", error.message);
    return legacyData;
  }
}

async function loadRelationalAds(legacyData) {
  if (!postgresAvailable) return legacyData;
  try {
    const tables = await pgPool.query("SELECT to_regclass('public.lc_ads') AS ads,to_regclass('public.lc_schema_migrations') AS migrations");
    if (!tables.rows[0]?.ads || !tables.rows[0]?.migrations) return legacyData;
    const marker = await pgPool.query("SELECT applied_at FROM public.lc_schema_migrations WHERE version='202611170010_ads_backfill'");
    if (!marker.rows.length) return legacyData;
    relationalAdsAvailable = true;
    if (legacyStateUpdatedAt > new Date(marker.rows[0].applied_at || 0).getTime() + 1000) {
      relationalAdsSnapshot = null;
      return legacyData;
    }
    const result = await pgPool.query("SELECT id,owner_id,status,starts_at,ends_at,created_at,data FROM public.lc_ads ORDER BY created_at DESC,id");
    const hydrated = hydrateAds(legacyData, result.rows);
    relationalAdsSnapshot = JSON.stringify(collectAdsSnapshot(hydrated));
    return hydrated;
  } catch (error) {
    relationalAdsAvailable = false;
    relationalAdsSnapshot = null;
    console.warn("Tabela relacional de anúncios indisponível; usando o estado legado:", error.message);
    return legacyData;
  }
}

async function loadRelationalReports(legacyData) {
  if (!postgresAvailable) return legacyData;
  try {
    const tables = await pgPool.query(`SELECT to_regclass('public.lc_user_reports') AS user_reports,
      to_regclass('public.lc_bug_reports') AS bug_reports,to_regclass('public.lc_schema_migrations') AS migrations`);
    if (!tables.rows[0]?.user_reports || !tables.rows[0]?.bug_reports || !tables.rows[0]?.migrations) return legacyData;
    const schema = await pgPool.query("SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='lc_user_reports' AND column_name='external_id'");
    if (!schema.rows.length) return legacyData;
    const marker = await pgPool.query("SELECT applied_at FROM public.lc_schema_migrations WHERE version='202611170011_reports_backfill'");
    if (!marker.rows.length) return legacyData;
    relationalReportsAvailable = true;
    if (legacyStateUpdatedAt > new Date(marker.rows[0].applied_at || 0).getTime() + 1000) {
      relationalReportsSnapshot = null;
      return legacyData;
    }
    const client = await pgPool.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
      const userReports = await client.query("SELECT id,external_id,reporter_id,reported_user_id,reason,status,created_at,data FROM public.lc_user_reports ORDER BY created_at DESC,id DESC");
      const bugReports = await client.query("SELECT id,user_id,status,created_at,data FROM public.lc_bug_reports ORDER BY created_at DESC,id DESC");
      await client.query("COMMIT");
      const hydrated = hydrateReports(legacyData, { userReports: userReports.rows, bugReports: bugReports.rows });
      relationalReportsSnapshot = JSON.stringify(collectReportsSnapshot(hydrated));
      return hydrated;
    } catch (error) { try { await client.query("ROLLBACK"); } catch {} throw error; }
    finally { client.release(); }
  } catch (error) {
    relationalReportsAvailable = false;
    relationalReportsSnapshot = null;
    console.warn("Tabelas relacionais de denúncias indisponíveis; usando o estado legado:", error.message);
    return legacyData;
  }
}

async function upsertRelationalUsers(client, userSnapshot) {
  const ids = [];
  const platforms = jsonObject(userSnapshot.platforms);
  for (const user of userSnapshot.users) {
    const id = Number(user.id);
    if (!Number.isSafeInteger(id) || id < 1) continue;
    ids.push(id);
    const data = { ...user };
    for (const key of ["id", "email", "slug", "name", "passwordHash", "createdAt", "avatar", "bio", "games"]) delete data[key];
    await client.query(`
      INSERT INTO public.lc_users (id,email,slug,display_name,password_hash,created_at,data)
      VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)
      ON CONFLICT (id) DO UPDATE SET email=EXCLUDED.email,slug=EXCLUDED.slug,
        display_name=EXCLUDED.display_name,password_hash=EXCLUDED.password_hash,
        created_at=EXCLUDED.created_at,data=EXCLUDED.data
    `, [id, String(user.email || "").trim().toLowerCase(), String(user.slug || "player"), String(user.name || "Player"), user.passwordHash || null, postgresDate(user.createdAt), JSON.stringify(data)]);
    await client.query(`
      INSERT INTO public.lc_user_profiles (user_id,avatar,bio,favorite_games,data)
      VALUES ($1,$2,$3,$4,'{}'::jsonb)
      ON CONFLICT (user_id) DO UPDATE SET avatar=EXCLUDED.avatar,bio=EXCLUDED.bio,
        favorite_games=EXCLUDED.favorite_games
    `, [id, user.avatar || null, String(user.bio || ""), Array.isArray(user.games) ? user.games.map(String) : []]);

    await client.query("DELETE FROM public.lc_user_platforms WHERE user_id=$1", [id]);
    for (const platform of (Array.isArray(platforms[id]) ? platforms[id] : [])) {
      const platformId = String(platform?.id || "").trim();
      if (!platformId) continue;
      await client.query(`INSERT INTO public.lc_user_platforms (user_id,platform_id,connected,data)
        VALUES ($1,$2,$3,$4::jsonb) ON CONFLICT (user_id,platform_id)
        DO UPDATE SET connected=EXCLUDED.connected,data=EXCLUDED.data`,
      [id, platformId, Boolean(platform.connected), JSON.stringify(platform)]);
    }
  }
  await client.query("DELETE FROM public.lc_users WHERE NOT (id = ANY($1::bigint[]))", [ids]);
}

async function upsertRelationalPosts(client, postsSnapshot, userSnapshot) {
  if (!postsSnapshot || typeof postsSnapshot !== "object" || Array.isArray(postsSnapshot)) {
    throw new Error("Snapshot de publicações inválido; sincronização cancelada.");
  }
  const users = Array.isArray(userSnapshot.users) ? userSnapshot.users : [];
  const validUserIds = new Set(users.map((user) => Number(user.id)).filter((id) => Number.isSafeInteger(id) && id > 0));
  const userBySlug = new Map(users.map((user) => [String(user.slug || "").toLowerCase(), Number(user.id)]));
  const userByName = new Map(users.map((user) => [String(user.name || "").toLowerCase(), Number(user.id)]));
  const postIds = [];
  const commentIds = [];
  const reactionWrites = [];

  for (const [ownerKey, ownerPosts] of Object.entries(postsSnapshot)) {
    const ownerId = Number(ownerKey);
    if (!validUserIds.has(ownerId)) continue;
    for (const post of Array.isArray(ownerPosts) ? ownerPosts : []) {
      const postId = Number(post?.id);
      if (!Number.isSafeInteger(postId) || postId < 1) throw new Error("Publicação com ID inválido; sincronização cancelada.");
      const authorId = Number(post.authorId || ownerId);
      if (!validUserIds.has(authorId)) throw new Error(`Autor inválido na publicação ${postId}; sincronização cancelada.`);
      postIds.push(postId);
      const visibility = post.isPrivate ? "private" : post.isFriendsOnly ? "friends" : "public";
      const data = { ...post };
      for (const key of ["id", "authorId", "text", "comments", "likedBy", "likes", "createdAt", "systemType", "isPrivate", "isFriendsOnly"]) delete data[key];
      await client.query(`
        INSERT INTO public.lc_posts (id,author_id,content,visibility,system_type,created_at,data)
        VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)
        ON CONFLICT (id) DO UPDATE SET author_id=EXCLUDED.author_id,content=EXCLUDED.content,
          visibility=EXCLUDED.visibility,system_type=EXCLUDED.system_type,created_at=EXCLUDED.created_at,data=EXCLUDED.data
      `, [postId, authorId, String(post.text || ""), visibility, post.systemType || null, postgresDate(post.createdAt), JSON.stringify(data)]);

      for (const userId of (Array.isArray(post.likedBy) ? post.likedBy : []).map(Number)) {
        if (validUserIds.has(userId)) reactionWrites.push([postId, userId, "like"]);
      }
      for (const comment of Array.isArray(post.comments) ? post.comments : []) {
        const commentId = Number(comment?.id);
        if (!Number.isSafeInteger(commentId) || commentId < 1) throw new Error(`Comentário sem ID válido na publicação ${postId}; sincronização cancelada.`);
        const commentAuthorId = Number(comment.authorId)
          || userBySlug.get(String(comment.authorSlug || "").toLowerCase())
          || userByName.get(String(comment.author || "").toLowerCase())
          || authorId;
        if (!validUserIds.has(commentAuthorId)) throw new Error(`Autor inválido no comentário ${commentId}; sincronização cancelada.`);
        commentIds.push(commentId);
        const commentData = { ...comment };
        for (const key of ["id", "postId", "parentCommentId", "authorId", "author", "authorSlug", "text", "createdAt", "likedBy", "likes"]) delete commentData[key];
        const parentCommentId = comment.parentCommentId == null ? null : Number(comment.parentCommentId);
        await client.query(`
          INSERT INTO public.lc_post_comments (id,post_id,author_id,parent_comment_id,content,created_at,data)
          VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)
          ON CONFLICT (id) DO UPDATE SET post_id=EXCLUDED.post_id,author_id=EXCLUDED.author_id,
            parent_comment_id=EXCLUDED.parent_comment_id,content=EXCLUDED.content,created_at=EXCLUDED.created_at,data=EXCLUDED.data
        `, [commentId, postId, commentAuthorId, parentCommentId, String(comment.text || ""), postgresDate(comment.createdAt || post.createdAt), JSON.stringify(commentData)]);
        for (const userId of (Array.isArray(comment.likedBy) ? comment.likedBy : []).map(Number)) {
          if (validUserIds.has(userId)) reactionWrites.push([postId, userId, `comment:${commentId}:like`]);
        }
      }
    }
  }

  await client.query("DELETE FROM public.lc_post_reactions WHERE post_id=ANY($1::bigint[])", [postIds]);
  for (const [postId, userId, reaction] of reactionWrites) {
    await client.query("INSERT INTO public.lc_post_reactions (post_id,user_id,reaction) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING", [postId, userId, reaction]);
  }
  await client.query("DELETE FROM public.lc_post_comments WHERE NOT (id=ANY($1::bigint[]))", [commentIds]);
  await client.query("DELETE FROM public.lc_posts WHERE NOT (id=ANY($1::bigint[]))", [postIds]);
}

async function upsertRelationalRelationships(client, relationshipSnapshot, userSnapshot) {
  const users = Array.isArray(userSnapshot.users) ? userSnapshot.users : [];
  const userIds = new Set(users.map((user) => Number(user.id)).filter((id) => Number.isSafeInteger(id) && id > 0));
  const friendshipsByPair = new Map();
  for (const [ownerKey, entries] of Object.entries(jsonObject(relationshipSnapshot.friends))) {
    const ownerId = Number(ownerKey);
    if (!userIds.has(ownerId)) continue;
    for (const friend of Array.isArray(entries) ? entries : []) {
      const match = /^user-(\d+)$/.exec(String(friend?.id || ""));
      const otherId = Number(friend?.userId || match?.[1]);
      if (!userIds.has(otherId) || ownerId === otherId) continue;
      const a = Math.min(ownerId, otherId), b = Math.max(ownerId, otherId);
      const key = `${a}:${b}`;
      if (!friendshipsByPair.has(key) || (!friendshipsByPair.get(key).createdAt && friend.createdAt)) {
        friendshipsByPair.set(key, { a, b, createdAt: friend.createdAt || null });
      }
    }
  }

  const follows = new Set();
  for (const [followedKey, followerEntries] of Object.entries(jsonObject(relationshipSnapshot.follows))) {
    const followedId = Number(followedKey);
    if (!userIds.has(followedId)) continue;
    for (const followerId of (Array.isArray(followerEntries) ? followerEntries : []).map(Number)) {
      if (userIds.has(followerId) && followerId !== followedId) follows.add(`${followerId}:${followedId}`);
    }
  }

  const blocks = new Set();
  for (const [blockerKey, blockedEntries] of Object.entries(jsonObject(relationshipSnapshot.userBlocks))) {
    const blockerId = Number(blockerKey);
    if (!userIds.has(blockerId)) continue;
    for (const blockedId of (Array.isArray(blockedEntries) ? blockedEntries : []).map(Number)) {
      if (userIds.has(blockedId) && blockedId !== blockerId) blocks.add(`${blockerId}:${blockedId}`);
    }
  }

  const requests = [];
  const requestIds = new Set();
  for (const request of Array.isArray(relationshipSnapshot.friendRequests) ? relationshipSnapshot.friendRequests : []) {
    const id = Number(request?.id), fromId = Number(request?.fromUserId), toId = Number(request?.toUserId);
    if (!Number.isSafeInteger(id) || id < 1 || requestIds.has(id) || !userIds.has(fromId) || !userIds.has(toId) || fromId === toId) continue;
    requestIds.add(id);
    const data = { ...request };
    for (const key of ["id", "fromUserId", "toUserId", "status", "createdAt"]) delete data[key];
    requests.push({
      id,
      fromId,
      toId,
      status: String(request.status || "pending"),
      createdAt: postgresDate(request.createdAt),
      data
    });
  }

  await client.query("DELETE FROM public.lc_friendships");
  for (const friendship of friendshipsByPair.values()) {
    await client.query("INSERT INTO public.lc_friendships (user_a_id,user_b_id,created_at) VALUES ($1,$2,$3)",
      [friendship.a, friendship.b, postgresDate(friendship.createdAt || new Date())]);
  }
  await client.query("DELETE FROM public.lc_follows");
  for (const key of follows) {
    const [followerId, followedId] = key.split(":").map(Number);
    await client.query("INSERT INTO public.lc_follows (follower_id,followed_id) VALUES ($1,$2)", [followerId, followedId]);
  }
  await client.query("DELETE FROM public.lc_user_blocks");
  for (const key of blocks) {
    const [blockerId, blockedId] = key.split(":").map(Number);
    await client.query("INSERT INTO public.lc_user_blocks (blocker_id,blocked_id) VALUES ($1,$2)", [blockerId, blockedId]);
  }
  await client.query("DELETE FROM public.lc_friend_requests");
  for (const request of requests) {
    await client.query(`INSERT INTO public.lc_friend_requests (id,from_user_id,to_user_id,status,created_at,data)
      VALUES ($1,$2,$3,$4,$5,$6::jsonb)`,
    [request.id, request.fromId, request.toId, request.status, request.createdAt, JSON.stringify(request.data)]);
  }
}

async function upsertRelationalChat(client, chatSnapshot) {
  for (const table of ["lc_message_reactions", "lc_message_receipts", "lc_messages", "lc_conversation_members", "lc_conversations"]) {
    await client.query(`DELETE FROM public.${table}`);
  }
  for (const conversation of chatSnapshot.conversations) {
    await client.query(`INSERT INTO public.lc_conversations (id,kind,owner_id,title,created_at,data)
      VALUES ($1,$2,$3,$4,$5,$6::jsonb)`,
    [conversation.id, conversation.kind, conversation.ownerId, conversation.title, postgresDate(conversation.createdAt), JSON.stringify(conversation.data)]);
  }
  for (const member of chatSnapshot.members) {
    await client.query("INSERT INTO public.lc_conversation_members (conversation_id,user_id) VALUES ($1,$2)", [member.conversationId, member.userId]);
  }
  for (const message of chatSnapshot.messages) {
    await client.query(`INSERT INTO public.lc_messages (id,conversation_id,sender_id,content,sent_at,edited_at,data)
      VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)`,
    [message.id, message.conversationId, message.senderId, message.content, message.sentAt, message.editedAt, JSON.stringify(message.data)]);
  }
  for (const receipt of chatSnapshot.receipts) {
    await client.query("INSERT INTO public.lc_message_receipts (message_id,user_id,read_at) VALUES ($1,$2,$3)", [receipt.messageId, receipt.userId, receipt.readAt]);
  }
  for (const reaction of chatSnapshot.reactions) {
    await client.query("INSERT INTO public.lc_message_reactions (message_id,user_id,reaction) VALUES ($1,$2,$3)", [reaction.messageId, reaction.userId, reaction.reaction]);
  }
}

async function upsertRelationalNotifications(client, notificationSnapshot) {
  await client.query("DELETE FROM public.lc_notifications");
  for (const item of notificationSnapshot.notifications) {
    await client.query(`INSERT INTO public.lc_notifications (id,user_id,type,is_read,created_at,data)
      VALUES ($1,$2,$3,$4,$5,$6::jsonb)`,
    [item.id, item.userId, item.type, item.read, item.createdAt, JSON.stringify(item.data)]);
  }
}

async function upsertRelationalCommunities(client, communitySnapshot) {
  for (const table of ["lc_forum_comments", "lc_forum_topics", "lc_community_comments", "lc_community_posts", "lc_community_members", "lc_communities"]) {
    await client.query(`DELETE FROM public.${table}`);
  }
  for (const item of communitySnapshot.communities) await client.query(`INSERT INTO public.lc_communities (id,owner_id,name,visibility,created_at,data)
    VALUES ($1,$2,$3,$4,$5,$6::jsonb)`, [item.id, item.ownerId, item.name, item.visibility, item.createdAt, JSON.stringify(item.data)]);
  for (const item of communitySnapshot.members) await client.query(`INSERT INTO public.lc_community_members (community_id,user_id,role,status,joined_at,data)
    VALUES ($1,$2,$3,$4,$5,$6::jsonb)`, [item.communityId, item.userId, item.role, item.status, item.joinedAt, JSON.stringify(item.data)]);
  for (const item of communitySnapshot.posts) await client.query(`INSERT INTO public.lc_community_posts (id,community_id,author_id,content,created_at,data)
    VALUES ($1,$2,$3,$4,$5,$6::jsonb)`, [item.id, item.communityId, item.authorId, item.content, item.createdAt, JSON.stringify(item.data)]);
  for (const item of communitySnapshot.comments) await client.query(`INSERT INTO public.lc_community_comments (id,post_id,author_id,content,created_at,data)
    VALUES ($1,$2,$3,$4,$5,$6::jsonb)`, [item.id, item.postId, item.authorId, item.content, item.createdAt, JSON.stringify(item.data)]);
  for (const item of communitySnapshot.topics) await client.query(`INSERT INTO public.lc_forum_topics (id,community_id,author_id,title,created_at,data)
    VALUES ($1,$2,$3,$4,$5,$6::jsonb)`, [item.id, item.communityId, item.authorId, item.title, item.createdAt, JSON.stringify(item.data)]);
  for (const item of communitySnapshot.forumComments) await client.query(`INSERT INTO public.lc_forum_comments (id,topic_id,author_id,content,created_at,data)
    VALUES ($1,$2,$3,$4,$5,$6::jsonb)`, [item.id, item.topicId, item.authorId, item.content, item.createdAt, JSON.stringify(item.data)]);
}

function saveData() {
  const snapshot = JSON.stringify(db, null, 2);
  const usersSnapshot = JSON.stringify(relationalUserSnapshot());
  const postsSnapshot = JSON.stringify(createRelationalPostsSnapshot());
  const postSavesSnapshot = JSON.stringify(collectPostSavesSnapshot(db));
  const relationshipsSnapshot = JSON.stringify(createRelationalRelationshipsSnapshot());
  const chatSnapshot = JSON.stringify(createRelationalChatSnapshot());
  const notificationsSnapshot = JSON.stringify(createRelationalNotificationsSnapshot());
  const communitiesSnapshot = JSON.stringify(createRelationalCommunitiesSnapshot());
  const economySnapshot = JSON.stringify(collectEconomySnapshot(db, STORE_ITEMS, BADGES));
  const adsSnapshot = JSON.stringify(collectAdsSnapshot(db));
  const reportsSnapshot = JSON.stringify(collectReportsSnapshot(db));
  const gameStatsSnapshot = JSON.stringify(collectGameStatsSnapshot(db));
  fs.writeFileSync(DATA_FILE, snapshot);

  if (!postgresAvailable) return;
  saveDataQueue = saveDataQueue
    .then(async () => {
      await ensurePostgresDataTable();
      const client = await pgPool.connect();
      try {
        await client.query("BEGIN");
        const userSnapshot = JSON.parse(usersSnapshot);
        if (relationalUsersAvailable && usersSnapshot !== relationalUsersSnapshot) {
          await upsertRelationalUsers(client, userSnapshot);
        }
        if (relationalPostsAvailable && postsSnapshot !== relationalPostsSnapshot) {
          await upsertRelationalPosts(client, JSON.parse(postsSnapshot), userSnapshot);
        }
        if (relationalPostSavesAvailable && postSavesSnapshot !== relationalPostSavesSnapshot) {
          await writePostSavesSnapshot(client, JSON.parse(postSavesSnapshot));
        }
        if (relationalGameStatsAvailable && gameStatsSnapshot !== relationalGameStatsSnapshot) {
          await writeGameStatsSnapshot(client, JSON.parse(gameStatsSnapshot));
        }
        if (relationalRelationshipsAvailable && relationshipsSnapshot !== relationalRelationshipsSnapshot) {
          await upsertRelationalRelationships(client, JSON.parse(relationshipsSnapshot), userSnapshot);
        }
        if (relationalChatAvailable && chatSnapshot !== relationalChatSnapshot) {
          await upsertRelationalChat(client, JSON.parse(chatSnapshot));
        }
        if (relationalNotificationsAvailable && notificationsSnapshot !== relationalNotificationsSnapshot) {
          await upsertRelationalNotifications(client, JSON.parse(notificationsSnapshot));
        }
        if (relationalCommunitiesAvailable && communitiesSnapshot !== relationalCommunitiesSnapshot) {
          await upsertRelationalCommunities(client, JSON.parse(communitiesSnapshot));
        }
        if (relationalEconomyAvailable && economySnapshot !== relationalEconomySnapshot) {
          await writeEconomySnapshot(client, JSON.parse(economySnapshot));
        }
        if (relationalAdsAvailable && adsSnapshot !== relationalAdsSnapshot) {
          await writeAdsSnapshot(client, JSON.parse(adsSnapshot));
        }
        if (relationalReportsAvailable && reportsSnapshot !== relationalReportsSnapshot) {
          await writeReportsSnapshot(client, JSON.parse(reportsSnapshot));
        }
        await client.query(`
          INSERT INTO public.lobbychat_state (id,data,updated_at)
          VALUES ($1,$2::jsonb,NOW())
          ON CONFLICT (id) DO UPDATE SET data=EXCLUDED.data,updated_at=NOW()
        `, ["main", snapshot]);
        if (relationalUsersAvailable) {
          await client.query(`UPDATE public.lc_schema_migrations SET applied_at=NOW()
            WHERE version='202611170002_users_backfill'`);
        }
        if (relationalPostsAvailable) {
          await client.query(`UPDATE public.lc_schema_migrations SET applied_at=NOW()
            WHERE version='202611170004_posts_backfill'`);
        }
        if (relationalRelationshipsAvailable) {
          await client.query(`UPDATE public.lc_schema_migrations SET applied_at=NOW()
            WHERE version='202611170005_relationships_backfill'`);
        }
        if (relationalChatAvailable) {
          await client.query(`UPDATE public.lc_schema_migrations SET applied_at=NOW()
            WHERE version='202611170006_chat_backfill'`);
        }
        if (relationalNotificationsAvailable) {
          await client.query(`UPDATE public.lc_schema_migrations SET applied_at=NOW()
            WHERE version='202611170007_notifications_backfill'`);
        }
        if (relationalCommunitiesAvailable) {
          await client.query(`UPDATE public.lc_schema_migrations SET applied_at=NOW()
            WHERE version='202611170008_communities_backfill'`);
        }
        if (relationalEconomyAvailable) {
          await client.query(`UPDATE public.lc_schema_migrations SET applied_at=NOW()
            WHERE version='202611170009_economy_backfill'`);
        }
        if (relationalAdsAvailable) {
          await client.query(`UPDATE public.lc_schema_migrations SET applied_at=NOW()
            WHERE version='202611170010_ads_backfill'`);
        }
        if (relationalReportsAvailable) {
          await client.query(`UPDATE public.lc_schema_migrations SET applied_at=NOW()
            WHERE version='202611170011_reports_backfill'`);
        }
        if (relationalPostSavesAvailable) {
          await client.query(`UPDATE public.lc_schema_migrations SET applied_at=NOW()
            WHERE version='202611170012_post_saves_backfill'`);
        }
        if (relationalGameStatsAvailable) {
          await client.query(`UPDATE public.lc_schema_migrations SET applied_at=NOW()
            WHERE version='202611170013_game_stats_backfill'`);
        }
        await client.query("COMMIT");
        if (relationalUsersAvailable) relationalUsersSnapshot = usersSnapshot;
        if (relationalPostsAvailable) relationalPostsSnapshot = postsSnapshot;
        if (relationalPostSavesAvailable) relationalPostSavesSnapshot = postSavesSnapshot;
        if (relationalGameStatsAvailable) relationalGameStatsSnapshot = gameStatsSnapshot;
        if (relationalRelationshipsAvailable) relationalRelationshipsSnapshot = relationshipsSnapshot;
        if (relationalChatAvailable) relationalChatSnapshot = chatSnapshot;
        if (relationalNotificationsAvailable) relationalNotificationsSnapshot = notificationsSnapshot;
        if (relationalCommunitiesAvailable) relationalCommunitiesSnapshot = communitiesSnapshot;
        if (relationalEconomyAvailable) relationalEconomySnapshot = economySnapshot;
        if (relationalAdsAvailable) relationalAdsSnapshot = adsSnapshot;
        if (relationalReportsAvailable) relationalReportsSnapshot = reportsSnapshot;
        if (client.processID) legacyStateUpdatedAt = Date.now();
      } catch (error) {
        try { await client.query("ROLLBACK"); } catch {}
        if (relationalUsersAvailable || relationalPostsAvailable || relationalRelationshipsAvailable || relationalChatAvailable
          || relationalNotificationsAvailable || relationalCommunitiesAvailable || relationalEconomyAvailable || relationalAdsAvailable
          || relationalReportsAvailable || relationalPostSavesAvailable || relationalGameStatsAvailable) {
          relationalUsersAvailable = false;
          relationalUsersSnapshot = null;
          relationalPostsAvailable = false;
          relationalPostsSnapshot = null;
          relationalRelationshipsAvailable = false;
          relationalRelationshipsSnapshot = null;
          relationalChatAvailable = false;
          relationalChatSnapshot = null;
          relationalNotificationsAvailable = false;
          relationalNotificationsSnapshot = null;
          relationalCommunitiesAvailable = false;
          relationalCommunitiesSnapshot = null;
          relationalEconomyAvailable = false;
          relationalEconomySnapshot = null;
          relationalAdsAvailable = false;
          relationalAdsSnapshot = null;
          relationalReportsAvailable = false;
          relationalReportsSnapshot = null;
          relationalPostSavesAvailable = false;
          relationalPostSavesSnapshot = null;
          relationalGameStatsAvailable = false;
          relationalGameStatsSnapshot = null;
          console.warn("Falha na persistência relacional; salvando o estado legado:", error.message);
          await client.query("BEGIN");
          await client.query(`
            INSERT INTO public.lobbychat_state (id,data,updated_at)
            VALUES ($1,$2::jsonb,NOW())
            ON CONFLICT (id) DO UPDATE SET data=EXCLUDED.data,updated_at=NOW()
          `, ["main", snapshot]);
          await client.query("COMMIT");
          legacyStateUpdatedAt = Date.now();
        } else {
          throw error;
        }
      } finally {
        client.release();
      }
    })
    .catch((error) => {
      postgresAvailable = false;
      console.warn("Nao foi possivel salvar no Supabase/Postgres:", error.message);
      console.warn("Salvamento no Supabase/Postgres desativado nesta execucao. Corrija a connection string e reinicie o servidor.");
    });
}

let db = createData();

function prepareData() {
  db.postSaves ||= [];
  db.nextRequestId ||= 1;
  db.friendRequests ||= [];
  db.follows ||= {};
  db.userBlocks ||= {};
  db.userReports ||= [];
  db.notifications ||= {};
  db.nextNotificationId ||= 1;
  db.ads ||= [];
  db.nextAdId ||= 1;
  db.nextCommentId ||= 1;
  db.communities ||= [];
  db.nextCommunityPostId ||= 1;
  db.nextForumTopicId ||= 1;
  db.betaSettings ||= { enabled: true, endAt: BETA_END_ISO };
  db.passwordResetTokens ||= [];
  if (typeof db.betaSettings.enabled !== "boolean") db.betaSettings.enabled = true;
  if (!db.betaSettings.endAt) db.betaSettings.endAt = BETA_END_ISO;
}

function slugify(value) {
  return String(value || "player")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "player";
}

function uniqueSlug(name, userId) {
  const base = slugify(name);
  let candidate = base;
  let index = 2;

  while (db.users.some((user) => user.id !== userId && user.slug === candidate)) {
    candidate = `${base}-${index}`;
    index += 1;
  }

  return candidate;
}

function ensureCommunities() {
  DEFAULT_COMMUNITIES.forEach((community) => {
    let existing = db.communities.find((item) => item.id === community.id);
    if (!existing) {
      existing = {
        ...community,
        ownerId: null,
        roles: {},
        joinMode: "open",
        rules: [],
        pendingJoins: [],
        pinnedPostIds: [],
        mutedMembers: {},
        forumTopics: [],
        createdAt: new Date().toISOString(),
        memberJoinedAt: {},
        members: [],
        posts: [
          {
            id: db.nextCommunityPostId++,
            author: "LobbyChat",
            text: `Bem-vindo a comunidade ${community.name}. Use este feed para organizar partidas, avisos e novidades.`,
            createdAt: new Date().toISOString(),
            likedBy: [],
            likes: 0,
            comments: [],
            reports: []
          }
        ]
      };
      db.communities.push(existing);
      return;
    }

    existing.tags ||= community.tags;
    existing.ownerId ||= null;
    existing.createdAt ||= new Date().toISOString();
    existing.memberJoinedAt ||= {};
    existing.members ||= [];
    existing.roles ||= {};
    existing.joinMode ||= "open";
    existing.rules ||= [];
    existing.pendingJoins ||= [];
    existing.pinnedPostIds ||= [];
    existing.mutedMembers ||= {};
    existing.forumTopics ||= [];
    if (existing.ownerId) {
      existing.roles[existing.ownerId] ||= "owner";
    }
    existing.posts ||= [];
    existing.posts.forEach((post) => {
      normalizePost(post);
    });
    existing.forumTopics = existing.forumTopics.map((topic) => normalizeForumTopic(topic, existing));
  });
}

function normalizeLoadedData() {
  prepareData();
  db.bugReports ||= [];
  db.nextBugReportId = Math.max(
    db.nextBugReportId || 1,
    ...db.bugReports.map((report) => Number(report.id) + 1).filter(Number.isFinite),
    1
  );
  db.users.forEach((user) => {
    user.suspendedAt ||= null;
    user.suspendedUntil ||= null;
    user.suspensionReason ||= "";
    user.moderationHistory ||= [];
    ensureUserBadges(user);
    ensureUserEconomy(user);
    user.authProviders ||= {};
    user.sessionVersion = Number(user.sessionVersion || 0);
    if (!user.slug) {
      user.slug = uniqueSlug(user.name, user.id);
    }
    db.follows[user.id] ||= [];
    db.notifications[user.id] ||= [];
    db.posts[user.id] ||= [];
    db.posts[user.id].forEach(normalizePost);
    ensureUserCollections(user.id, user.name, user.games?.[0]);
    (db.posts[user.id] || []).forEach((post) => {
      if (post.text === WELCOME_POST_TEXT) {
        post.isFriendsOnly = true;
        post.systemType = "welcome";
      }
    });
  });
  db.ads.forEach(normalizeAd);
  db.nextAdId = Math.max(db.nextAdId || 1, ...db.ads.map((ad) => Number(ad.id) + 1).filter(Number.isFinite), 1);
  ensureCommunities();
  saveData();
}

function followerCount(userId) {
  return (db.follows[userId] || []).length;
}

function isFollowing(viewerId, targetUserId) {
  return Boolean(viewerId && (db.follows[targetUserId] || []).includes(viewerId));
}

function normalizeComment(comment, fallbackAuthor = "Jogador", fallbackCreatedAt = new Date().toISOString()) {
  if (typeof comment === "string") {
    return {
      id: db.nextCommentId++,
      author: fallbackAuthor,
      authorSlug: null,
      authorAvatar: null,
      text: comment,
      createdAt: fallbackCreatedAt,
      likedBy: [],
      likes: 0,
      reports: []
    };
  }

  comment.id ||= db.nextCommentId++;
  comment.author ||= fallbackAuthor;
  comment.authorSlug ||= null;
  comment.authorAvatar ||= null;
  comment.createdAt ||= fallbackCreatedAt;
  comment.likedBy ||= [];
  comment.likes = comment.likedBy.length || comment.likes || 0;
  comment.reports ||= [];
  return comment;
}

function normalizeForumTopic(topic, community) {
  topic.id ||= db.nextForumTopicId++;
  topic.title = String(topic.title || "Topico sem titulo").trim().slice(0, 90) || "Topico sem titulo";
  topic.body = String(topic.body || "").trim().slice(0, 4000);
  topic.tag = forumTopicTag(topic.tag);
  if (typeof topic.media === "string") topic.media = safeForumMedia(topic.media);
  if (topic.media && !topic.media.type) {
    topic.media.type = String(topic.media.mimeType || "").startsWith("video/") ? "video" : "image";
  }
  topic.authorId ||= community?.ownerId || null;
  const author = db.users.find((user) => user.id === topic.authorId);
  topic.author ||= author?.name || "Jogador";
  topic.authorSlug ||= author?.slug || null;
  topic.authorAvatar ||= author?.avatar || null;
  topic.createdAt ||= new Date().toISOString();
  topic.updatedAt ||= topic.createdAt;
  topic.comments ||= [];
  topic.comments = topic.comments.map((comment) => normalizeComment(comment, topic.author || "Jogador", topic.createdAt));
  return topic;
}

function normalizePost(post) {
  post.likedBy ||= [];
  post.likes = post.likedBy.length || post.likes || 0;
  post.repostedBy ||= [];
  post.reposts = post.repostedBy.length || post.reposts || 0;
  post.reports ||= [];
  post.comments ||= [];
  post.comments = post.comments.map((comment) => normalizeComment(comment, post.author || "Jogador", post.createdAt));
  return post;
}

function normalizeAd(ad) {
  ad.id ||= db.nextAdId++;
  ad.brandName ||= "Patrocinador";
  ad.title ||= "";
  ad.text ||= "";
  ad.link ||= "";
  ad.pixKey ||= "";
  ad.pixReference ||= `LC-AD-${ad.id}`;
  ad.amountCents = Number.isFinite(Number(ad.amountCents)) ? Number(ad.amountCents) : 0;
  ad.status = ["draft", "pending", "active", "paused", "ended"].includes(ad.status) ? ad.status : "pending";
  ad.paymentStatus = ["pending", "paid", "refunded"].includes(ad.paymentStatus) ? ad.paymentStatus : "pending";
  ad.targetGames ||= [];
  ad.targetCommunities ||= [];
  ad.image ||= null;
  ad.createdAt ||= new Date().toISOString();
  ad.updatedAt ||= ad.createdAt;
  ad.startsAt ||= ad.createdAt;
  ad.endsAt ||= new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  return ad;
}

function createNotification(userId, notification) {
  if (!userId) return null;
  db.notifications[userId] ||= [];
  const actor = notification.actorId
    ? db.users.find((user) => user.id === notification.actorId)
    : null;
  const item = {
    id: db.nextNotificationId++,
    type: notification.type || "general",
    text: notification.text,
    actorId: notification.actorId || null,
    actorName: notification.actorName || actor?.name || null,
    actorAvatar: notification.actorAvatar || actor?.avatar || null,
    entityName: notification.entityName || null,
    entityAvatar: notification.entityAvatar || notification.entityIcon || null,
    entityMedia: notification.entityMedia || null,
    storeItemIds: Array.isArray(notification.storeItemIds) ? notification.storeItemIds.map(String) : [],
    targetRoute: notification.targetRoute || null,
    targetPostId: notification.targetPostId || null,
    targetOwnerId: notification.targetOwnerId || null,
    targetCommunityId: notification.targetCommunityId || null,
    targetUserId: notification.targetUserId || null,
    targetFriendId: notification.targetFriendId || null,
    link: notification.link || null,
    read: false,
    createdAt: new Date().toISOString()
  };
  db.notifications[userId].unshift(item);
  db.notifications[userId] = db.notifications[userId].slice(0, 60);
  io.to(`user:${userId}`).emit("notification:new", item);
  return item;
}

function extractMentionSlugs(text = "") {
  const matches = String(text || "").match(/@([a-z0-9_-]{2,40})/gi) || [];
  return [...new Set(matches.map((item) => item.slice(1).toLowerCase()))];
}

function notifyMentions(actorUser, text, context = {}) {
  const slugs = extractMentionSlugs(text);
  if (!slugs.length || !actorUser) return;
  const textByContext = {
    post: `${actorUser.name} mencionou voce em um post.`,
    comment: `${actorUser.name} mencionou voce em um comentario.`,
    community_post: `${actorUser.name} mencionou voce em um post de comunidade.`,
    community_comment: `${actorUser.name} mencionou voce em um comentario da comunidade.`,
    message: `${actorUser.name} mencionou voce em uma mensagem privada.`
  };
  slugs.forEach((slug) => {
    const target = db.users.find((user) => String(user.slug || "").toLowerCase() === slug);
    if (!target || target.id === actorUser.id) return;
    createNotification(target.id, {
      type: "mention",
      actorId: actorUser.id,
      actorName: actorUser.name,
      text: textByContext[context.type] || `${actorUser.name} mencionou voce.`,
      entityMedia: context.entityMedia || null,
      targetRoute: context.targetRoute || null,
      targetPostId: context.targetPostId || null,
      targetOwnerId: context.targetOwnerId || null,
      targetCommunityId: context.targetCommunityId || null,
      targetFriendId: context.targetFriendId || null,
      link: context.link || "#feed"
    });
  });
}

function publicUser(user) {
  syncUserSuspension(user);
  ensureUserBadges(user);
  ensureUserEconomy(user);
  const equippedBanner = user.equippedBannerId
    ? STORE_ITEMS.find((item) => item.id === user.equippedBannerId && item.category === "banners")
    : null;
  return {
    id: user.id,
    slug: user.slug,
    name: user.name,
    email: user.email,
    birthDate: user.birthDate || "",
    bio: user.bio,
    avatar: user.avatar,
    banner: equippedBanner?.image || user.banner || "",
    games: user.games,
    gamingPlatforms: user.gamingPlatforms || [],
    onboardingCompleted: user.onboardingCompleted !== false,
    links: user.links || {},
    githubUrl: user.githubUrl || "",
    discordUrl: user.discordUrl || "",
    authProviders: {
      google: Boolean(user.authProviders?.google),
      discord: Boolean(user.authProviders?.discord)
    },
    hasPassword: Boolean(user.passwordHash),
    createdAt: user.createdAt || null,
    badges: user.badges || [],
    lobbyPoints: Number(user.lobbyPoints || 0),
    ownedStoreItems: user.ownedStoreItems || [],
    storePurchases: user.storePurchases || [],
    equippedFrameId: "",
    equippedBannerId: user.equippedBannerId || "",
    followerCount: followerCount(user.id),
    isAdmin: isAdminMaster(user),
    suspendedAt: user.suspendedAt || null,
    suspendedUntil: user.suspendedUntil || null,
    suspensionReason: user.suspensionReason || ""
  };
}

function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function normalizeBirthDate(value) {
  const birthDate = String(value || "").trim();
  const match = birthDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return "";
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  const currentYear = new Date().getFullYear();
  if (
    date.getUTCFullYear() !== year
    || date.getUTCMonth() !== month - 1
    || date.getUTCDate() !== day
    || year < currentYear - 120
    || year > currentYear
  ) {
    return "";
  }
  return birthDate;
}

function findUserByEmail(email) {
  const normalized = normalizeEmail(email);
  if (!normalized) return null;
  return db.users.find((user) => normalizeEmail(user.email) === normalized) || null;
}

function isAdminMaster(user) {
  return Boolean(user && (user.id === ADMIN_MASTER_USER_ID || user.slug === ADMIN_MASTER_SLUG));
}

function syncUserSuspension(user) {
  if (!user?.suspendedAt) return false;
  if (!user.suspendedUntil) return false;
  const untilTime = new Date(user.suspendedUntil).getTime();
  if (!Number.isFinite(untilTime)) return false;
  if (Date.now() < untilTime) return false;
  user.suspendedAt = null;
  user.suspendedUntil = null;
  user.suspensionReason = "";
  return true;
}

function isUserSuspended(user) {
  if (!user?.suspendedAt) return false;
  syncUserSuspension(user);
  return Boolean(user.suspendedAt);
}

function pushModerationHistory(targetUser, entry) {
  targetUser.moderationHistory ||= [];
  targetUser.moderationHistory.unshift({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    createdAt: new Date().toISOString(),
    ...entry
  });
  targetUser.moderationHistory = targetUser.moderationHistory.slice(0, 60);
}

function requireAdmin(req, res, next) {
  if (!isAdminMaster(req.user)) {
    return res.status(403).json({ message: "Acesso restrito ao admin master." });
  }
  next();
}

function requireStagingPublisher(req, res, next) {
  if (process.env.ENABLE_STAGING_PUBLISH !== "true") return res.status(404).json({ message: "Recurso indisponivel." });
  const allowedOrigins = new Set([
    process.env.STAGING_PUBLIC_ORIGIN || "https://staging.lobbychat.com.br",
    "http://127.0.0.1:3335",
    "http://localhost:3335"
  ]);
  const origin = String(req.get("origin") || "");
  if ((origin && !allowedOrigins.has(origin)) || (req.method !== "GET" && !allowedOrigins.has(origin))) {
    return res.status(403).json({ message: "Origem nao autorizada." });
  }
  next();
}

function issueToken(user) {
  return jwt.sign({ userId: user.id, sessionVersion: Number(user.sessionVersion || 0) }, JWT_SECRET, { expiresIn: "7d" });
}

function issueGoogleSignupToken(profile) {
  return jwt.sign({
    purpose: "google-signup",
    googleSub: profile.sub,
    email: profile.email,
    name: profile.name,
    picture: profile.picture
  }, JWT_SECRET, { expiresIn: "15m" });
}

function verifyGoogleSignupToken(token) {
  const payload = jwt.verify(token, JWT_SECRET);
  if (payload.purpose !== "google-signup" || !payload.googleSub || !payload.email) {
    throw new Error("Cadastro Google invalido.");
  }
  return payload;
}

function issueSteamState(userId) {
  return jwt.sign({ userId, purpose: "steam-link" }, JWT_SECRET, { expiresIn: "10m" });
}

function verifySteamState(token) {
  const payload = jwt.verify(token, JWT_SECRET);
  if (payload.purpose !== "steam-link") {
    throw new Error("Estado invalido.");
  }
  return payload;
}

function issueDiscordState(userId = null) {
  return jwt.sign({
    purpose: userId ? "discord-link" : "discord-login",
    userId: userId || null
  }, JWT_SECRET, { expiresIn: "10m" });
}

function verifyDiscordState(token) {
  const payload = jwt.verify(token, JWT_SECRET);
  if (!["discord-login", "discord-link"].includes(payload.purpose)) {
    throw new Error("Estado Discord invalido.");
  }
  return payload;
}

function appBaseUrl(req) {
  const forwardedProto = req.headers["x-forwarded-proto"];
  const host = String(req.get("host") || "");
  const isLocalHost = host.toLowerCase().startsWith("localhost")
    || host.toLowerCase().startsWith("127.0.0.1")
    || host.toLowerCase().startsWith("[::1]");
  let proto = forwardedProto ? String(forwardedProto).split(",")[0] : req.protocol;
  if (!isLocalHost && proto === "http") proto = "https";
  return `${proto}://${host}`;
}

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function resetTokenHash(token) {
  return crypto.createHash("sha256").update(String(token || "")).digest("hex");
}

function passwordResetMailer() {
  if (!SMTP_HOST || !SMTP_USER || !SMTP_PASS) return null;
  return nodemailer.createTransport({
    host: SMTP_HOST,
    port: SMTP_PORT,
    secure: SMTP_SECURE,
    auth: {
      user: SMTP_USER,
      pass: SMTP_PASS
    }
  });
}

function createPasswordResetCode() {
  return String(crypto.randomInt(100000, 1000000));
}

async function sendPasswordResetEmail(user, code) {
  const transporter = passwordResetMailer();
  const subject = "Codigo para redefinir senha da LobbyChat";
  const text = [
    `Ola, ${user.name || "player"}.`,
    "",
    "Recebemos uma solicitacao para trocar a senha da sua conta LobbyChat.",
    `Seu codigo de verificacao e: ${code}`,
    "",
    "Este codigo expira em 15 minutos. Se voce nao pediu isso, ignore este email."
  ].join("\n");
  const html = `
    <div style="font-family:Arial,sans-serif;background:#080d1d;color:#eef4ff;padding:28px">
      <div style="max-width:560px;margin:auto;background:#111936;border:1px solid #273866;border-radius:14px;padding:24px">
        <h1 style="margin:0 0 12px;color:#2ef6ff">Codigo de seguranca</h1>
        <p>Ola, <strong>${escapeHtml(user.name || "player")}</strong>.</p>
        <p>Recebemos uma solicitacao para trocar a senha da sua conta LobbyChat.</p>
        <p style="display:inline-block;margin:8px 0 14px;background:#07101d;border:1px solid #2ef6ff;border-radius:10px;color:#eef4ff;font-size:30px;font-weight:900;letter-spacing:6px;padding:12px 18px">${escapeHtml(code)}</p>
        <p style="color:#aebbe0;font-size:14px">Este codigo expira em 15 minutos. Se voce nao pediu isso, ignore este email.</p>
      </div>
    </div>
  `;

  if (!transporter) {
    console.warn(`[password-reset] SMTP nao configurado. Codigo para ${user.email}: ${code}`);
    return { sent: false, devCode: code };
  }

  await transporter.sendMail({
    from: SMTP_FROM,
    to: user.email,
    subject,
    text,
    html
  });
  return { sent: true };
}

function discordRedirectUri(req) {
  const host = String(req.get("host") || "").toLowerCase();
  const isLocalHost = host.startsWith("localhost") || host.startsWith("127.0.0.1") || host.startsWith("[::1]");
  if (DISCORD_REDIRECT_URI) {
    try {
      const configured = new URL(DISCORD_REDIRECT_URI);
      const configuredHost = configured.host.toLowerCase();
      const configuredIsLocal = configuredHost.startsWith("localhost")
        || configuredHost.startsWith("127.0.0.1")
        || configuredHost.startsWith("[::1]");
      if (isLocalHost && configuredIsLocal) return DISCORD_REDIRECT_URI;
    } catch {
      if (isLocalHost) return DISCORD_REDIRECT_URI;
    }
  }
  if (!isLocalHost) return `${PUBLIC_APP_URL}/api/auth/discord/callback`;
  return `${appBaseUrl(req)}/api/auth/discord/callback`;
}

function discordAvatarUrl(profile) {
  if (!profile?.avatar) return "";
  const extension = String(profile.avatar).startsWith("a_") ? "gif" : "png";
  return `https://cdn.discordapp.com/avatars/${profile.id}/${profile.avatar}.${extension}?size=256`;
}

function discordSessionHtml(payload) {
  const safePayload = JSON.stringify(payload).replace(/</g, "\\u003c");
  const safeHash = JSON.stringify(String(payload.redirectHash || "feed").replace(/^#/, ""));
  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Entrando com Discord...</title>
</head>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#070912;color:#f4f7ff;font-family:Arial,sans-serif">
  <p>Entrando com Discord...</p>
  <script>
    const payload = ${safePayload};
    sessionStorage.setItem("gamerComCurrentSession", JSON.stringify(payload));
    location.replace("/#" + ${safeHash});
  </script>
</body>
</html>`;
}

function discordErrorHtml(message = "Não foi possível entrar com Discord.") {
  const safeMessage = JSON.stringify(String(message || "Não foi possível entrar com Discord.")).replace(/</g, "\\u003c");
  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Discord indisponível</title>
</head>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#070912;color:#f4f7ff;font-family:Arial,sans-serif">
  <main style="max-width:420px;text-align:center">
    <h1>Login com Discord</h1>
    <p id="message"></p>
    <a href="/#home" style="color:#2ef6ff">Voltar para o login</a>
  </main>
  <script>document.getElementById("message").textContent = ${safeMessage};</script>
</body>
</html>`;
}

async function fetchDiscordProfile(code, req) {
  if (!DISCORD_CLIENT_ID || !DISCORD_CLIENT_SECRET) {
    throw new Error("Login com Discord não configurado no servidor.");
  }

  const tokenBody = new URLSearchParams({
    client_id: DISCORD_CLIENT_ID,
    client_secret: DISCORD_CLIENT_SECRET,
    grant_type: "authorization_code",
    code: String(code || ""),
    redirect_uri: discordRedirectUri(req)
  });

  const tokenResponse = await fetch("https://discord.com/api/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: tokenBody.toString()
  });
  const tokenData = await tokenResponse.json().catch(() => ({}));
  if (!tokenResponse.ok || !tokenData.access_token) {
    throw new Error(tokenData.error_description || "Discord não autorizou o login.");
  }

  const profileResponse = await fetch("https://discord.com/api/users/@me", {
    headers: { Authorization: `Bearer ${tokenData.access_token}` }
  });
  const profile = await profileResponse.json().catch(() => ({}));
  if (!profileResponse.ok || !profile.id) {
    throw new Error("Não foi possível buscar seu perfil Discord.");
  }
  if (!profile.email) {
    throw new Error("Sua conta Discord precisa ter email disponível.");
  }

  return {
    sub: String(profile.id),
    email: String(profile.email).trim().toLowerCase(),
    name: String(profile.global_name || profile.username || "Jogador").trim(),
    picture: discordAvatarUrl(profile)
  };
}

function decodeBase64UrlJson(value) {
  const normalized = String(value || "").replace(/-/g, "+").replace(/_/g, "/");
  return JSON.parse(Buffer.from(normalized, "base64").toString("utf8"));
}

async function getGoogleCerts() {
  if (googleCertCache.certs && Date.now() < googleCertCache.expiresAt) {
    return googleCertCache.certs;
  }

  const response = await fetch(GOOGLE_CERTS_URL);
  if (!response.ok) {
    throw new Error("Nao foi possivel validar o login Google agora.");
  }

  const cacheControl = response.headers.get("cache-control") || "";
  const maxAge = Number(cacheControl.match(/max-age=(\d+)/)?.[1] || 3600);
  googleCertCache.certs = await response.json();
  googleCertCache.expiresAt = Date.now() + (maxAge * 1000);
  return googleCertCache.certs;
}

async function verifyGoogleCredential(credential) {
  if (!GOOGLE_CLIENT_ID) {
    throw new Error("Login com Google nao configurado no servidor.");
  }

  const [headerPart] = String(credential || "").split(".");
  const header = decodeBase64UrlJson(headerPart);
  const certs = await getGoogleCerts();
  const cert = certs[header.kid];
  if (!cert) {
    throw new Error("Assinatura Google desconhecida.");
  }

  const payload = jwt.verify(String(credential), cert, {
    algorithms: ["RS256"],
    audience: GOOGLE_CLIENT_ID,
    issuer: ["accounts.google.com", "https://accounts.google.com"]
  });

  if (!payload.email || payload.email_verified !== true) {
    throw new Error("Confirme o email da sua conta Google antes de continuar.");
  }

  return {
    sub: String(payload.sub),
    email: String(payload.email).trim().toLowerCase(),
    name: String(payload.name || payload.given_name || "Jogador").trim(),
    picture: String(payload.picture || "").trim()
  };
}

async function verifySteamAssertion(query) {
  const params = new URLSearchParams();
  Object.entries(query).forEach(([key, value]) => {
    if (key.startsWith("openid.") && typeof value === "string") {
      params.set(key, value);
    }
  });
  params.set("openid.mode", "check_authentication");

  const response = await fetch("https://steamcommunity.com/openid/login", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params.toString()
  });
  const text = await response.text();
  return text.includes("is_valid:true");
}

function requireAuth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";

  try {
    const payload = jwt.verify(token, JWT_SECRET);
    const user = db.users.find((item) => item.id === payload.userId);
    if (!user) {
      return res.status(401).json({ message: "Usuario nao encontrado." });
    }
    if (payload.sessionVersion !== undefined && Number(payload.sessionVersion) !== Number(user.sessionVersion || 0)) {
      return res.status(401).json({ message: "Sessao expirada. Faca login novamente." });
    }
    if (syncUserSuspension(user)) {
      saveData();
    }
    if (isUserSuspended(user)) {
      return res.status(403).json({ message: "Sua conta esta suspensa no momento." });
    }
    req.user = user;
    next();
  } catch {
    res.status(401).json({ message: "Faca login para continuar." });
  }
}

function optionalAuth(req, _res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) {
    next();
    return;
  }

  try {
    const payload = jwt.verify(token, JWT_SECRET);
    req.viewer = db.users.find((item) => item.id === payload.userId) || null;
  } catch {
    req.viewer = null;
  }
  next();
}

function requireActiveUser(req, res, next) {
  if (isUserSuspended(req.user)) {
    return res.status(403).json({ message: "Conta suspensa. Fale com o suporte." });
  }
  next();
}

function ensureUserCollections(userId, userName, mainGame = "Valorant") {
  db.notifications[userId] ||= [];

  db.platforms[userId] ||= [
    { id: "steam", name: "Steam", tag: "ST", connected: false },
    { id: "xbox", name: "Xbox", tag: "XB", connected: false },
    { id: "playstation", name: "PlayStation", tag: "PS", connected: false },
    { id: "epic", name: "Epic Games", tag: "EG", connected: false }
  ];

  db.stats[userId] ||= [
    { game: mainGame, hours: 0, achievements: 0, rank: "Novo jogador" }
  ];

  db.friends[userId] ||= [{ ...BOT_FRIEND }];

  const botFriend = db.friends[userId].find((friend) => friend.id === BOT_FRIEND.id);
  if (botFriend) {
    Object.assign(botFriend, BOT_FRIEND);
  }

  db.posts[userId] ||= [
    {
      id: db.nextPostId++,
      author: userName,
      text: WELCOME_POST_TEXT,
      isFriendsOnly: true,
      systemType: "welcome",
      likes: 0,
      createdAt: new Date().toISOString(),
      comments: []
    }
  ];

  db.conversations[userId] ||= {
    luna: [{ from: "V3R0N1C4", text: "Bem-vindo a LobbyChat. Eu sou a assistente do site." }]
  };

  if (db.conversations[userId].luna) {
    db.conversations[userId].luna.forEach((message) => {
      if (message.from === "LunaByte") {
        message.from = "V3R0N1C4";
      }
    });
  }

  normalizeUserChats(userId);
}

function friendIdForUser(userId) {
  return `user-${userId}`;
}

function findUserFromFriendKey(friendKey) {
  const match = String(friendKey || "").match(/^user-(\d+)$/);
  if (!match) return null;
  return db.users.find((user) => user.id === Number(match[1])) || null;
}

function findPrivateGroupByConversationId(userId, conversationId) {
  return getPrivateGroupByConversationId(db, userId, conversationId);
}

function mergeConversation(userId, fromFriendId, toFriendId) {
  if (!fromFriendId || !toFriendId || fromFriendId === toFriendId) return;
  db.conversations[userId] ||= {};
  const fromMessages = db.conversations[userId][fromFriendId] || [];
  if (!fromMessages.length) {
    delete db.conversations[userId][fromFriendId];
    return;
  }
  db.conversations[userId][toFriendId] = [
    ...(db.conversations[userId][toFriendId] || []),
    ...fromMessages
  ];
  delete db.conversations[userId][fromFriendId];
}

function normalizeUserChats(userId) {
  db.friends[userId] ||= [];
  db.conversations[userId] ||= {};
  db.privateGroups ||= {};

    const friendsById = new Map();
  for (const friend of db.friends[userId]) {
    if (friend.id === VERONICA_ID) {
      friendsById.set(VERONICA_ID, { ...friend, ...BOT_FRIEND });
      continue;
    }

    if (!friend.userId) {
      delete db.conversations[userId][friend.id];
      continue;
    }

    const realUser = db.users.find((user) => user.id === friend.userId);
    if (!realUser) {
      delete db.conversations[userId][friend.id];
      continue;
    }

    const canonicalId = friendIdForUser(realUser.id);
    mergeConversation(userId, friend.id, canonicalId);
    if (!friendsById.has(canonicalId)) {
      friendsById.set(canonicalId, {
        ...friend,
        ...userSummary(realUser),
        id: canonicalId,
        userId: realUser.id,
        game: realUser.games?.[0] || friend.game || "Jogando agora",
        createdAt: friend.createdAt || null
      });
    }
  }

  Object.keys(db.conversations[userId]).forEach((friendId) => {
    if (friendId === VERONICA_ID || friendId === LOBBYCHAT_OFFICIAL_CONVERSATION_ID) return;
    if (friendId.startsWith("group-")) {
      if (findPrivateGroupByConversationId(userId, friendId)) return;
      delete db.conversations[userId][friendId];
      return;
    }
    const realUser = findUserFromFriendKey(friendId);
    if (!realUser) {
      delete db.conversations[userId][friendId];
      return;
    }
    if (!friendsById.has(friendId)) {
      friendsById.set(friendId, {
        id: friendId,
        userId: realUser.id,
        ...userSummary(realUser),
        game: realUser.games?.[0] || "Jogando agora",
        online: false,
        createdAt: null
      });
    }
  });

  db.friends[userId] = [
    friendsById.get(VERONICA_ID) || { ...BOT_FRIEND },
    ...[...friendsById.values()]
      .filter((friend) => friend.id !== VERONICA_ID)
      .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"))
  ];
}

function userSummary(user) {
  return {
    id: user.id,
    slug: user.slug,
    name: user.name,
    avatar: user.avatar,
    mainGame: user.games?.[0] || "Sem jogo principal",
    online: isUserOnline(user.id)
  };
}

function getRelationshipStatus(currentUserId, targetUserId) {
  const friends = db.friends[currentUserId] || [];
  if (friends.some((friend) => friend.id === friendIdForUser(targetUserId))) {
    return "friend";
  }

  const pending = db.friendRequests.find((request) =>
    request.status === "pending" &&
    ((request.fromUserId === currentUserId && request.toUserId === targetUserId) ||
      (request.fromUserId === targetUserId && request.toUserId === currentUserId))
  );

  if (!pending) return "none";
  return pending.fromUserId === currentUserId ? "pending_sent" : "pending_received";
}

function mutualFriendCount(userId, targetUserId) {
  const ownFriendIds = new Set((db.friends[userId] || []).map((friend) => friend.userId).filter(Boolean));
  return (db.friends[targetUserId] || [])
    .map((friend) => friend.userId)
    .filter((id) => id && ownFriendIds.has(id)).length;
}

function addRealFriend(userId, friendUser) {
  ensureUserCollections(userId, friendUser.name, friendUser.games?.[0]);
  const friendKey = friendIdForUser(friendUser.id);
  const friends = db.friends[userId];

  if (!friends.some((friend) => friend.id === friendKey)) {
    friends.push({
      id: friendKey,
      userId: friendUser.id,
      name: friendUser.name,
      game: friendUser.games?.[0] || "Jogando agora",
      online: false,
      createdAt: new Date().toISOString()
    });
  }

  db.conversations[userId] ||= {};
  db.conversations[userId][friendKey] ||= [
    { id: `system-${crypto.randomUUID()}`, from: friendUser.name, fromUserId: friendUser.id,
      text: "Agora somos amigos na LobbyChat.", sentAt: new Date().toISOString(), readAt: null }
  ];
}

function areUsersFriends(userId, otherUserId) {
  const viewer = Number(userId);
  const other = Number(otherUserId);
  if (!Number.isFinite(viewer) || !Number.isFinite(other) || viewer === other) return false;
  const isBlocked = (db.userBlocks?.[viewer] || []).some((id) => Number(id) === other)
    || (db.userBlocks?.[other] || []).some((id) => Number(id) === viewer);
  if (isBlocked) return false;
  const hasFriend = (ownerId, friendId) => (db.friends[ownerId] || []).some((friend) => Number(friend.userId) === friendId);
  return hasFriend(viewer, other) || hasFriend(other, viewer);
}

function postIsFriendsOnly(post) {
  return Boolean(post?.isFriendsOnly || post?.systemType === "welcome" || post?.text === WELCOME_POST_TEXT);
}

function canViewerSeePost(viewerId, ownerId, post) {
  if (Number(viewerId) === Number(ownerId)) return true;
  if (postIsFriendsOnly(post)) return areUsersFriends(viewerId, ownerId);
  return !post?.isPrivate;
}

function findFriendById(userId, friendId) {
  return (db.friends[userId] || []).find((item) => item.id === friendId);
}

function appendMessage(userId, friendId, message) {
  db.conversations[userId] ||= {};
  db.conversations[userId][friendId] ||= [];
  db.conversations[userId][friendId].push(message);
}

function sendDirectMessage(fromUser, friendId, payload) {
  const friend = findFriendById(fromUser.id, friendId);
  const peer=db.users.find(u=>u.id===friend?.userId);
  if(fromUser.chatPreferences?.[friendId]?.blocked||peer?.chatPreferences?.[friendIdForUser(fromUser.id)]?.blocked)return null;
  const text = String(payload?.text || "").trim();
  const image = payload?.image || null;
  const emoji = payload?.emoji || null;
  if (!friend || (!text && !image && !emoji)) {
    return null;
  }

  const replies = db.conversations[fromUser.id]?.[friendId] || [];
  const replyTo = createReplySnapshot(replies, payload.replyToMessageId, fromUser.name);
  if (replyTo === undefined) return null;

  const sentAt = new Date().toISOString();
  const messageId = `m-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const ownMessage = { id: messageId, from: "me", text, image, emoji, replyTo, forwardedFrom: payload.forwardedFrom || null, sentAt, readAt: null };
  appendMessage(fromUser.id, friend.id, ownMessage);

  let recipientPayload = null;
  if (friend.userId) {
    const senderFriendKey = friendIdForUser(fromUser.id);
    const recipientMessage = {
      id: messageId,
      from: fromUser.name,
      text,
      image,
      emoji,
      replyTo,
      forwardedFrom: payload.forwardedFrom || null,
      sentAt,
      readAt: null
    };
    appendMessage(friend.userId, senderFriendKey, recipientMessage);
    if(!peer?.chatPreferences?.[senderFriendKey]?.muted)createNotification(friend.userId, {
      type: "message",
      actorId: fromUser.id,
      actorName: fromUser.name,
      text: `${fromUser.name} enviou uma mensagem privada.`,
      targetRoute: "messages",
      targetFriendId: senderFriendKey,
      link: "#messages"
    });
    notifyMentions(fromUser, text, { type: "message", targetRoute: "messages", targetFriendId: senderFriendKey, link: "#messages" });
    recipientPayload = {
      friendId: senderFriendKey,
      message: recipientMessage,
      incoming: true,
      fromUser: userSummary(fromUser)
    };
  }

  saveData();

  return {
    ownPayload: { friendId: friend.id, message: ownMessage, incoming: false },
    recipientUserId: friend.userId,
    recipientPayload
  };
}

function markConversationAsRead(readerUserId, friendId) {
  const messages = db.conversations[readerUserId]?.[friendId] || [];
  if (!messages.length) return null;

  const now = new Date().toISOString();
  let changed = false;
  for (const message of messages) {
    if (message.from !== "me" && !message.readAt) {
      message.readAt = now;
      changed = true;
    }
  }
  if (!changed) return null;

  const friend = findFriendById(readerUserId, friendId);
  if (!friend?.userId) {
    saveData();
    return null;
  }
  const mirrorFriendId = friendIdForUser(readerUserId);
  const mirrorMessages = db.conversations[friend.userId]?.[mirrorFriendId] || [];
  const readMessageIds = new Set(messages.filter((msg) => msg.readAt).map((msg) => msg.id));
  mirrorMessages.forEach((message) => {
    if (message.from === "me" && readMessageIds.has(message.id) && !message.readAt) {
      message.readAt = now;
      changed = true;
    }
  });
  saveData();
  return {
    friendUserId: friend.userId,
    mirrorFriendId,
    readAt: now
  };
}

function isUserOnline(userId) {
  return (onlineUsers.get(userId) || 0) > 0;
}

function friendsWithPresence(userId) {
  normalizeUserChats(userId);
  return (db.friends[userId] || []).map((friend) => {
    const realUser = friend.userId ? db.users.find((user) => user.id === friend.userId) : null;
    return {
      ...friend,
      ...(realUser ? {
        slug: realUser.slug,
        name: realUser.name,
        avatar: realUser.avatar,
        mainGame: realUser.games?.[0] || "Sem jogo principal",
        game: realUser.games?.[0] || friend.game || "Jogando agora",
        createdAt: friend.createdAt || null
      } : {}),
      online: friend.userId ? isUserOnline(friend.userId) : Boolean(friend.online)
    };
  });
}

function visiblePostOwnerIds(userId) {
  const followedUserIds = Object.entries(db.follows || {})
    .filter(([, followers]) => (followers || []).includes(userId))
    .map(([targetUserId]) => Number(targetUserId))
    .filter(Boolean);
  return [...new Set([
    userId,
    ...(db.friends[userId] || []).map((friend) => friend.userId).filter(Boolean),
    ...followedUserIds
  ])];
}

function postPayload(post, viewerId, ownerId) {
  normalizePost(post);
  const author = db.users.find((user) => user.id === ownerId)
    || db.users.find((user) => user.name === post.author)
    || {};
  return {
    ...post,
    ownerId,
    author: author.name || post.author,
    authorSlug: author.slug || post.authorSlug || null,
    authorAvatar: author.avatar || post.authorAvatar || null,
    image: post.image || null,
    isPrivate: Boolean(post.isPrivate),
    isFriendsOnly: postIsFriendsOnly(post),
    isFollowing: isFollowing(viewerId, ownerId),
    canManage: viewerId === ownerId,
    liked: post.likedBy.includes(viewerId),
    saved: (db.postSaves || []).some((save) => Number(save.userId) === Number(viewerId) && Number(save.postId) === Number(post.id)),
    reposted: post.repostedBy.includes(viewerId),
    reposts: post.repostedBy.length,
    comments: post.comments.map((comment) => {
      normalizeComment(comment, post.author || "Jogador", post.createdAt);
      return {
        ...comment,
        liked: comment.likedBy.includes(viewerId),
        likes: comment.likedBy.length
      };
    })
  };
}

function communityFeedPostsForUser(userId) {
  return (db.communities || [])
    .filter((community) => (community.members || []).includes(userId))
    .flatMap((community) => (community.posts || []).map((post) => ({
      ...communityPostPayload(community, post, userId),
      feedSource: "community",
      ownerId: post.authorId || null,
      isFollowing: post.authorId ? isFollowing(userId, post.authorId) : false,
      canManage: canModerateCommunity(community, userId)
    })));
}

function postsForUser(userId) {
  const personalPosts = visiblePostOwnerIds(userId)
    .flatMap((ownerId) => (db.posts[ownerId] || [])
      .filter((post) => canViewerSeePost(userId, ownerId, post))
      .map((post) => postPayload(post, userId, ownerId)));

  return [...personalPosts, ...communityFeedPostsForUser(userId)]
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

function profileInteractionPosts(targetUserId, viewerId, field) {
  return Object.entries(db.posts || {})
    .flatMap(([ownerId, ownerPosts]) => (ownerPosts || [])
      .filter((post) => (post[field] || []).includes(targetUserId))
      .filter((post) => canViewerSeePost(viewerId, Number(ownerId), post))
      .map((post) => postPayload(post, viewerId, Number(ownerId))))
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

function profileInteractionsPayload(userId) {
  return {
    likedPosts: profileInteractionPosts(userId, userId, "likedBy"),
    repostedPosts: profileInteractionPosts(userId, userId, "repostedBy")
  };
}

function userAdTargets(userId) {
  const user = db.users.find((item) => item.id === userId) || {};
  const games = new Set((user.games || []).map((game) => String(game).toLowerCase()));
  const communities = new Set((db.communities || [])
    .filter((community) => (community.members || []).includes(userId))
    .flatMap((community) => [community.id, community.name, community.game])
    .map((value) => String(value || "").toLowerCase()));
  return { games, communities };
}

function adTargetsUser(ad, userId) {
  normalizeAd(ad);
  const audienceUser=db.users.find(u=>u.id===userId);
  if(!require("./ad-audience").matchesAudience(ad,audienceUser,db.communities||[]))return false;
  const targetGames = (ad.targetGames || []).map((item) => String(item).toLowerCase()).filter(Boolean);
  const targetCommunities = (ad.targetCommunities || []).map((item) => String(item).toLowerCase()).filter(Boolean);
  if (!targetGames.length && !targetCommunities.length) return true;

  const targets = userAdTargets(userId);
  const gameMatch = targetGames.some((game) => targets.games.has(game));
  const communityMatch = targetCommunities.some((community) => targets.communities.has(community));
  return gameMatch || communityMatch;
}

function adIsActiveForUser(ad, userId) {
  normalizeAd(ad);
  const now = Date.now();
  const startsAt = new Date(ad.startsAt || ad.createdAt || 0).getTime();
  const endsAt = new Date(ad.endsAt || 0).getTime();
  return ad.status === "active"
    && ad.paymentStatus === "paid"
    && (!ad.pagbank || ad.pagbank.environment === "production")
    && (!Number.isFinite(startsAt) || startsAt <= now)
    && Number.isFinite(endsAt)
    && endsAt >= now
    && adTargetsUser(ad, userId);
}

function adIsPreviewForUser(ad, userId) {
  return ad.pagbank?.environment === "sandbox"
    && String(ad.ownerId) === String(userId)
    && !!userId && !!ad.ownerId
    && ad.reviewStatus === "approved"
    && ad.paymentStatus === "paid"
    && ad.status === "active"
    && Date.parse(ad.endsAt) >= Date.now();
}

function sponsoredAdPayload(ad) {
  normalizeAd(ad);
  const creator = db.users.find(user => String(user.id) === String(ad.ownerId || ad.createdBy));
  return {
    id: `ad-${ad.id}`,
    adId: ad.id,
    sponsored: true,
    testPreview: ad.pagbank?.environment === "sandbox",
    author: ad.brandName,
    authorSlug: null,
    authorAvatar: creator?.avatar || null,
    title: ad.title,
    text: ad.text,
    link: ad.link,
    image: ad.image || null,
    createdAt: ad.startsAt || ad.createdAt,
    targetGames: ad.targetGames || []
  };
}

function postsWithSponsoredAds(userId) {
  const posts = postsForUser(userId);
  const eligibleAds = (db.ads || []).filter(ad => adIsActiveForUser(ad, userId) || adIsPreviewForUser(ad, userId));
  // Rotate eligible campaigns so older paid ads can also appear in the feed.
  for (let i = eligibleAds.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [eligibleAds[i], eligibleAds[j]] = [eligibleAds[j], eligibleAds[i]];
  }
  const ads = eligibleAds.slice(0, 3).map(sponsoredAdPayload);
  if (!ads.length) return posts;

  const merged = [...posts];
  ads.forEach((ad, index) => {
    const position = Math.min(merged.length, 1 + index * 5);
    merged.splice(position, 0, ad);
  });
  return merged;
}

function searchFeedForUser(userId, options = {}) {
  const query = String(options.q || "").trim().toLowerCase();
  const posts = postsForUser(userId);

  function textIncludes(value, term) {
    return String(value || "").toLowerCase().includes(term);
  }

  function scorePost(post) {
    if (!query) return 0;
    let score = 0;
    if (textIncludes(post.text, query)) score += 5;
    if (textIncludes(post.author, query) || textIncludes(post.authorSlug, query)) score += 3;
    const tags = String(post.text || "").match(/#[\p{L}\p{N}_-]+/gu) || [];
    if (tags.some((tag) => textIncludes(tag, query))) score += 4;
    return score;
  }

  const filtered = posts
    .map((post) => ({ ...post, _score: scorePost(post) }))
    .filter((post) => {
      if (!query) return true;
      return post._score > 0;
    });

  const sorted = filtered.sort((a, b) => {
    return (b._score || 0) - (a._score || 0)
      || new Date(b.createdAt) - new Date(a.createdAt);
  });

  const users = query
    ? db.users
      .filter((user) => user.id !== userId)
      .filter((user) =>
        textIncludes(user.name, query)
        || textIncludes(user.slug, query)
      )
      .slice(0, 6)
      .map((user) => ({
        id: user.id,
        slug: user.slug,
        name: user.name,
        avatar: user.avatar,
        mainGame: user.games?.[0] || "Sem jogo principal"
      }))
    : [];

  const communities = query
    ? communitiesForUser(userId, query).communities.slice(0, 6).map((community) => ({
      id: community.id,
      name: community.name,
      game: community.game,
      membersCount: community.membersCount
    }))
    : [];

  const hashtags = query
    ? [...new Set(
      posts
        .flatMap((post) => String(post.text || "").match(/#[\p{L}\p{N}_-]+/gu) || [])
        .filter((tag) => tag.toLowerCase().includes(query))
        .map((tag) => tag.toLowerCase())
    )]
      .slice(0, 10)
      .map((tag) => ({
        tag,
        count: posts.filter((post) => String(post.text || "").toLowerCase().includes(tag)).length
      }))
    : [];

  return {
    posts: sorted.map(({ _score, ...post }) => post),
    meta: {
      total: sorted.length,
      q: query
    },
    users,
    communities,
    hashtags
  };
}

function canViewPost(viewerId, ownerId, post) {
  return visiblePostOwnerIds(viewerId).includes(Number(ownerId)) && canViewerSeePost(viewerId, Number(ownerId), post);
}

function findVisiblePost(viewerId, postId) {
  for (const ownerId of visiblePostOwnerIds(viewerId)) {
    const post = (db.posts[ownerId] || []).find((item) => String(item.id) === String(postId));
    if (post && canViewPost(viewerId, ownerId, post)) return { ownerId, post };
  }
  return { ownerId: null, post: null };
}

function findOwnPost(userId, postId) {
  const posts = db.posts[userId] || [];
  const index = posts.findIndex((item) => String(item.id) === String(postId));
  return {
    posts,
    index,
    post: index >= 0 ? posts[index] : null
  };
}

async function removePostImageFile(post) {
  const media=post?.media?.length?post.media:[post?.image];
  for(const item of media){if(item?.filename)await removeStoredMedia(item,"posts");}
}

function compactUser(userId) {
  const user = db.users.find((item) => item.id === userId);
  return user ? {
    id: user.id,
    slug: user.slug,
    name: user.name,
    avatar: user.avatar
  } : null;
}

function isUserBlockedEitherWay(userId, otherUserId) {
  db.userBlocks ||= {};
  return (db.userBlocks[userId] || []).some((id) => Number(id) === Number(otherUserId))
    || (db.userBlocks[otherUserId] || []).some((id) => Number(id) === Number(userId));
}

function isRecentDuplicateReport(reports = [], userId, fields = {}, windowMs = 10000) {
  const now = Date.now();
  return reports.some((report) => {
    if (report.userId !== userId) return false;
    const createdAt = new Date(report.createdAt || 0).getTime();
    if (!Number.isFinite(createdAt) || now - createdAt > windowMs) return false;
    return Object.entries(fields).every(([key, value]) => String(report[key] || "") === String(value || ""));
  });
}

function collectAdminReports() {
  const reports = [];

  (db.userReports || []).forEach((report) => {
    reports.push({
      id: `user-account:${report.id}`,
      type: "user",
      scope: "account",
      author: compactUser(report.targetUserId),
      reporter: compactUser(report.userId),
      reason: report.reason,
      details: report.details || "",
      createdAt: report.createdAt
    });
  });

  Object.entries(db.posts || {}).forEach(([ownerIdKey, posts]) => {
    const ownerId = Number(ownerIdKey);
    (posts || []).forEach((post) => {
      normalizePost(post);
      (post.reports || []).forEach((report, reportIndex) => {
        reports.push({
          id: `feed-post:${ownerId}:${post.id}:${reportIndex}`,
          type: "post",
          scope: "feed",
          ownerId,
          postId: post.id,
          reportIndex,
          text: post.text,
          image: post.image || null,
          author: compactUser(ownerId),
          reporter: compactUser(report.userId),
          reason: report.reason,
          details: report.details || "",
          createdAt: report.createdAt
        });
      });

      (post.comments || []).forEach((comment) => {
        (comment.reports || []).forEach((report, reportIndex) => {
          reports.push({
            id: `feed-comment:${ownerId}:${post.id}:${comment.id}:${reportIndex}`,
            type: "comment",
            scope: "feed",
            ownerId,
            postId: post.id,
            commentId: comment.id,
            reportIndex,
            text: comment.text,
            parentText: post.text,
            author: compactUser(comment.authorId) || { name: comment.author || "Jogador" },
            reporter: compactUser(report.userId),
            reason: report.reason,
            details: report.details || "",
            createdAt: report.createdAt
          });
        });
      });
    });
  });

  (db.communities || []).forEach((community) => {
    (community.posts || []).forEach((post) => {
      normalizePost(post);
      (post.reports || []).forEach((report, reportIndex) => {
        reports.push({
          id: `community-post:${community.id}:${post.id}:${reportIndex}`,
          type: "post",
          scope: "community",
          communityId: community.id,
          communityName: community.name,
          postId: post.id,
          reportIndex,
          text: post.text,
          author: compactUser(post.authorId) || { name: post.author || "LobbyChat" },
          reporter: compactUser(report.userId),
          reason: report.reason,
          details: report.details || "",
          createdAt: report.createdAt
        });
      });
      (post.comments||[]).forEach(comment=>(comment.reports||[]).forEach((report,reportIndex)=>reports.push({id:`community-comment:${community.id}:${post.id}:${comment.id}:${reportIndex}`,type:'comment',scope:'community',communityId:community.id,communityName:community.name,postId:post.id,commentId:comment.id,reportIndex,text:comment.text,parentText:post.text,author:compactUser(comment.authorId)||{name:comment.author},reporter:compactUser(report.userId),reason:report.reason,details:report.details||'',createdAt:report.createdAt})));
    });
  });

  return reports.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
}

function collectAdminBugReports() {
  db.bugReports ||= [];
  return db.bugReports
    .map((report) => ({
      id: report.id,
      userId: report.userId,
      user: compactUser(report.userId) || {
        name: report.userName || "Usuario",
        slug: report.userSlug || null
      },
      category: report.category || "other",
      priority: report.priority || "normal",
      details: report.details || "",
      page: report.page || "",
      userAgent: report.userAgent || "",
      attachment: report.attachment || null,
      status: report.status || "open",
      createdAt: report.createdAt
    }))
    .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
}

function adminDashboardRange(rangeKey = "30d") {
  const now = new Date();
  const key = String(rangeKey || "30d").toLowerCase();
  if (key === "all") return { key: "all", label: "Todo tempo", since: 0, days: 365 };
  if (key === "today") {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    return { key: "today", label: "Hoje", since: start.getTime(), days: 1 };
  }
  const options = {
    "7d": ["1 semana", 7],
    "30d": ["1 mes", 30],
    "180d": ["6 meses", 180],
    "365d": ["1 ano", 365]
  };
  const [label, days] = options[key] || options["30d"];
  return { key: options[key] ? key : "30d", label, since: now.getTime() - days * 24 * 60 * 60 * 1000, days };
}

function adminDashboardPayload(rangeKey = "30d") {
  const reports = collectAdminReports();
  const bugReports = collectAdminBugReports();
  const openBugReports = bugReports.filter((report) => report.status !== "resolved");
  const pendingReportTotal = reports.length + openBugReports.length;
  const now = Date.now();
  const dayMs = 24 * 60 * 60 * 1000;
  const selectedRange = adminDashboardRange(rangeKey);
  const since24Hours = now - dayMs;
  const feedPosts = Object.values(db.posts || {}).flat();
  const communityPosts = (db.communities || []).flatMap((community) => community.posts || []);
  const allPosts = [...feedPosts, ...communityPosts];
  const activeBans = db.users.filter((user) => {
    syncUserSuspension(user);
    return isUserSuspended(user);
  });
  const adminCount = db.users.filter((user) => isAdminMaster(user)).length;
  const betaCount = db.users.filter((user) => (user.badges || []).some((badge) => badge.id === "beta_tester")).length;
  const memberCount = Math.max(0, db.users.length - adminCount - activeBans.length);
  const roleCounts = [
    { label: "Administradores", value: adminCount },
    { label: "Beta testers", value: betaCount },
    { label: "Membros", value: memberCount },
    { label: "Suspensos", value: activeBans.length }
  ];
  const countSince = (items, field = "createdAt", since = selectedRange.since) => {
    if (!since) return items.length;
    return items.filter((item) => {
      const time = new Date(item?.[field] || 0).getTime();
      return Number.isFinite(time) && time >= since;
    }).length;
  };
  const chartDays = Math.max(1, Math.min(60, selectedRange.days || 30));
  const dailyActivity = Array.from({ length: chartDays }, (_, index) => {
    const start = new Date(now - (chartDays - 1 - index) * dayMs);
    start.setHours(0, 0, 0, 0);
    const end = new Date(start.getTime() + dayMs);
    const inDay = (item) => {
      const time = new Date(item?.createdAt || 0).getTime();
      return Number.isFinite(time) && time >= start.getTime() && time < end.getTime();
    };
    return {
      date: start.toISOString().slice(0, 10),
      users: db.users.filter(inDay).length,
      posts: allPosts.filter(inDay).length,
      reports: reports.filter(inDay).length + openBugReports.filter(inDay).length
    };
  });
  const moderationActivityText = (entry, user) => {
    if (entry.action === "suspend") return `${entry.byUserName || "Admin"} suspendeu ${user.name}`;
    if (entry.action === "add_lobbypoints") return `${entry.byUserName || "Admin"} adicionou LobbyPoints para ${user.name}`;
    return `${entry.byUserName || "Admin"} reativou ${user.name}`;
  };
  const moderationActivity = db.users.flatMap((user) => (user.moderationHistory || []).map((entry) => ({
    type: "moderation",
    text: moderationActivityText(entry, user),
    createdAt: entry.createdAt
  })));
  const activity = [
    ...reports.slice(0, 8).map((report) => ({
      type: "report",
      text: `${report.type === "comment" ? "Comentario" : "Post"} reportado em ${report.scope === "community" ? report.communityName : "Feed"}`,
      createdAt: report.createdAt
    })),
    ...bugReports.slice(0, 8).map((report) => ({
      type: "bug",
      text: `Bug reportado por ${report.user?.name || "Usuario"} em ${report.page || "pagina atual"}`,
      createdAt: report.createdAt
    })),
    ...db.users.slice(-8).map((user) => ({
      type: "user",
      text: `Usuario criado: ${user.name}`,
      createdAt: user.createdAt
    })),
    ...moderationActivity,
    ...(db.ads || []).slice(0, 8).map((ad) => ({
      type: "ad",
      text: `Anuncio cadastrado: ${ad.title || ad.brandName || "sem titulo"}`,
      createdAt: ad.createdAt
    }))
  ].filter((item) => item.createdAt).sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0)).slice(0, 12);
  const memory = process.memoryUsage();
  const heapPercent = memory.heapTotal ? Math.min(100, Math.round((memory.heapUsed / memory.heapTotal) * 100)) : 0;
  const uptimeSeconds = Math.floor(process.uptime());
  const onlineUsers24h = Array.from(recentlyOnlineUsers.values()).filter((time) => now - time <= dayMs).length;
  const activeAds = (db.ads || []).filter((ad) => ad.status === "active").length;

  return {
    stats: {
      users: db.users.length,
      posts: allPosts.length,
      communities: db.communities.length,
      reports: pendingReportTotal,
      contentReports: reports.length,
      bugReports: openBugReports.length,
      onlineUsers: onlineUsers.size,
      onlineConnections: Array.from(onlineUsers.values()).reduce((total, count) => total + count, 0),
      onlineUsers24h,
      images: allPosts.filter((post) => post.image?.url || post.image).length,
      activeBans: activeBans.length,
      roles: roleCounts.filter((role) => role.value > 0).length,
      activeAds
    },
    period: {
      range: selectedRange.key,
      label: selectedRange.label,
      users: countSince(db.users),
      posts: countSince(allPosts),
      reports: countSince(reports) + countSince(openBugReports),
      contentReports: countSince(reports),
      bugReports: countSince(openBugReports),
      bans: countSince(activeBans, "suspendedAt"),
      communities: countSince(db.communities),
      ads: countSince(db.ads || [])
    },
    recentUsers: db.users.slice(-6).reverse().map((user) => publicUser(user)),
    reports,
    bugReports,
    activity,
    roles: roleCounts,
    chart: dailyActivity,
    server: {
      status: "Online",
      nodeMemoryMb: Math.round(memory.rss / 1024 / 1024),
      heapPercent,
      uptimeSeconds,
      onlineConnections: Array.from(onlineUsers.values()).reduce((total, count) => total + count, 0),
      dataMode: postgresAvailable ? "Postgres" : "JSON local"
    },
    site: {
      name: "LobbyChat",
      users: db.users.length,
      communities: db.communities.length,
      posts: allPosts.length,
      reports: pendingReportTotal,
      contentReports: reports.length,
      bugReports: openBugReports.length,
      activeAds,
      dataMode: postgresAvailable ? "Postgres" : "JSON local"
    }
  };
}

function adminUsersPayload(queryText = "", status = "all") {
  const query = String(queryText || "").trim().toLowerCase();
  const statusFilter = ["all", "active", "suspended"].includes(status) ? status : "all";

  const users = db.users
    .map((user) => {
      syncUserSuspension(user);
      return user;
    })
    .filter((user) => {
      if (statusFilter === "suspended") return isUserSuspended(user);
      if (statusFilter === "active") return !isUserSuspended(user);
      return true;
    })
    .filter((user) => {
      if (!query) return true;
      return user.name.toLowerCase().includes(query)
        || user.email.toLowerCase().includes(query)
        || String(user.slug || "").toLowerCase().includes(query);
    })
    .sort((a, b) => Number(Boolean(isUserSuspended(b))) - Number(Boolean(isUserSuspended(a))) || b.id - a.id)
    .slice(0, 40)
    .map((user) => ({
      ...publicUser(user),
      createdAt: user.createdAt || null
    }));

  return { users };
}

function findUserByAdminSelector(selector) {
  const value = String(selector || "").trim().toLowerCase();
  if (!value) return null;
  const numericId = Number(value);
  if (Number.isFinite(numericId) && numericId > 0) {
    const byId = db.users.find((user) => user.id === numericId);
    if (byId) return byId;
  }
  return db.users.find((user) => {
    return String(user.slug || "").toLowerCase() === value
      || String(user.email || "").toLowerCase() === value
      || String(user.name || "").toLowerCase() === value;
  }) || null;
}

function adminBetaPayload() {
  const usersWithBadge = db.users.filter((user) => (user.badges || []).some((badge) => badge.id === "beta_tester")).length;
  return {
    settings: {
      enabled: db.betaSettings.enabled !== false,
      endAt: db.betaSettings.endAt || BETA_END_ISO
    },
    badge: BADGES.beta_tester,
    counters: {
      usersWithBadge
    }
  };
}

function adminAdsPayload() {
  return {
    ads: (db.ads || [])
      .filter(ad=>!ad.ownerId)
      .map(normalizeAd)
      .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))
  };
}

function findAdminReportTarget(reportId) {
  const parts = String(reportId || "").split(":");
  const [scopeType] = parts;

  if (scopeType === "user-account") {
    const reports = db.userReports || [];
    const reportIndex = reports.findIndex((report) => String(report.id) === String(parts[1]));
    return { scopeType, reports, reportIndex };
  }

  if (scopeType === "feed-post") {
    const ownerId = Number(parts[1]);
    const postId = parts[2];
    const reportIndex = Number(parts[3]);
    const posts = db.posts[ownerId] || [];
    const postIndex = posts.findIndex((post) => String(post.id) === String(postId));
    return { scopeType, posts, postIndex, post: posts[postIndex], reportIndex };
  }

  if (scopeType === "feed-comment") {
    const ownerId = Number(parts[1]);
    const postId = parts[2];
    const commentId = parts[3];
    const reportIndex = Number(parts[4]);
    const post = (db.posts[ownerId] || []).find((item) => String(item.id) === String(postId));
    const comments = post?.comments || [];
    const commentIndex = comments.findIndex((comment) => String(comment.id) === String(commentId));
    return { scopeType, post, comments, commentIndex, comment: comments[commentIndex], reportIndex };
  }

  if(scopeType==='community-comment'){
    const community=db.communities.find(c=>c.id===parts[1]),posts=community?.posts||[],postIndex=posts.findIndex(p=>String(p.id)===parts[2]),post=posts[postIndex],comments=post?.comments||[],commentIndex=comments.findIndex(c=>String(c.id)===parts[3]);
    return {scopeType,community,posts,postIndex,post,comments,commentIndex,comment:comments[commentIndex],reportIndex:Number(parts[4])};
  }
  if (scopeType === "community-post") {
    const communityId = parts[1];
    const postId = parts[2];
    const reportIndex = Number(parts[3]);
    const community = db.communities.find((item) => item.id === communityId);
    const posts = community?.posts || [];
    const postIndex = posts.findIndex((post) => String(post.id) === String(postId));
    return { scopeType, community, posts, postIndex, post: posts[postIndex], reportIndex };
  }

  return null;
}

function postNotificationMedia(post) {
  if (!post?.image?.url) return null;
  return {
    url: post.image.url,
    mimeType: post.image.mimeType || "",
    type: String(post.image.mimeType || "").startsWith("video/") ? "video" : "image"
  };
}

function notifyPostOwner(ownerId, viewer, type, text, post = null) {
  if (!ownerId || ownerId === viewer.id) return;
  createNotification(ownerId, {
    type,
      actorId: viewer.id,
      actorName: viewer.name,
      actorAvatar: viewer.avatar,
      text,
      entityMedia: postNotificationMedia(post),
      targetRoute: "feed",
      targetPostId: post?.id || null,
      targetOwnerId: ownerId,
      link: "#feed"
  });
}

function emitFeedRefreshForPostOwner(ownerId) {
  const targets = new Set([ownerId]);
  Object.entries(db.friends).forEach(([viewerId, friends]) => {
    if (friends.some((friend) => friend.userId === ownerId)) {
      targets.add(Number(viewerId));
    }
  });
  targets.forEach((targetId) => io.to(`user:${targetId}`).emit("feed:refresh"));
}

function communityScore(community, userId) {
  const user = db.users.find((item) => item.id === userId);
  const games = (user?.games || []).map((game) => game.toLowerCase());
  const friendUserIds = (db.friends[userId] || []).map((friend) => friend.userId).filter(Boolean);
  const friendMembers = friendUserIds.filter((friendUserId) => community.members.includes(friendUserId));
  let score = 0;

  if (games.some((game) => community.game.toLowerCase().includes(game) || game.includes(community.game.toLowerCase()))) {
    score += 5;
  }
  score += friendMembers.length * 3;
  score += community.members.includes(userId) ? 1 : 0;
  return { score, friendMembers: friendMembers.length };
}

function communitySummary(community, userId) {
  const match = communityScore(community, userId);
  const owner = db.users.find((user) => user.id === community.ownerId);
  const role = community.roles?.[userId] || (community.ownerId === userId ? "owner" : (community.members.includes(userId) ? "member" : null));
  const muted = isCommunityMuted(community, userId);
  const memberPreview = (community.members || [])
    .slice(0, 5)
    .map((memberId) => db.users.find((user) => user.id === memberId))
    .filter(Boolean)
    .map((user) => ({
      id: user.id,
      slug: user.slug,
      name: user.name,
      avatar: user.avatar
    }));

  return {
    id: community.id,
    name: community.name,
    game: community.game,
    category: community.category || community.game || "",
    description: community.description,
    tags: community.tags || [],
    avatar: community.avatar || community.photo || community.logo || null,
    photo: community.photo || community.avatar || community.logo || null,
    logo: community.logo || community.avatar || community.photo || null,
    banner: community.banner || community.cover || null,
    visibility: community.visibility || "public",
    membersCount: community.members.length,
    joined: community.members.includes(userId),
    joinedAt: community.memberJoinedAt?.[userId] || null,
    requestedJoin: (community.pendingJoins || []).includes(userId),
    ownerId: community.ownerId || null,
    ownerName: owner?.name || "LobbyChat",
    ownerSlug: owner?.slug || null,
    canManage: community.ownerId === userId,
    canModerate: ["owner", "admin", "mod"].includes(role || ""),
    role,
    joinMode: community.joinMode || "open",
    postMode: community.postMode || "members",
    rules: community.rules || [],
    pendingCount: (community.pendingJoins || []).length,
    mutedUntil: community.mutedMembers?.[userId] || null,
    muted,
    createdAt: community.createdAt || null,
    memberPreview,
    friendMembers: match.friendMembers,
    relevance: match.score
  };
}

function communitiesForUser(userId, query = "") {
  const normalizedQuery = query.trim().toLowerCase();
  const communities = db.communities
    .filter((community) => {
      if (!normalizedQuery) return true;
      return [community.name, community.game, community.category, ...(community.tags || [])]
        .join(" ")
        .toLowerCase()
        .includes(normalizedQuery);
    })
    .map((community) => communitySummary(community, userId))
    .sort((a, b) => b.relevance - a.relevance || b.membersCount - a.membersCount || a.name.localeCompare(b.name));

  return {
    communities,
    suggested: communities.filter((community) => !community.joined).slice(0, 6),
    joined: communities.filter((community) => community.joined)
  };
}

function uniqueCommunityId(name) {
  const base = slugify(name || "comunidade") || "comunidade";
  let candidate = base;
  let index = 2;

  while (db.communities.some((community) => community.id === candidate)) {
    candidate = `${base}-${index}`;
    index += 1;
  }

  return candidate;
}

function safeCommunityImage(value) {
  const image = String(value || "").trim();
  if (!image) return null;
  if (!/^data:image\/(png|jpe?g);base64,/i.test(image)) return null;
  if (image.length > 2_800_000) return null;
  return image;
}

function safeForumMedia(value) {
  const media = String(value || "").trim();
  if (!media) return null;
  const match = media.match(/^data:(image\/(?:png|jpe?g|webp|gif)|video\/(?:mp4|webm));base64,/i);
  if (!match) return null;
  if (media.length > 7_500_000) return null;
  return {
    url: media,
    mimeType: match[1].toLowerCase(),
    type: match[1].toLowerCase().startsWith("video/") ? "video" : "image"
  };
}

function forumTopicTag(value) {
  const raw = String(value || "").trim();
  return FORUM_TOPIC_TAGS.find((tag) => tag.toLowerCase() === raw.toLowerCase()) || "Discussao";
}

function safeProfileUrl(value) {
  const url = String(value || "").trim();
  if (!url) return "";
  try {
    const parsed = new URL(url);
    return ["http:", "https:"].includes(parsed.protocol) ? parsed.href : "";
  } catch {
    return "";
  }
}

function communityPostPayload(community, post, viewerId = null) {
  const author = db.users.find((user) => user.id === post.authorId);
  normalizePost(post);
  return {
    ...post,
    saved:(db.users.find(u=>u.id===viewerId)?.savedCommunityPosts||[]).includes(community.id+':'+post.id),
    communityId: community.id,
    communityName: community.name,
    communityGame: community.game,
    author: author?.name || post.author || "LobbyChat",
    authorSlug: author?.slug || post.authorSlug || null,
    authorAvatar: author?.avatar || post.authorAvatar || null,
    pinned: (community.pinnedPostIds || []).includes(post.id),
    comments: post.comments.map((comment) => {
      normalizeComment(comment, post.author || "Jogador", post.createdAt);
      return {
        ...comment,
        liked: viewerId ? comment.likedBy.includes(viewerId) : false,
        likes: comment.likedBy.length
      };
    })
  };
}

function communityForumTopicPayload(community, topic, viewerId = null) {
  normalizeForumTopic(topic, community);
  const author = db.users.find((user) => user.id === topic.authorId);
  return {
    ...topic,
    ups:(topic.upvotedBy||[]).length,
    upvoted:!!viewerId&&(topic.upvotedBy||[]).includes(viewerId),
    communityId: community.id,
    author: author?.name || topic.author || "Jogador",
    authorSlug: author?.slug || topic.authorSlug || null,
    authorAvatar: author?.avatar || topic.authorAvatar || null,
    comments: (topic.comments || []).map((comment) => {
      normalizeComment(comment, topic.author || "Jogador", topic.createdAt);
      return {
        ...comment,
        liked: viewerId ? comment.likedBy.includes(viewerId) : false,
        likes: comment.likedBy.length
      };
    })
  };
}

function publicCommunityPayload(community, viewerId = null) {
  const summary = communitySummary(community, viewerId);
  const members = (community.members || [])
    .map((memberId) => db.users.find((user) => user.id === memberId))
    .filter(Boolean)
    .map((user) => ({
      id: user.id,
      slug: user.slug,
      name: user.name,
      avatar: user.avatar,
      games: user.games || [],
      role: communityRole(community, user.id),
      mutedUntil: community.mutedMembers?.[user.id] || null
    }));
  const pendingMembers = (community.pendingJoins || [])
    .map((userId) => db.users.find((user) => user.id === userId))
    .filter(Boolean)
    .map((user) => ({
      id: user.id,
      slug: user.slug,
      name: user.name,
      avatar: user.avatar
    }));

  return {
    community: {
      ...summary,
      members,
      pendingMembers
    },
    posts: (community.posts || []).map((post) => ({
      ...communityPostPayload(community, post, viewerId),
      liked: viewerId ? (post.likedBy || []).includes(viewerId) : false
    })).sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || new Date(b.createdAt) - new Date(a.createdAt)),
    forumTopics: (community.forumTopics || [])
      .map((topic) => communityForumTopicPayload(community, topic, viewerId))
      .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt))
  };
}

function communityFeedForUser(userId) {
  return db.communities
    .filter((community) => community.members.includes(userId))
    .flatMap((community) => community.posts.filter((post) => !isCommunitySystemPost(post)).map((post) => ({
      ...communityPostPayload(community, post, userId),
      liked: post.likedBy.includes(userId)
    })))
    .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || new Date(b.createdAt) - new Date(a.createdAt));
}

function isCommunitySystemPost(post) {
  const text = String(post?.text || "").toLowerCase();
  return post?.system === true
    || post?.type === "system"
    || text.includes("entrou na comunidade")
    || text.includes("criou a comunidade");
}

function communityPayloadForUser(userId) {
  return {
    ...communitiesForUser(userId),
    feed: communityFeedForUser(userId)
  };
}

function findCommunityPost(communityId, postId) {
  const community = db.communities.find((item) => item.id === communityId);
  const post = community?.posts.find((item) => String(item.id) === String(postId));
  return { community, post };
}

function communityRole(community, userId) {
  if (!community || !userId) return null;
  if (community.ownerId === userId) return "owner";
  return community.roles?.[userId] || (community.members?.includes(userId) ? "member" : null);
}

function canModerateCommunity(community, userId) {
  return ["owner", "admin", "mod"].includes(communityRole(community, userId) || "");
}

function communityRoleRank(role) {
  const ranks = { member: 0, mod: 1, admin: 2, owner: 3 };
  return ranks[role]  -1;
}

function canModerateTargetMember(community, actorUserId, targetUserId) {
  if (!community || !actorUserId || !targetUserId) return false;
  if (actorUserId === targetUserId) return false;
  const actorRole = communityRole(community, actorUserId) || "member";
  const targetRole = communityRole(community, targetUserId) || "member";
  return communityRoleRank(actorRole) > communityRoleRank(targetRole);
}

function syncCommunityMute(community, userId) {
  if (!community?.mutedMembers || !community.mutedMembers[userId]) return false;
  const until = new Date(community.mutedMembers[userId]).getTime();
  if (!Number.isFinite(until) || Date.now() < until) return true;
  delete community.mutedMembers[userId];
  return false;
}

function isCommunityMuted(community, userId) {
  if (!community || !userId) return false;
  return syncCommunityMute(community, userId);
}

function joinCommunityRooms(socket) {
  db.communities
    .filter((community) => community.members.includes(socket.user.id))
    .forEach((community) => socket.join(`community:${community.id}`));
}

function notifyPresence(userId, online) {
  Object.entries(db.friends).forEach(([ownerId, friends]) => {
    const friend = friends.find((item) => item.userId === userId);
    if (friend) {
      io.to(`user:${ownerId}`).emit("presence:update", {
        friendId: friend.id,
        online
      });
    }
  });
}

function presenceSnapshotForUser(userId) {
  return friendsWithPresence(userId)
    .filter((friend) => friend.userId)
    .map((friend) => ({
      friendId: friend.id,
      online: friend.online
    }));
}

const {registerBadgeAdmin,available:badgeAvailable}=require('./badge-admin-service');
const badgeAdmin=registerBadgeAdmin(app,{getDb:()=>db,saveData,BADGES,getItems:()=>STORE_ITEMS,setItems:items=>{STORE_ITEMS=items;},requireAuth,requireAdmin,upload:avatarUpload,sharp,saveUploadedBuffer});

const {registerBannerAdmin}=require('./banner-admin-service');
const bannerAdmin=registerBannerAdmin(app,{getDb:()=>db,saveData,getItems:()=>STORE_ITEMS,setItems:items=>{STORE_ITEMS=items;},requireAuth,requireAdmin,upload:avatarUpload,sharp,saveUploadedBuffer});

const {registerStoreAdmin}=require('./store-admin-service');
const storeAdmin=registerStoreAdmin(app,{getDb:()=>db,saveData,getItems:()=>STORE_ITEMS,setItems:items=>{STORE_ITEMS=items;},requireAuth,requireAdmin,upload:avatarUpload,sharp,saveUploadedBuffer});

require('./players-service').registerPlayers(app,{getDb:()=>db,saveData,requireAuth,requireActiveUser,emojiForUser:chatEmojiForUser,listEmojis:user=>STORE_ITEMS.filter(i=>i.category==='emojis'&&i.image&&(user.ownedStoreItems||[]).includes(i.id)).map(i=>({id:i.id,name:i.name,image:i.image})),notify:(userId,text,meta={})=>createNotification(userId,{type:meta.type==='party'?'party':'system',text,actorName:meta.type==='party'?'LobbyParty':'LobbyChat',entityName:meta.game||null,entityAvatar:meta.gameBanner||null})});

require('./help-service').registerHelp(app,{getDb:()=>db,saveData,requireAuth,mailer:passwordResetMailer,from:SMTP_FROM,recipient:process.env.SUPPORT_EMAIL||''});

require('./advertiser-service').registerAdvertiser(app,{getDb:()=>db,saveData,requireAuth,requireActiveUser,requireAdmin,upload:multer({storage:multer.memoryStorage(),limits:{fileSize:50*1024*1024},fileFilter:(req,file,callback)=>callback(null,['image/png','image/jpeg','image/webp','video/mp4','video/webm'].includes(file.mimetype))}),sharp,saveUploadedBuffer,adIsActiveForUser,notify:(userId,text)=>createNotification(userId,{type:'system',text,actorName:'LobbyChat'})});

require('./quiz-admin-service').registerQuizAdmin(app,{getDb:()=>db,saveData,requireAuth,requireAdmin});
require('./lobbyarcade-admin-service').registerLobbyArcadeAdmin(app,{getDb:()=>db,saveData,requireAuth,requireAdmin});

registerCoverGuess(app, { getDb: () => db, saveData, requireAuth, requireActiveUser });
registerWordGame(app, { getDb: () => db, saveData, requireAuth, requireActiveUser });

require("./quiz-service").registerQuiz(app, {
  getDb: () => db, saveData, requireAuth, requireActiveUser
});

const ONBOARDING_GAMES = ["Valorant", "Counter-Strike 2", "League of Legends", "Fortnite", "Minecraft", "Roblox", "GTA Online", "Rocket League", "Overwatch 2", "Apex Legends", "EA Sports FC", "Outros jogos"];
const ONBOARDING_PLATFORMS = ["PC", "PlayStation", "Xbox", "Nintendo Switch", "Celular"];

app.get("/api/me/onboarding", requireAuth, (req, res) => {
  res.json({ games: ONBOARDING_GAMES, platforms: ONBOARDING_PLATFORMS,
    communities: db.communities.filter(c => (c.visibility || "public") === "public" && (c.joinMode || "open") === "open").map(c => communitySummary(c, req.user.id)) });
});

app.post("/api/me/onboarding", requireAuth, requireActiveUser, (req, res) => {
  const { games, platforms, communityIds = [] } = req.body;
  if (!Array.isArray(games) || !games.length || games.length > 5 || new Set(games).size !== games.length || games.some(g => !ONBOARDING_GAMES.includes(g))
    || !Array.isArray(platforms) || !platforms.length || platforms.length > 5 || new Set(platforms).size !== platforms.length || platforms.some(p => !ONBOARDING_PLATFORMS.includes(p))
    || !Array.isArray(communityIds) || communityIds.length > 6 || new Set(communityIds).size !== communityIds.length) {
    return res.status(400).json({ message: "Escolha de 1 a 5 jogos, ao menos uma plataforma e até 6 comunidades." });
  }
  const selected = communityIds.map(id => db.communities.find(c => c.id === id));
  if (selected.some(c => !c || (c.visibility || "public") !== "public" || (c.joinMode || "open") !== "open")) {
    return res.status(400).json({ message: "Uma comunidade não está disponível. Atualize a página e tente novamente." });
  }
  if (req.user.onboardingCompleted === false) {
    db.stats[req.user.id] = games.map(game => ({ game, hours: 0, achievements: 0, rank: "Novo jogador" }));
  }
  req.user.games = games;
  req.user.gamingPlatforms = platforms;
  for (const c of selected) {
    if (!c.members.includes(req.user.id)) c.members.push(req.user.id);
    c.memberJoinedAt ||= {};
    c.memberJoinedAt[req.user.id] ||= new Date().toISOString();
    c.roles ||= {};
    c.roles[req.user.id] ||= "member";
  }
  req.user.onboardingCompleted = true;
  req.user.onboardingCompletedAt = new Date().toISOString();
  saveData();
  res.json({ user: publicUser(req.user) });
});

app.post("/api/auth/register", (req, res) => {
  const name = String(req.body.name || "").trim();
  const email = normalizeEmail(req.body.email);
  const password = String(req.body.password || "");
  const confirmPassword = String(req.body.confirmPassword || "");
  const birthDate = normalizeBirthDate(req.body.birthDate);

  if (!name || !email || !password) {
    return res.status(400).json({ message: "Nome, email e senha sao obrigatorios." });
  }

  if (password !== confirmPassword) {
    return res.status(400).json({ message: "As senhas nao conferem." });
  }

  const passwordError = validatePassword(password);
  if (passwordError) return res.status(400).json({ message: passwordError });

  if (!birthDate) {
    return res.status(400).json({ message: "Informe uma data de nascimento valida." });
  }

  if (findUserByEmail(email)) {
    return res.status(409).json({ message: "Este email ja esta cadastrado." });
  }

  const user = {
    id: db.nextUserId++,
    slug: uniqueSlug(name, db.nextUserId - 1),
    name,
    email,
    birthDate,
    passwordHash: bcrypt.hashSync(password, 12),
    createdAt: new Date().toISOString(),
    bio: "Novo perfil na LobbyChat.",
    avatar: "https://images.unsplash.com/photo-1550745165-9bc0b252726f?auto=format&fit=crop&w=360&q=80",
    games: [],
    onboardingCompleted: false,
    suspendedAt: null,
    suspendedUntil: null,
    suspensionReason: "",
    lobbyPoints: STARTING_LOBBY_POINTS,
    ownedStoreItems: [],
    storePurchases: [],
    equippedFrameId: "",
    equippedBannerId: "",
    badges: []
  };
  db.users.push(user);
  db.follows[user.id] ||= [];
  ensureUserCollections(user.id, user.name, user.games[0]);
  saveData();

  res.status(201).json({ token: issueToken(user), user: publicUser(user) });
});

app.post("/api/auth/login", loginAttemptLimiter, (req, res) => {
  const email = normalizeEmail(req.body.email);
  const password = String(req.body.password || "");
  const user = findUserByEmail(email);
  if (isUserSuspended(user)) {
    return res.status(403).json({ message: "Sua conta esta suspensa no momento." });
  }

  if (!user || !user.passwordHash || !bcrypt.compareSync(password, user.passwordHash)) {
    return res.status(401).json({ message: "Email ou senha invalidos." });
  }

  ensureUserCollections(user.id, user.name, user.games[0]);
  saveData();
  res.json({ token: issueToken(user), user: publicUser(user) });
});

app.post("/api/auth/forgot-password", passwordRecoveryLimiter, async (req, res) => {
  const email = normalizeEmail(req.body.email);
  const user = findUserByEmail(email);
  const genericMessage = "Se este email estiver cadastrado, enviaremos um codigo de verificacao.";

  if (!email || !email.includes("@")) {
    return res.status(400).json({ message: "Informe um email valido." });
  }

  if (!user || isUserSuspended(user)) {
    return res.json({ message: genericMessage });
  }

  try {
    db.passwordResetTokens = (db.passwordResetTokens || [])
      .filter((item) => item.userId !== user.id && new Date(item.expiresAt).getTime() > Date.now());
    const code = createPasswordResetCode();
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
    db.passwordResetTokens.push({
      userId: user.id,
      email,
      codeHash: resetTokenHash(code),
      resetTokenHash: null,
      verifiedAt: null,
      attempts: 0,
      createdAt: new Date().toISOString(),
      expiresAt
    });
    await sendPasswordResetEmail(user, code);
    saveData();
    res.json({ message: genericMessage });
  } catch (error) {
    console.error("Erro ao enviar email de recuperacao:", error);
    res.status(500).json({ message: "Nao foi possivel enviar o email agora. Tente novamente em alguns minutos." });
  }
});

app.post("/api/auth/verify-reset-code", passwordRecoveryLimiter, (req, res) => {
  const email = normalizeEmail(req.body.email);
  const code = String(req.body.code || "").replace(/\D/g, "");
  if (!email || !email.includes("@") || code.length !== 6) {
    return res.status(400).json({ message: "Informe o email e o codigo de 6 digitos." });
  }

  const tokens = db.passwordResetTokens || [];
  const user = findUserByEmail(email);
  const resetToken = user
    ? tokens.find((item) => item.userId === user.id && item.email === email)
    : null;
  if (!resetToken || new Date(resetToken.expiresAt).getTime() <= Date.now() || resetToken.resetTokenHash) {
    db.passwordResetTokens = tokens.filter((item) => item !== resetToken);
    saveData();
    return res.status(400).json({ message: "Codigo expirado ou invalido." });
  }

  resetToken.attempts = Number(resetToken.attempts || 0) + 1;
  if (resetToken.attempts > 5) {
    db.passwordResetTokens = tokens.filter((item) => item !== resetToken);
    saveData();
    return res.status(400).json({ message: "Muitas tentativas. Solicite um novo codigo." });
  }

  if (resetToken.codeHash !== resetTokenHash(code)) {
    saveData();
    return res.status(400).json({ message: "Codigo incorreto." });
  }

  const token = crypto.randomBytes(32).toString("hex");
  resetToken.resetTokenHash = resetTokenHash(token);
  resetToken.verifiedAt = new Date().toISOString();
  resetToken.expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
  saveData();
  res.json({ resetToken: token, message: "Codigo confirmado." });
});

app.post("/api/auth/reset-password", passwordRecoveryLimiter, (req, res) => {
  const token = String(req.body.token || "").trim();
  const password = String(req.body.password || "");
  if (!token) {
    return res.status(400).json({ message: "Link de redefinicao invalido." });
  }
  const passwordError = validatePassword(password);
  if (passwordError) return res.status(400).json({ message: passwordError });

  const tokenHash = resetTokenHash(token);
  const tokens = db.passwordResetTokens || [];
  const resetToken = tokens.find((item) => item.resetTokenHash === tokenHash && item.verifiedAt);
  if (!resetToken || new Date(resetToken.expiresAt).getTime() <= Date.now()) {
    db.passwordResetTokens = tokens.filter((item) => item.resetTokenHash !== tokenHash);
    saveData();
    return res.status(400).json({ message: "Esta verificacao expirou ou ja foi usada." });
  }

  const user = db.users.find((item) => item.id === resetToken.userId);
  if (!user || isUserSuspended(user)) {
    db.passwordResetTokens = tokens.filter((item) => item.resetTokenHash !== tokenHash);
    saveData();
    return res.status(400).json({ message: "Esta verificacao expirou ou ja foi usada." });
  }

  user.passwordHash = bcrypt.hashSync(password, 12);
  user.authProviders ||= {};
  user.sessionVersion = Number(user.sessionVersion || 0) + 1;
  db.passwordResetTokens = tokens.filter((item) => item.tokenHash !== tokenHash && item.userId !== user.id);
  saveData();
  res.json({ message: "Senha atualizada. Entre novamente com sua nova senha." });
});

app.get("/api/auth/google/config", (_req, res) => {
  res.json({
    enabled: Boolean(GOOGLE_CLIENT_ID),
    clientId: GOOGLE_CLIENT_ID
  });
});

app.post("/api/auth/google", async (req, res) => {
  try {
    const profile = await verifyGoogleCredential(req.body.credential);
    const user = db.users.find((item) => item.googleSub === profile.sub) || findUserByEmail(profile.email);

    if (!user) {
      return res.status(202).json({
        needsSignup: true,
        signupToken: issueGoogleSignupToken(profile),
        profile: {
          name: profile.name,
          email: profile.email,
          avatar: profile.picture
        }
      });
    }

    if (isUserSuspended(user)) {
      return res.status(403).json({ message: "Sua conta esta suspensa no momento." });
    }

    user.googleSub ||= profile.sub;
    user.avatar ||= profile.picture;
    user.authProviders ||= {};
    user.authProviders.google = true;
    ensureUserCollections(user.id, user.name, user.games[0]);
    saveData();
    res.json({ token: issueToken(user), user: publicUser(user) });
  } catch (error) {
    res.status(401).json({ message: error.message || "Nao foi possivel entrar com Google." });
  }
});

app.post("/api/me/auth/google", requireAuth, requireActiveUser, async (req, res) => {
  try {
    const profile = await verifyGoogleCredential(req.body.credential);
    const linkedToOtherUser = db.users.find((user) => user.id !== req.user.id && user.googleSub === profile.sub);
    if (linkedToOtherUser) {
      return res.status(409).json({ message: "Esta conta Google ja esta vinculada a outro usuario." });
    }
    req.user.googleSub = profile.sub;
    req.user.avatar ||= profile.picture;
    req.user.authProviders ||= {};
    req.user.authProviders.google = true;
    saveData();
    res.json({ token: issueToken(req.user), user: publicUser(req.user) });
  } catch (error) {
    res.status(401).json({ message: error.message || "Nao foi possivel vincular Google." });
  }
});

app.post("/api/auth/google/register", (req, res) => {
  try {
    const profile = verifyGoogleSignupToken(String(req.body.signupToken || ""));
    const name = String(req.body.name || profile.name || "").trim();
    const birthDate = normalizeBirthDate(req.body.birthDate);
    const email = normalizeEmail(profile.email);
    const existing = db.users.find((item) => item.googleSub === profile.googleSub) || findUserByEmail(email);

    if (!name || !email) {
      return res.status(400).json({ message: "Gamer tag e email sao obrigatorios." });
    }

    if (!birthDate) {
      return res.status(400).json({ message: "Informe uma data de nascimento valida." });
    }

    if (existing) {
      if (isUserSuspended(existing)) {
        return res.status(403).json({ message: "Sua conta esta suspensa no momento." });
      }
      existing.googleSub ||= profile.googleSub;
      existing.authProviders ||= {};
      existing.authProviders.google = true;
      saveData();
      return res.json({ token: issueToken(existing), user: publicUser(existing) });
    }

    const user = {
      id: db.nextUserId++,
      slug: uniqueSlug(name, db.nextUserId - 1),
      name,
      email,
      birthDate,
      passwordHash: null,
      googleSub: profile.googleSub,
      authProviders: { google: true },
      createdAt: new Date().toISOString(),
      bio: "Novo perfil na LobbyChat.",
      avatar: profile.picture || "https://images.unsplash.com/photo-1550745165-9bc0b252726f?auto=format&fit=crop&w=360&q=80",
      games: [],
    onboardingCompleted: false,
      suspendedAt: null,
      suspendedUntil: null,
      suspensionReason: "",
      lobbyPoints: STARTING_LOBBY_POINTS,
      ownedStoreItems: [],
      storePurchases: [],
      equippedFrameId: "",
      equippedBannerId: "",
      badges: []
    };
    db.users.push(user);
    db.follows[user.id] ||= [];
    ensureUserCollections(user.id, user.name, user.games[0]);
    saveData();

    res.status(201).json({ token: issueToken(user), user: publicUser(user) });
  } catch (error) {
    res.status(401).json({ message: error.message || "Cadastro Google expirado. Tente entrar com Google novamente." });
  }
});

app.get("/api/auth/discord/config", (_req, res) => {
  res.json({ enabled: Boolean(DISCORD_CLIENT_ID && DISCORD_CLIENT_SECRET) });
});

app.get("/api/auth/discord/login", (req, res) => {
  if (!DISCORD_CLIENT_ID || !DISCORD_CLIENT_SECRET) {
    return res.status(503).send(discordErrorHtml("Login com Discord ainda não está configurado."));
  }

  const params = new URLSearchParams({
    client_id: DISCORD_CLIENT_ID,
    redirect_uri: discordRedirectUri(req),
    response_type: "code",
    scope: "identify email",
    prompt: "consent",
    state: issueDiscordState()
  });
  res.redirect(`https://discord.com/oauth2/authorize?${params.toString()}`);
});

app.get("/api/me/auth/discord", (req, res) => {
  if (!DISCORD_CLIENT_ID || !DISCORD_CLIENT_SECRET) {
    return res.status(503).send(discordErrorHtml("Login com Discord ainda nao esta configurado."));
  }
  let linkUser;
  try {
    const payload = jwt.verify(String(req.query.token || ""), JWT_SECRET);
    linkUser = db.users.find((user) => user.id === payload.userId);
    if (!linkUser || isUserSuspended(linkUser)) {
      return res.status(401).send(discordErrorHtml("Faca login novamente para vincular Discord."));
    }
    if (payload.sessionVersion !== undefined && Number(payload.sessionVersion) !== Number(linkUser.sessionVersion || 0)) {
      return res.status(401).send(discordErrorHtml("Sessao expirada. Faca login novamente."));
    }
  } catch {
    return res.status(401).send(discordErrorHtml("Faca login novamente para vincular Discord."));
  }

  const params = new URLSearchParams({
    client_id: DISCORD_CLIENT_ID,
    redirect_uri: discordRedirectUri(req),
    response_type: "code",
    scope: "identify email",
    prompt: "consent",
    state: issueDiscordState(linkUser.id)
  });
  res.redirect(`https://discord.com/oauth2/authorize?${params.toString()}`);
});

app.get("/api/auth/discord/callback", async (req, res) => {
  try {
    const statePayload = verifyDiscordState(String(req.query.state || ""));
    const profile = await fetchDiscordProfile(req.query.code, req);
    let user = statePayload.purpose === "discord-link"
      ? db.users.find((item) => item.id === statePayload.userId)
      : db.users.find((item) => item.discordSub === profile.sub) || findUserByEmail(profile.email);

    if (statePayload.purpose === "discord-link") {
      if (!user) {
        return res.status(404).send(discordErrorHtml("Conta atual nao encontrada."));
      }
      const linkedToOtherUser = db.users.find((item) => item.id !== user.id && item.discordSub === profile.sub);
      if (linkedToOtherUser) {
        return res.status(409).send(discordErrorHtml("Esta conta Discord ja esta vinculada a outro usuario."));
      }
      user.discordSub = profile.sub;
      user.avatar ||= profile.picture;
      user.authProviders ||= {};
      user.authProviders.discord = true;
      ensureUserCollections(user.id, user.name, user.games?.[0]);
      saveData();
      return res.type("html").send(discordSessionHtml({
        token: issueToken(user),
        user: publicUser(user),
        redirectHash: "settings"
      }));
    }

    if (user) {
      if (isUserSuspended(user)) {
        return res.status(403).send(discordErrorHtml("Sua conta está suspensa no momento."));
      }
      user.discordSub ||= profile.sub;
      user.avatar ||= profile.picture;
      user.authProviders ||= {};
      user.authProviders.discord = true;
      ensureUserCollections(user.id, user.name, user.games?.[0]);
      saveData();
    } else {
      const name = profile.name || "Jogador";
      user = {
        id: db.nextUserId++,
        slug: uniqueSlug(name, db.nextUserId - 1),
        name,
        email: profile.email,
        passwordHash: null,
        discordSub: profile.sub,
        authProviders: { discord: true },
        createdAt: new Date().toISOString(),
        bio: "Novo perfil na LobbyChat.",
        avatar: profile.picture || "https://images.unsplash.com/photo-1550745165-9bc0b252726f?auto=format&fit=crop&w=360&q=80",
        games: [],
    onboardingCompleted: false,
        suspendedAt: null,
        suspendedUntil: null,
        suspensionReason: "",
        lobbyPoints: STARTING_LOBBY_POINTS,
        ownedStoreItems: [],
        storePurchases: [],
        equippedFrameId: "",
        equippedBannerId: "",
        badges: []
      };
      db.users.push(user);
      db.follows[user.id] ||= [];
      ensureUserCollections(user.id, user.name, user.games[0]);
      saveData();
    }

    res.type("html").send(discordSessionHtml({ token: issueToken(user), user: publicUser(user) }));
  } catch (error) {
    res.status(401).type("html").send(discordErrorHtml(error.message || "Não foi possível entrar com Discord."));
  }
});

app.get("/api/me", requireAuth, (req, res) => {
  res.json({ user: publicUser(req.user) });
});

app.get("/api/me/sessions", requireAuth, (req, res) => {
  const userAgent = String(req.get("user-agent") || "Navegador atual");
  const onlineCount = onlineUsers.get(req.user.id) || 1;
  const browser = /edg/i.test(userAgent) ? "Edge"
    : /chrome/i.test(userAgent) ? "Chrome"
      : /firefox/i.test(userAgent) ? "Firefox"
        : /safari/i.test(userAgent) ? "Safari"
          : "Navegador";
  const os = /android/i.test(userAgent) ? "Android"
    : /iphone|ipad/i.test(userAgent) ? "iOS"
      : /mac os/i.test(userAgent) ? "macOS"
        : /windows/i.test(userAgent) ? "Windows"
          : "Dispositivo";
  const sessions = [{
    id: "current",
    name: `${os} - ${browser}`,
    location: "Sessao atual",
    lastSeen: "Agora",
    current: true,
    type: /android|iphone|ipad/i.test(userAgent) ? "mobile" : "desktop"
  }];

  for (let index = 1; index < Math.min(onlineCount, 4); index += 1) {
    sessions.push({
      id: `online-${index}`,
      name: `Outro dispositivo ${index + 1}`,
      location: "Online agora",
      lastSeen: "Agora",
      current: false,
      type: "desktop"
    });
  }

  res.json({ sessions });
});

app.patch("/api/me/email", requireAuth, requireActiveUser, (req, res) => {
  const email = normalizeEmail(req.body.email);
  const password = String(req.body.password || "");
  if (!email || !email.includes("@")) {
    return res.status(400).json({ message: "Informe um email valido." });
  }
  const existing = findUserByEmail(email);
  if (existing && existing.id !== req.user.id) {
    return res.status(409).json({ message: "Este email ja esta cadastrado." });
  }
  if (req.user.passwordHash && !bcrypt.compareSync(password, req.user.passwordHash)) {
    return res.status(401).json({ message: "Senha atual invalida." });
  }
  req.user.email = email;
  req.user.sessionVersion = Number(req.user.sessionVersion || 0) + 1;
  saveData();
  res.json({ token: issueToken(req.user), user: publicUser(req.user) });
});

app.patch("/api/me/password", requireAuth, requireActiveUser, (req, res) => {
  const currentPassword = String(req.body.currentPassword || "");
  const nextPassword = String(req.body.password || "");
  const passwordError = validatePassword(nextPassword);
  if (passwordError) return res.status(400).json({ message: passwordError });
  if (req.user.passwordHash && !bcrypt.compareSync(currentPassword, req.user.passwordHash)) {
    return res.status(401).json({ message: "Senha atual invalida." });
  }
  req.user.passwordHash = bcrypt.hashSync(nextPassword, 12);
  req.user.sessionVersion = Number(req.user.sessionVersion || 0) + 1;
  saveData();
  res.json({ token: issueToken(req.user), user: publicUser(req.user) });
});

app.patch("/api/me/auth-providers", requireAuth, requireActiveUser, (req, res) => {
  const provider = String(req.body.provider || "").trim().toLowerCase();
  const connected = Boolean(req.body.connected);
  if (!["google", "discord"].includes(provider)) {
    return res.status(400).json({ message: "Provedor invalido." });
  }
  req.user.authProviders ||= {};
  if (connected) {
    return res.status(400).json({ message: "Conecte este provedor usando o fluxo de login." });
  }
  const otherProviderConnected = Object.entries(req.user.authProviders)
    .some(([key, value]) => key !== provider && Boolean(value));
  if (!req.user.passwordHash && !otherProviderConnected) {
    return res.status(400).json({ message: "Crie uma senha antes de desconectar seu ultimo login." });
  }
  req.user.authProviders[provider] = false;
  if (provider === "google") delete req.user.googleSub;
  if (provider === "discord") delete req.user.discordSub;
  req.user.sessionVersion = Number(req.user.sessionVersion || 0) + 1;
  saveData();
  res.json({ token: issueToken(req.user), user: publicUser(req.user) });
});

app.post("/api/me/logout-all", requireAuth, requireActiveUser, (req, res) => {
  req.user.sessionVersion = Number(req.user.sessionVersion || 0) + 1;
  saveData();
  io.to(`user:${req.user.id}`).emit("session:blocked", {
    reason: "Suas sessoes foram encerradas."
  });
  res.json({ ok: true });
});

app.delete("/api/me", requireAuth, requireActiveUser, async (req, res) => {
  const confirmation = String(req.body.confirmation || "").trim().toLowerCase();
  const password = String(req.body.password || "");
  const userId = req.user.id;
  if (confirmation !== normalizeEmail(req.user.email)) {
    return res.status(400).json({ message: "Digite seu email atual para confirmar." });
  }
  if (req.user.passwordHash && !bcrypt.compareSync(password, req.user.passwordHash)) {
    return res.status(401).json({ message: "Senha atual invalida." });
  }

  for (const post of db.posts[userId] || []) {
    await removePostImageFile(post);
  }
  delete db.posts[userId];
  delete db.platforms[userId];
  delete db.stats[userId];
  delete db.friends[userId];
  delete db.conversations[userId];
  delete db.notifications[userId];
  delete db.follows[userId];
  Object.keys(db.friends || {}).forEach((ownerId) => {
    db.friends[ownerId] = (db.friends[ownerId] || []).filter((friend) => friend.userId !== userId);
  });
  Object.keys(db.follows || {}).forEach((ownerId) => {
    db.follows[ownerId] = (db.follows[ownerId] || []).filter((id) => id !== userId);
  });
  db.friendRequests = (db.friendRequests || []).filter((request) => request.fromUserId !== userId && request.toUserId !== userId);
  db.communities = (db.communities || []).filter((community) => community.ownerId !== userId).map((community) => {
    community.members = (community.members || []).filter((id) => id !== userId);
    community.pendingJoins = (community.pendingJoins || []).filter((id) => id !== userId);
    if (community.roles) delete community.roles[userId];
    if (community.mutedMembers) delete community.mutedMembers[userId];
    community.posts = (community.posts || []).filter((post) => post.authorId !== userId);
    return community;
  });
  db.users = db.users.filter((user) => user.id !== userId);
  onlineUsers.delete(userId);
  io.to(`user:${userId}`).emit("session:blocked", {
    reason: "Conta excluida."
  });
  saveData();
  res.json({ ok: true });
});

app.get("/api/store", requireAuth, (req, res) => {
  res.json(storePayload(req.user));
});

app.post("/api/store/purchase", requireAuth, requireActiveUser, (req, res) => {
  ensureUserEconomy(req.user);
  const itemIds = Array.isArray(req.body.itemIds) ? req.body.itemIds.map(String) : [];
  const uniqueIds = [...new Set(itemIds)].filter(Boolean);
  if (!uniqueIds.length) {
    return res.status(400).json({ message: "Escolha pelo menos um item para comprar." });
  }

  const items = uniqueIds.map((id) => STORE_ITEMS.find((item) => item.id === id));
  if (items.some((item) => !item)) {
    return res.status(404).json({ message: "Um dos itens da loja nao foi encontrado." });
  }

  if (items.some(item => !badgeAvailable(item) || (item.bundleItemIds || []).some(id => { const included = STORE_ITEMS.find(i => i.id === id); return !included || !badgeAvailable(included); }))) {
    return res.status(400).json({ message: "Um dos itens não está disponível para compra neste período. Atualize a loja." });
  }
  const alreadyOwned = items.find((item) => req.user.ownedStoreItems.includes(item.id));
  if (alreadyOwned) {
    return res.status(409).json({ message: `Voce ja possui ${alreadyOwned.name}.` });
  }

  const total = items.reduce((sum, item) => sum + Number(item.price || 0), 0);
  if (req.user.lobbyPoints < total) {
    return res.status(400).json({ message: "Voce nao tem LobbyPoints suficientes para esta compra." });
  }

  req.user.lobbyPoints -= total;
  const grantedItems = [
    ...items,
    ...items.flatMap((item) => Array.isArray(item.bundleItemIds)
      ? item.bundleItemIds.map((id) => STORE_ITEMS.find((storeItem) => storeItem.id === id)).filter(Boolean)
      : [])
  ];
  const grantedItemIds = [...new Set(grantedItems.map((item) => item.id))];
  req.user.ownedStoreItems = [...new Set([...(req.user.ownedStoreItems || []), ...grantedItemIds])];
  grantedItems
    .filter((item) => item.category === "badges" && item.badgeId)
    .forEach((item) => grantBadge(req.user, item.badgeId));
  const purchase = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    itemIds: grantedItemIds,
    total,
    createdAt: new Date().toISOString()
  };
  req.user.storePurchases.unshift(purchase);
  req.user.storePurchases = req.user.storePurchases.slice(0, 60);
  createNotification(req.user.id, {
    type: "store",
    actorName: "LobbyChat",
    text: `Comprou ${items.length > 1 ? `${items[0].name} +${items.length - 1}` : items[0].name}`,
    entityName: items.length > 1 ? `${items[0].name} +${items.length - 1}` : items[0].name,
    storeItemIds: items.map((item) => item.id),
    entityMedia: items[0].image ? {
      url: items[0].image,
      type: "image",
      mimeType: "image/png"
    } : null,
    targetRoute: "store",
    link: "#store"
  });
  saveData();

  res.json({
    user: publicUser(req.user),
    ...storePayload(req.user),
    purchase
  });
});

app.put("/api/me", requireAuth, requireActiveUser, (req, res) => {
  ensureUserEconomy(req.user);
  const nextName = String(req.body.name || req.user.name).trim() || req.user.name;
  const nextBio = String(req.body.bio || "").trim();
  const nextAvatar = String(req.body.avatar || "").trim();
  const nextGames = normalizeProfileGames(req.body.games, req.user.games || []);
  if (!nextGames) {
    return res.status(400).json({ message: "Escolha até 5 jogos da lista disponível." });
  }
  const nextBannerId = String(req.body.equippedBannerId || "").trim();
  const bannerItem = nextBannerId ? STORE_ITEMS.find((item) => item.id === nextBannerId && item.category === "banners") : null;
  if (nextBannerId && (!bannerItem || !req.user.ownedStoreItems.includes(nextBannerId))) {
    return res.status(403).json({ message: "Compre este banner antes de equipar." });
  }

  req.user.name = nextName;
  req.user.slug = uniqueSlug(nextName, req.user.id);
  if (nextBio) req.user.bio = nextBio.slice(0, 160);
  if (nextAvatar) req.user.avatar = nextAvatar;
  req.user.games = nextGames;
  req.user.equippedFrameId = "";
  req.user.equippedBannerId = nextBannerId;
  req.user.banner = "";
  const incomingLinks = req.body.links || {};
  const nextLinks = { ...(req.user.links || {}) };
  ["steam", "playstation", "xbox", "discord", "github"].forEach((key) => {
    if (Object.prototype.hasOwnProperty.call(incomingLinks, key)) {
      nextLinks[key] = safeProfileUrl(incomingLinks[key]);
    }
  });
  req.user.links = nextLinks;
  saveData();
  res.json({ user: publicUser(req.user) });
});

app.post("/api/me/avatar", requireAuth, requireActiveUser, avatarUpload.single("avatar"), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ message: "Nenhuma imagem enviada." });
  }

  try {
    const processedName = `avatar-${req.user.id}-${Date.now()}.png`;
    const processedBuffer = await sharp(req.file.buffer)
      .flatten({ background: "#ffffff" })
      .png()
      .toBuffer();
    const media = await saveUploadedBuffer({
      buffer: processedBuffer,
      folder: "",
      filename: processedName,
      contentType: "image/png"
    });

    req.user.avatar = media.url;
    saveData();
    res.json({ user: publicUser(req.user) });
  } catch (error) {
    res.status(400).json({ message: "Não foi possível processar a foto de perfil." });
  }
});

app.get("/api/platforms", requireAuth, (req, res) => {
  res.json({ platforms: db.platforms[req.user.id] || [] });
});

app.patch("/api/platforms/:id", requireAuth, requireActiveUser, (req, res) => {
  const platform = (db.platforms[req.user.id] || []).find((item) => item.id === req.params.id);
  if (!platform) {
    return res.status(404).json({ message: "Plataforma nao encontrada." });
  }
  platform.connected = !platform.connected;
  saveData();
  res.json({ ok: true });
});

app.get("/api/steam/login", (req, res) => {
  let user;
  try {
    const payload = jwt.verify(String(req.query.token || ""), JWT_SECRET);
    user = db.users.find((item) => item.id === payload.userId);
  } catch {
    return res.redirect("/#home");
  }

  if (!user) {
    return res.redirect("/#home");
  }

  const state = issueSteamState(user.id);
  const baseUrl = appBaseUrl(req);
  const returnUrl = `${baseUrl}/api/steam/callback?state=${encodeURIComponent(state)}`;
  const params = new URLSearchParams({
    "openid.ns": "http://specs.openid.net/auth/2.0",
    "openid.mode": "checkid_setup",
    "openid.return_to": returnUrl,
    "openid.realm": baseUrl,
    "openid.identity": "http://specs.openid.net/auth/2.0/identifier_select",
    "openid.claimed_id": "http://specs.openid.net/auth/2.0/identifier_select"
  });

  res.redirect(`https://steamcommunity.com/openid/login?${params.toString()}`);
});

app.get("/api/steam/callback", async (req, res) => {
  let payload;
  try {
    payload = verifySteamState(req.query.state);
  } catch {
    return res.redirect("/steam-result?status=error");
  }

  const user = db.users.find((item) => item.id === payload.userId);
  if (!user) {
    return res.redirect("/steam-result?status=error");
  }

  try {
    const isValid = await verifySteamAssertion(req.query);
    const steamMatch = String(req.query["openid.claimed_id"] || "").match(/\/openid\/id\/(\d+)$/);
    const steamId = steamMatch?.[1];

    if (!isValid || !steamId) {
      return res.redirect("/steam-result?status=error");
    }

    const platform = (db.platforms[user.id] || []).find((item) => item.id === "steam");
    if (platform) {
      platform.connected = true;
      platform.steamId = steamId;
      platform.profileUrl = `https://steamcommunity.com/profiles/${steamId}`;
      platform.linkedAt = new Date().toISOString();
    }

    saveData();
    res.redirect("/steam-result?status=success");
  } catch {
    res.redirect("/steam-result?status=error");
  }
});

app.delete("/api/steam", requireAuth, (req, res) => {
  const platform = (db.platforms[req.user.id] || []).find((item) => item.id === "steam");
  if (platform) {
    platform.connected = false;
    delete platform.steamId;
    delete platform.profileUrl;
    delete platform.linkedAt;
    saveData();
  }
  res.json({ ok: true });
});

app.get("/api/stats", requireAuth, (req, res) => {
  res.json({ stats: db.stats[req.user.id] || [] });
});

app.get("/api/friends", requireAuth, (req, res) => {
  res.json({ friends: friendsWithPresence(req.user.id) });
});

app.delete("/api/friends/:friendId", requireAuth, requireActiveUser, (req, res) => {
  const friendId = String(req.params.friendId || "");
  const friend = findFriendById(req.user.id, friendId);
  if (!friend || friend.id === VERONICA_ID) {
    return res.status(404).json({ message: "Amigo nao encontrado." });
  }

  db.friends[req.user.id] = (db.friends[req.user.id] || []).filter((item) => item.id !== friendId);
  if (friend.userId) {
    const reciprocalId = friendIdForUser(req.user.id);
    db.friends[friend.userId] = (db.friends[friend.userId] || []).filter((item) => item.id !== reciprocalId);
  }
  saveData();

  res.json({ friends: friendsWithPresence(req.user.id) });
});

app.get("/api/public/users/:slug", optionalAuth, (req, res) => {
  const user = db.users.find((item) => item.slug === req.params.slug);
  if (!user) {
    return res.status(404).json({ message: "Perfil publico nao encontrado." });
  }

  const stats = db.stats[user.id] || [];
  const platforms = (db.platforms[user.id] || []).filter((platform) => platform.connected);
  const viewerId = req.viewer?.id || null;
  const posts = (db.posts[user.id] || []).filter((post) => canViewerSeePost(viewerId, user.id, post));
  const likedPosts = profileInteractionPosts(user.id, viewerId, "likedBy");
  const repostedPosts = profileInteractionPosts(user.id, viewerId, "repostedBy");
  const friends = db.friends[user.id] || [];
  const userCommunities = (db.communities || [])
    .filter((community) => community.members?.includes(user.id));
  const publicCommunities = userCommunities
    .slice(0, 5)
    .map((community) => communitySummary(community, viewerId || user.id));
  ensureUserBadges(user);
  ensureUserEconomy(user);
  const equippedBanner = user.equippedBannerId
    ? STORE_ITEMS.find((item) => item.id === user.equippedBannerId && item.category === "banners")
    : null;

  res.json({
    user: {
      id: user.id,
      slug: user.slug,
      name: user.name,
      bio: user.bio,
      avatar: user.avatar,
      banner: equippedBanner?.image || user.banner || "",
      equippedFrameId: "",
      equippedBannerId: user.equippedBannerId || "",
      games: user.games,
    gamingPlatforms: user.gamingPlatforms || [],
    onboardingCompleted: user.onboardingCompleted !== false,
      links: user.links || {},
      githubUrl: user.githubUrl || "",
      discordUrl: user.discordUrl || "",
      authProviders: {
        discord: Boolean(user.authProviders?.discord)
      },
      createdAt: user.createdAt || null,
      badges: user.badges || [],
      friendCount: friends.length,
      communityCount: userCommunities.length,
      communities: publicCommunities,
      followerCount: followerCount(user.id),
      isFollowing: isFollowing(viewerId, user.id),
      isSelf: viewerId === user.id,
      postCount: posts.length
    },
    platforms,
    stats,
    posts: posts.slice(0, 4).map((post) => postPayload(post, viewerId, user.id)),
    likedPosts,
    repostedPosts
  });
});

app.post("/api/users/:id/follow", requireAuth, requireActiveUser, (req, res) => {
  const targetUserId = Number(req.params.id);
  const target = db.users.find((user) => user.id === targetUserId);

  if (!target || target.id === req.user.id) {
    return res.status(404).json({ message: "Perfil nao encontrado." });
  }
  if (isUserBlockedEitherWay(req.user.id, target.id)) {
    return res.status(403).json({ message: "Este perfil nao esta disponivel para interacoes." });
  }

  db.follows[target.id] ||= [];
  const alreadyFollowing = db.follows[target.id].includes(req.user.id);
  if (alreadyFollowing) {
    db.follows[target.id] = db.follows[target.id].filter((userId) => userId !== req.user.id);
  } else {
    db.follows[target.id].push(req.user.id);
    createNotification(target.id, {
      type: "follow",
      actorId: req.user.id,
      actorName: req.user.name,
      actorAvatar: req.user.avatar,
      text: `${req.user.name} comecou a seguir voce.`,
      link: `/u/${req.user.slug}`
    });
  }
  saveData();

  res.json({
    followerCount: followerCount(target.id),
    isFollowing: !alreadyFollowing
  });
});

app.get("/api/me/blocked-users", requireAuth, (req, res) => {
  db.userBlocks ||= {};
  const blockedIds = db.userBlocks[req.user.id] || [];
  const users = blockedIds
    .map((id) => db.users.find((user) => user.id === Number(id)))
    .filter(Boolean)
    .map(userSummary);
  res.json({ users });
});

app.post("/api/users/:id/block", requireAuth, requireActiveUser, (req, res) => {
  const targetId = Number(String(req.params.id).replace(/^user-/, ""));
  const target = db.users.find((user) => user.id === targetId);
  if (!target || target.id === req.user.id) return res.status(404).json({ message: "Usuario nao encontrado." });
  db.userBlocks ||= {};
  db.userBlocks[req.user.id] ||= [];
  if (!db.userBlocks[req.user.id].includes(target.id)) db.userBlocks[req.user.id].push(target.id);
  [req.user.id, target.id].forEach((ownerId) => {
    db.friends[ownerId] = (db.friends[ownerId] || []).filter((friend) => Number(friend.id) !== Number(ownerId === req.user.id ? target.id : req.user.id));
  });
  db.friendRequests = (db.friendRequests || []).filter((request) => !(
    (request.fromUserId === req.user.id && request.toUserId === target.id)
    || (request.fromUserId === target.id && request.toUserId === req.user.id)
  ));
  saveData();
  res.json({ blocked: true, user: userSummary(target) });
});

app.delete("/api/users/:id/block", requireAuth, requireActiveUser, (req, res) => {
  const targetId = Number(String(req.params.id).replace(/^user-/, ""));
  db.userBlocks ||= {};
  db.userBlocks[req.user.id] = (db.userBlocks[req.user.id] || []).filter((id) => Number(id) !== targetId);
  saveData();
  res.json({ blocked: false });
});

app.post("/api/users/:id/report", requireAuth, requireActiveUser, (req, res) => {
  const targetId = Number(req.params.id);
  const target = db.users.find((user) => user.id === targetId);
  if (!target || target.id === req.user.id) return res.status(404).json({ message: "Usuario nao encontrado." });
  const allowedReasons = new Set(["assédio ou bullying", "spam", "conta falsa", "conteúdo inadequado", "outro"]);
  const reason = String(req.body.reason || "").trim().toLowerCase();
  const details = String(req.body.details || "").trim().slice(0, 1000);
  if (!allowedReasons.has(reason)) return res.status(400).json({ message: "Selecione um motivo valido para a denuncia." });
  db.userReports ||= [];
  const duplicate = db.userReports.some((report) => report.userId === req.user.id
    && report.targetUserId === target.id
    && Date.now() - new Date(report.createdAt || 0).getTime() < 24 * 60 * 60 * 1000);
  if (duplicate) return res.status(409).json({ message: "Voce ja denunciou esta conta recentemente." });
  db.userReports.push({
    id: `ur_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    userId: req.user.id,
    targetUserId: target.id,
    reason,
    details,
    createdAt: new Date().toISOString()
  });
  saveData();
  res.status(201).json({ message: "Denuncia enviada para analise." });
});

app.get("/api/users/search", requireAuth, (req, res) => {
  const query = String(req.query.q || "").trim().toLowerCase();
  const slugQuery = query.replace(/^@+/, "");
  if (query.length < 2) {
    return res.json({ users: [] });
  }

  const users = db.users
    .filter((user) => user.id !== req.user.id)
    .filter((user) =>
      user.name.toLowerCase().includes(query)
      || user.email.toLowerCase().includes(query)
      || String(user.slug || "").toLowerCase().includes(slugQuery)
    )
    .slice(0, 8)
    .map((user) => ({
      ...userSummary(user),
      status: getRelationshipStatus(req.user.id, user.id)
    }));

  res.json({ users });
});

app.get("/api/users/suggestions", requireAuth, (req, res) => {
  const users = db.users
    .filter((user) => user.id !== req.user.id)
    .map((user) => ({
      ...userSummary(user),
      status: getRelationshipStatus(req.user.id, user.id),
      mutualFriends: mutualFriendCount(req.user.id, user.id)
    }))
    .filter((user) => user.status === "none")
    .sort((a, b) =>
      (b.online ? 1 : 0) - (a.online ? 1 : 0)
      || (b.mutualFriends || 0) - (a.mutualFriends || 0)
      || a.name.localeCompare(b.name, "pt-BR")
    )
    .slice(0, 8);

  res.json({ users });
});

app.get("/api/friend-requests", requireAuth, (req, res) => {
  const incoming = db.friendRequests
    .filter((request) => request.toUserId === req.user.id && request.status === "pending")
    .map((request) => ({
      id: request.id,
      from: userSummary(db.users.find((user) => user.id === request.fromUserId)),
      mutualFriends: mutualFriendCount(req.user.id, request.fromUserId),
      createdAt: request.createdAt
    }))
    .filter((request) => request.from);

  const outgoing = db.friendRequests
    .filter((request) => request.fromUserId === req.user.id && request.status === "pending")
    .map((request) => ({
      id: request.id,
      to: userSummary(db.users.find((user) => user.id === request.toUserId)),
      mutualFriends: mutualFriendCount(req.user.id, request.toUserId),
      createdAt: request.createdAt
    }))
    .filter((request) => request.to);

  res.json({ incoming, outgoing });
});

app.post("/api/friend-requests", requireAuth, requireActiveUser, (req, res) => {
  const toUserId = Number(req.body.toUserId);
  const target = db.users.find((user) => user.id === toUserId);

  if (!target || target.id === req.user.id) {
    return res.status(404).json({ message: "Usuario nao encontrado." });
  }

  if (isUserBlockedEitherWay(req.user.id, target.id)) {
    return res.status(403).json({ message: "Esta interacao nao esta disponivel." });
  }

  const status = getRelationshipStatus(req.user.id, target.id);
  if (status === "friend") {
    return res.status(409).json({ message: "Voces ja sao amigos." });
  }
  if (status !== "none") {
    return res.status(409).json({ message: "Ja existe uma solicitacao pendente." });
  }

  db.friendRequests.push({
    id: db.nextRequestId++,
    fromUserId: req.user.id,
    toUserId: target.id,
    status: "pending",
    createdAt: new Date().toISOString()
  });
  createNotification(target.id, {
    type: "friend",
    actorId: req.user.id,
    actorName: req.user.name,
    actorAvatar: req.user.avatar,
    text: `${req.user.name} enviou um pedido de amizade.`,
    targetRoute: "friends",
    targetUserId: req.user.id,
    link: "#friends"
  });
  saveData();
  res.status(201).json({ ok: true });
});

app.patch("/api/friend-requests/:id", requireAuth, requireActiveUser, (req, res) => {
  const request = db.friendRequests.find((item) => String(item.id) === String(req.params.id));
  const action = String(req.body.action || "");

  if (!request || request.toUserId !== req.user.id || request.status !== "pending") {
    return res.status(404).json({ message: "Solicitacao nao encontrada." });
  }

  if (!["accept", "decline"].includes(action)) {
    return res.status(400).json({ message: "Acao invalida." });
  }

  request.status = action === "accept" ? "accepted" : "declined";

  if (action === "accept") {
    const fromUser = db.users.find((user) => user.id === request.fromUserId);
    const toUser = db.users.find((user) => user.id === request.toUserId);
    addRealFriend(toUser.id, fromUser);
    addRealFriend(fromUser.id, toUser);
    createNotification(fromUser.id, {
      type: "friend",
      actorId: toUser.id,
      actorName: toUser.name,
      actorAvatar: toUser.avatar,
      text: `${toUser.name} aceitou seu pedido de amizade.`,
      targetRoute: "messages",
      targetFriendId: friendIdForUser(toUser.id),
      link: "#messages"
    });
  }

  saveData();
  res.json({ ok: true });
});

app.get("/api/posts", requireAuth, (req, res) => {
  res.json({ posts: postsWithSponsoredAds(req.user.id) });
});

app.get("/api/me/saved-posts", requireAuth, (req, res) => {
  const savedPosts = (db.postSaves || [])
    .filter((save) => Number(save.userId) === Number(req.user.id))
    .map((save) => {
      const ownerEntry = Object.entries(db.posts || {}).find(([, posts]) => (posts || []).some((post) => Number(post.id) === Number(save.postId)));
      if (!ownerEntry) return null;
      const [ownerId, posts] = ownerEntry;
      const post = posts.find((item) => Number(item.id) === Number(save.postId));
      if (!post || !canViewerSeePost(req.user.id, Number(ownerId), post)) return null;
      return { ...postPayload(post, req.user.id, Number(ownerId)), savedAt: save.createdAt || null };
    })
    .filter(Boolean);
  const savedCommunityKeys = req.user.savedCommunityPosts || [];
  for (const rawKey of savedCommunityKeys) {
    const key = String(rawKey || "");
    const separator = key.lastIndexOf(":");
    if (separator < 1) continue;
    const communityId = key.slice(0, separator), postId = key.slice(separator + 1);
    const community = (db.communities || []).find((item) => String(item.id) === communityId && (item.members || []).includes(req.user.id));
    const communityPost = community?.posts?.find((item) => String(item.id) === postId);
    if (!community || !communityPost) continue;
    savedPosts.push({ ...communityPostPayload(community, communityPost, req.user.id),
      feedSource: "community", ownerId: communityPost.authorId || null, savedAt: communityPost.createdAt || null,
      isFollowing: communityPost.authorId ? isFollowing(req.user.id, communityPost.authorId) : false,
      canManage: canModerateCommunity(community, req.user.id) });
  }
  const uniqueSavedPosts = savedPosts.filter((post, index, all) => all.findIndex((item) =>
    String(item.id) === String(post.id) && String(item.communityId || "") === String(post.communityId || "")) === index)
    .sort((a, b) => new Date(b.savedAt || 0) - new Date(a.savedAt || 0));
  res.json({ posts: uniqueSavedPosts });
});

app.post("/api/posts/:id/save", requireAuth, requireActiveUser, (req, res) => {
  const postId = Number(req.params.id);
  const ownerEntry = Object.entries(db.posts || {}).find(([, posts]) => (posts || []).some((post) => Number(post.id) === postId));
  if (!Number.isSafeInteger(postId) || !ownerEntry) return res.status(404).json({ message: "Post não encontrado." });
  const [ownerKey, posts] = ownerEntry;
  const ownerId = Number(ownerKey);
  const post = posts.find((item) => Number(item.id) === postId);
  if (!canViewerSeePost(req.user.id, ownerId, post)) return res.status(404).json({ message: "Post não encontrado." });
  db.postSaves ||= [];
  const existingIndex = db.postSaves.findIndex((save) => Number(save.userId) === Number(req.user.id) && Number(save.postId) === postId);
  const saved = existingIndex < 0;
  if (saved) db.postSaves.push({ userId: Number(req.user.id), postId, createdAt: new Date().toISOString() });
  else db.postSaves.splice(existingIndex, 1);
  saveData();
  res.json({ saved, post: postPayload(post, req.user.id, ownerId) });
});

app.get("/api/feed/search", requireAuth, (req, res) => {
  res.json(searchFeedForUser(req.user.id, {
    q: req.query.q,
    type: req.query.type,
    sort: req.query.sort,
    withImage: req.query.withImage
  }));
});

app.get("/api/me/posts", requireAuth, (req, res) => {
  res.json({
    posts: (db.posts[req.user.id] || [])
      .map((post) => postPayload(post, req.user.id, req.user.id))
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
  });
});

app.get("/api/me/interactions", requireAuth, (req, res) => {
  res.json(profileInteractionsPayload(req.user.id));
});

function lobbyPartyGameForNotification(notification) {
  if (notification.type === "party") {
    return LOBBY_PARTY_GAMES.find((game) => game.name.toLowerCase() === String(notification.entityName || "").toLowerCase()) || null;
  }
  const text = String(notification.text || "").toLocaleLowerCase("pt-BR");
  const lobbyPartyAction = text.includes("tem interesse em jogar ")
    || text.includes("entrou no grupo de ")
    || (text.includes("sua participação em ") && text.includes("foi aceita"));
  if (!lobbyPartyAction) return null;
  return LOBBY_PARTY_GAMES.find((game) => text.includes(game.name.toLocaleLowerCase("pt-BR"))) || null;
}

function notificationPayload(notification) {
  const actor = notification.actorId
    ? db.users.find((user) => user.id === notification.actorId)
    : null;
  const partyGame = lobbyPartyGameForNotification(notification);
  const storeItem = notification.type === "store"
    ? STORE_ITEMS.find((item) =>
      (notification.storeItemIds || []).includes(item.id)
      || (notification.entityName && String(notification.entityName).includes(item.name))
    )
    : null;
  return {
    ...notification,
    type: partyGame ? "party" : notification.type,
    actorName: notification.actorName || actor?.name || null,
    actorAvatar: notification.actorAvatar || actor?.avatar || null,
    entityName: notification.entityName || storeItem?.name || null,
    entityAvatar: partyGame?.icon || partyGame?.banner || notification.entityAvatar || null,
    entityMedia: notification.entityMedia || (storeItem?.image ? {
      url: storeItem.image,
      type: "image",
      mimeType: "image/png"
    } : null)
  };
}

function notificationCategory(type) {
  if (type === "mention") return "mentions";
  if (["like", "comment", "follow"].includes(type)) return "interactions";
  if (type === "friend") return "friendships";
  return "system";
}

app.get("/api/notifications", requireAuth, (req, res) => {
  const filter = String(req.query.filter || "all");
  const limit = Math.min(60, Math.max(1, Number(req.query.limit || 20)));
  db.notifications[req.user.id] ||= [];
  const notifications = db.notifications[req.user.id]
    .filter((notification) => filter === "all" || notificationCategory(notification.type) === filter)
    .slice(0, limit)
    .map(notificationPayload);
  res.json({ notifications });
});

app.patch("/api/notifications/:id/read", requireAuth, requireActiveUser, (req, res) => {
  db.notifications[req.user.id] ||= [];
  const notification = db.notifications[req.user.id].find((item) => String(item.id) === String(req.params.id));
  if (!notification) {
    return res.status(404).json({ message: "Notificação não encontrada." });
  }
  notification.read = true;
  saveData();
  res.json({ notification: notificationPayload(notification) });
});

app.delete("/api/notifications/:id", requireAuth, requireActiveUser, (req, res) => {
  db.notifications[req.user.id] ||= [];
  const before = db.notifications[req.user.id].length;
  db.notifications[req.user.id] = db.notifications[req.user.id].filter((item) => String(item.id) !== String(req.params.id));
  if (db.notifications[req.user.id].length === before) {
    return res.status(404).json({ message: "Notificação não encontrada." });
  }
  saveData();
  res.json({ notifications: db.notifications[req.user.id].slice(0, 60).map(notificationPayload) });
});

const stagingReleaseManager = require("./release-manager");
app.get("/api/admin/publish/status", requireAuth, requireAdmin, requireStagingPublisher, (req, res) => {
  res.json({ deployment: stagingReleaseManager.status(), publish: stagingReleaseManager.readPublishStatus() });
});
app.post("/api/admin/publish", requireAuth, requireAdmin, requireStagingPublisher, (req, res) => {
  try {
    res.status(202).json(stagingReleaseManager.prepareAndPublish());
  } catch (error) {
    res.status(error.status || 500).json({ message: error.message || "Nao foi possivel iniciar a publicacao." });
  }
});
app.post("/api/admin/rollback", requireAuth, requireAdmin, requireStagingPublisher, (req, res) => {
  try {
    res.status(202).json(stagingReleaseManager.rollbackTo(req.body?.releaseId));
  } catch (error) {
    res.status(error.status || 500).json({ message: error.message || "Nao foi possivel iniciar a reversao." });
  }
});

const ADMIN_BACKUP_DIR = path.join(path.dirname(DATA_FILE), "backups");
function safeBackupFilename(value) {
  const filename = path.basename(String(value || ""));
  return /^lobbychat-backup-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.json\.gz$/.test(filename) ? filename : "";
}
function redactBackupData(value) {
  if (Array.isArray(value)) return value.map(redactBackupData);
  if (!value || typeof value !== "object") return value;
  const redacted = {};
  for (const [key, child] of Object.entries(value)) {
    if (["passwordHash", "sessionVersion", "resetTokenHash", "codeHash"].includes(key)) continue;
    redacted[key] = redactBackupData(child);
  }
  return redacted;
}
function collectLocalMediaReferences(value, result = new Map()) {
  if (Array.isArray(value)) {
    value.forEach((item) => collectLocalMediaReferences(item, result));
    return result;
  }
  if (!value || typeof value !== "object") return result;
  if (value.storage === "local" && value.filename) {
    const relativePath = path.posix.normalize(String(value.key || value.filename).replace(/\\/g, "/")).replace(/^\/+/, "");
    if (relativePath && !relativePath.startsWith("../")) result.set(relativePath, value.mimeType || "application/octet-stream");
  }
  Object.values(value).forEach((child) => collectLocalMediaReferences(child, result));
  return result;
}
app.get("/api/admin/backups", requireAuth, requireAdmin, (req, res) => {
  try {
    fs.mkdirSync(ADMIN_BACKUP_DIR, { recursive: true });
    const backups = fs.readdirSync(ADMIN_BACKUP_DIR)
      .map((filename) => {
        const safeName = safeBackupFilename(filename);
        if (!safeName) return null;
        const stat = fs.statSync(path.join(ADMIN_BACKUP_DIR, safeName));
        return { filename: safeName, size: stat.size, createdAt: stat.mtime.toISOString() };
      })
      .filter(Boolean)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    res.json({ backups });
  } catch (error) {
    console.error("Nao foi possivel listar backups:", error);
    res.status(500).json({ message: "Nao foi possivel listar os backups." });
  }
});
app.post("/api/admin/backups", requireAuth, requireAdmin, async (req, res) => {
  try {
    await saveDataQueue;
    let snapshotData = db;
    if (postgresAvailable) {
      const result = await pgPool.query("SELECT data FROM public.lobbychat_state WHERE id = $1", ["main"]);
      if (result.rows[0]?.data) snapshotData = result.rows[0].data;
      else throw new Error("Dados do Supabase não encontrados para backup.");
    }
    fs.mkdirSync(ADMIN_BACKUP_DIR, { recursive: true });
    const stamp = new Date().toISOString().replace(/:/g, "-");
    const filename = `lobbychat-backup-${stamp}.json.gz`;
    const includedData = redactBackupData(snapshotData);
    const localMedia = [];
    if (!R2_ENABLED) {
      for (const [key, contentType] of collectLocalMediaReferences(snapshotData)) {
        const diskPath = path.resolve(UPLOAD_DIR, key);
        if (!diskPath.startsWith(`${path.resolve(UPLOAD_DIR)}${path.sep}`) || !fs.existsSync(diskPath) || !fs.statSync(diskPath).isFile()) continue;
        localMedia.push({ key, contentType, data: fs.readFileSync(diskPath).toString("base64") });
      }
    }
    const payload = {
      format: "lobbychat-data-backup",
      schemaVersion: 1,
      createdAt: new Date().toISOString(),
      mediaStorage: R2_ENABLED ? "cloudflare-r2" : "included-local-files",
      data: includedData,
      localMedia
    };
    const checksum = crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex");
    payload.checksum = checksum;
    const compressed = zlib.gzipSync(Buffer.from(JSON.stringify(payload), "utf8"), { level: 9 });
    fs.writeFileSync(path.join(ADMIN_BACKUP_DIR, filename), compressed, { flag: "wx", mode: 0o600 });
    const backups = fs.readdirSync(ADMIN_BACKUP_DIR)
      .filter((entry) => safeBackupFilename(entry))
      .map((entry) => ({ filename: entry, mtimeMs: fs.statSync(path.join(ADMIN_BACKUP_DIR, entry)).mtimeMs }))
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    backups.slice(10).forEach((entry) => fs.unlinkSync(path.join(ADMIN_BACKUP_DIR, entry.filename)));
    res.status(201).json({
      backup: { filename, size: compressed.length, createdAt: new Date().toISOString() },
      message: R2_ENABLED
        ? "Backup dos dados criado. As mídias continuam no Cloudflare R2; proteja também esse bucket. Guarde uma cópia deste arquivo fora do servidor."
        : "Backup dos dados e mídias locais criado. Guarde uma cópia deste arquivo fora do servidor."
    });
  } catch (error) {
    console.error("Nao foi possivel criar backup:", error);
    res.status(500).json({ message: "Nao foi possivel criar o backup agora." });
  }
});
app.get("/api/admin/backups/:filename/download", requireAuth, requireAdmin, (req, res) => {
  const filename = safeBackupFilename(req.params.filename);
  if (!filename) return res.status(400).json({ message: "Nome de backup invalido." });
  const backupPath = path.join(ADMIN_BACKUP_DIR, filename);
  if (!fs.existsSync(backupPath)) return res.status(404).json({ message: "Backup nao encontrado." });
  res.download(backupPath, filename);
});
app.get("/api/admin/backups/:filename/restore-download", requireAuth, requireAdmin, (req, res) => {
  try {
    const filename = safeBackupFilename(req.params.filename);
    if (!filename) return res.status(400).json({ message: "Nome de backup invalido." });
    const backupPath = path.join(ADMIN_BACKUP_DIR, filename);
    if (!fs.existsSync(backupPath)) return res.status(404).json({ message: "Backup nao encontrado." });
    const payload = JSON.parse(zlib.gunzipSync(fs.readFileSync(backupPath)).toString("utf8"));
    const expectedChecksum = crypto.createHash("sha256").update(JSON.stringify({
      format: payload.format,
      schemaVersion: payload.schemaVersion,
      createdAt: payload.createdAt,
      mediaStorage: payload.mediaStorage,
      data: payload.data,
      localMedia: payload.localMedia
    })).digest("hex");
    if (payload.format !== "lobbychat-data-backup" || payload.schemaVersion !== 1 || payload.checksum !== expectedChecksum || !payload.data || !Array.isArray(payload.localMedia)) {
      return res.status(400).json({ message: "Backup invalido, corrompido ou nao suportado." });
    }
    const payloadText = JSON.stringify(payload);
    const download = Buffer.concat([Buffer.from("LOBBYCHAT-RESTORE-V1\n"), zlib.gzipSync(Buffer.from(payloadText, "utf8"), { level: 9 })]);
    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("Content-Disposition", `attachment; filename="${filename.replace(/\.json\.gz$/, ".restore.lcb")}"`);
    res.send(download);
  } catch (error) {
    console.error("Nao foi possivel preparar backup para restauracao:", error);
    res.status(400).json({ message: "O arquivo de backup esta corrompido ou invalido." });
  }
});
app.post("/api/admin/backups/verify", requireAuth, requireAdmin, async (req, res) => {
  try {
    const filename = safeBackupFilename(req.body?.filename);
    if (!filename) return res.status(400).json({ message: "Nome de backup invalido." });
    const backupPath = path.join(ADMIN_BACKUP_DIR, filename);
    if (!fs.existsSync(backupPath)) return res.status(404).json({ message: "Backup nao encontrado." });
    const payload = JSON.parse(zlib.gunzipSync(fs.readFileSync(backupPath)).toString("utf8"));
    if (payload.format !== "lobbychat-data-backup" || payload.schemaVersion !== 1 || !payload.data || !Array.isArray(payload.localMedia)) {
      return res.status(400).json({ message: "Formato de backup invalido ou nao suportado." });
    }
    const expectedChecksum = crypto.createHash("sha256").update(JSON.stringify({
      format: payload.format,
      schemaVersion: payload.schemaVersion,
      createdAt: payload.createdAt,
      mediaStorage: payload.mediaStorage,
      data: payload.data,
      localMedia: payload.localMedia
    })).digest("hex");
    if (payload.checksum !== expectedChecksum) return res.status(400).json({ message: "A verificacao de integridade do backup falhou." });
    res.json({ valid: true, createdAt: payload.createdAt, mediaStorage: payload.mediaStorage, mediaFiles: payload.localMedia.length });
  } catch (error) {
    console.error("Nao foi possivel verificar backup:", error);
    res.status(400).json({ message: "O arquivo de backup esta corrompido ou invalido." });
  }
});

app.get("/api/admin/dashboard", requireAuth, requireAdmin, (req, res) => {
  res.json(adminDashboardPayload(req.query.range));
});

app.get("/api/admin/users", requireAuth, requireAdmin, (req, res) => {
  const query = String(req.query.q || "");
  const status = String(req.query.status || "all");
  res.json(adminUsersPayload(query, status));
});

app.get("/api/admin/badges/beta", requireAuth, requireAdmin, (req, res) => {
  res.json(adminBetaPayload());
});

app.get("/api/admin/ads", requireAuth, requireAdmin, (req, res) => {
  res.json(adminAdsPayload());
});

app.post("/api/admin/ads", requireAuth, requireAdmin, adMediaUpload.single("media"), async (req, res) => {
  const brandName = String(req.body.brandName || "").trim();
  const title = String(req.body.title || "").trim();
  const text = String(req.body.text || "").trim();
  const link = String(req.body.link || "").trim();
  const pixKey = String(req.body.pixKey || "").trim();
  const pixReference = String(req.body.pixReference || "").trim();
  const amountValue = Number(String(req.body.amount || "0").replace(",", "."));
  const startsAtInput = String(req.body.startsAt || "").trim();
  const endsAtInput = String(req.body.endsAt || "").trim();
  const targetGames = String(req.body.targetGames || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 12);
  const targetCommunities = String(req.body.targetCommunities || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 12);

  if (!brandName || !title || !text || !pixKey || !Number.isFinite(amountValue) || amountValue <= 0) {
    return res.status(400).json({ message: "Marca, titulo, texto, chave Pix e valor sao obrigatorios." });
  }

  const startsAt = startsAtInput ? new Date(startsAtInput) : new Date();
  const endsAt = endsAtInput ? new Date(endsAtInput) : new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime()) || endsAt <= startsAt) {
    return res.status(400).json({ message: "Periodo do anuncio invalido." });
  }

  let uploadedMedia = null;
  try {
    uploadedMedia = req.file ? await saveMulterFile(req.file, {
      folder: "posts",
      prefix: `ad-${req.user.id}`
    }) : null;
  } catch (error) {
    return res.status(400).json({ message: "Não foi possível salvar a mídia do anúncio." });
  }

  const ad = normalizeAd({
    id: db.nextAdId++,
    brandName,
    title,
    text,
    link,
    pixKey,
    pixReference: pixReference || `LC-AD-${Date.now()}`,
    amountCents: Math.round(amountValue * 100),
    status: "pending",
    paymentStatus: "pending",
    targetGames,
    targetCommunities,
    image: uploadedMedia,
    createdBy: req.user.id,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    startsAt: startsAt.toISOString(),
    endsAt: endsAt.toISOString()
  });

  db.ads.unshift(ad);
  saveData();
  res.status(201).json(adminAdsPayload());
});

app.patch("/api/admin/ads/:id", requireAuth, requireAdmin, (req, res) => {
  const ad = db.ads.find((item) => String(item.id) === String(req.params.id));
  if (!ad) {
    return res.status(404).json({ message: "Anuncio nao encontrado." });
  }
  if(ad.ownerId)return res.status(400).json({message:'Gerencie este anúncio pela seção Anunciantes do admin.'});
  normalizeAd(ad);

  const status = String(req.body.status || "").trim();
  const paymentStatus = String(req.body.paymentStatus || "").trim();
  if (status) {
    if (!["draft", "pending", "active", "paused", "ended"].includes(status)) {
      return res.status(400).json({ message: "Status invalido." });
    }
    ad.status = status;
  }
  if (paymentStatus) {
    if (!["pending", "paid", "refunded"].includes(paymentStatus)) {
      return res.status(400).json({ message: "Status de pagamento invalido." });
    }
    ad.paymentStatus = paymentStatus;
    if (paymentStatus === "paid" && !ad.paidAt) ad.paidAt = new Date().toISOString();
    if (paymentStatus !== "paid") ad.paidAt = null;
  }

  ["brandName", "title", "text", "link", "pixKey", "pixReference"].forEach((field) => {
    if (Object.prototype.hasOwnProperty.call(req.body, field)) {
      ad[field] = String(req.body[field] || "").trim();
    }
  });

  if (Object.prototype.hasOwnProperty.call(req.body, "amount")) {
    const amountValue = Number(String(req.body.amount || "0").replace(",", "."));
    if (!Number.isFinite(amountValue) || amountValue <= 0) {
      return res.status(400).json({ message: "Valor invalido." });
    }
    ad.amountCents = Math.round(amountValue * 100);
  }

  ["startsAt", "endsAt"].forEach((field) => {
    if (!Object.prototype.hasOwnProperty.call(req.body, field)) return;
    const parsed = new Date(req.body[field]);
    if (Number.isNaN(parsed.getTime())) {
      ad.__invalidDateField = field;
      return;
    }
    ad[field] = parsed.toISOString();
  });
  if (ad.__invalidDateField) {
    delete ad.__invalidDateField;
    return res.status(400).json({ message: "Data do anuncio invalida." });
  }

  const startsAt = new Date(ad.startsAt || ad.createdAt);
  const endsAt = new Date(ad.endsAt);
  if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime()) || endsAt <= startsAt) {
    return res.status(400).json({ message: "Periodo do anuncio invalido." });
  }

  if (Object.prototype.hasOwnProperty.call(req.body, "targetGames")) {
    ad.targetGames = String(req.body.targetGames || "").split(",").map((item) => item.trim()).filter(Boolean).slice(0, 12);
  }
  if (Object.prototype.hasOwnProperty.call(req.body, "targetCommunities")) {
    ad.targetCommunities = String(req.body.targetCommunities || "").split(",").map((item) => item.trim()).filter(Boolean).slice(0, 12);
  }

  ad.updatedAt = new Date().toISOString();
  saveData();
  res.json(adminAdsPayload());
});

app.delete("/api/admin/ads/:id", requireAuth, requireAdmin, async (req, res) => {
  const index = db.ads.findIndex((item) => String(item.id) === String(req.params.id));
  if (index < 0) {
    return res.status(404).json({ message: "Anuncio nao encontrado." });
  }
  if(db.ads[index].ownerId)return res.status(400).json({message:'Pause este anúncio pela seção Anunciantes para preservar o histórico.'});
  const [removed] = db.ads.splice(index, 1);
  await removePostImageFile({ image: removed.image });
  saveData();
  res.json(adminAdsPayload());
});

app.patch("/api/admin/badges/beta", requireAuth, requireAdmin, (req, res) => {
  const enabled = req.body.enabled;
  const endAt = String(req.body.endAt || "").trim();
  if (typeof enabled === "boolean") {
    db.betaSettings.enabled = enabled;
  }
  if (endAt) {
    const parsed = new Date(endAt);
    if (Number.isNaN(parsed.getTime())) {
      return res.status(400).json({ message: "Data de encerramento invalida." });
    }
    db.betaSettings.endAt = parsed.toISOString();
  }
  saveData();
  res.json(adminBetaPayload());
});

app.post("/api/admin/badges/beta/grant", requireAuth, requireAdmin, (req, res) => {
  const selector = req.body.userId || req.body.user || req.body.slug || req.body.email;
  const targetUser = findUserByAdminSelector(selector);
  if (!targetUser) {
    return res.status(404).json({ message: "Usuario nao encontrado." });
  }
  const added = grantBadge(targetUser, "beta_tester");
  if (!added) {
    return res.status(400).json({ message: "Usuario ja possui esta insignia." });
  }
  createNotification(targetUser.id, {
    type: "badge",
    entityName: BADGES.beta_tester.name,
    entityAvatar: BADGES.beta_tester.icon,
    text: `Você desbloqueou o badger ${BADGES.beta_tester.name}.`,
    link: "#profile"
  });
  saveData();
  res.json({
    message: "Badger concedido.",
    beta: adminBetaPayload(),
    users: adminUsersPayload("", "all").users
  });
});

app.post("/api/admin/badges/beta/revoke", requireAuth, requireAdmin, (req, res) => {
  const selector = req.body.userId || req.body.user || req.body.slug || req.body.email;
  const targetUser = findUserByAdminSelector(selector);
  if (!targetUser) {
    return res.status(404).json({ message: "Usuario nao encontrado." });
  }
  ensureUserBadges(targetUser);
  const before = targetUser.badges.length;
  targetUser.badges = targetUser.badges.filter((badge) => badge.id !== "beta_tester");
  if (targetUser.badges.length === before) {
    return res.status(400).json({ message: "Usuario nao possui esta insignia." });
  }
  saveData();
  res.json({
    message: "Badger removido.",
    beta: adminBetaPayload(),
    users: adminUsersPayload("", "all").users
  });
});

app.patch("/api/admin/users/:id/status", requireAuth, requireAdmin, (req, res) => {
  const targetId = Number(req.params.id);
  const action = String(req.body.action || "").trim();
  const reason = String(req.body.reason || "").trim();
  const duration = String(req.body.duration || "permanent").trim().toLowerCase();
  const targetUser = db.users.find((user) => user.id === targetId);

  if (!targetUser) {
    return res.status(404).json({ message: "Usuario nao encontrado." });
  }
  if (isAdminMaster(targetUser)) {
    return res.status(400).json({ message: "Nao e permitido suspender o admin master." });
  }
  if (!["suspend", "reactivate"].includes(action)) {
    return res.status(400).json({ message: "Acao invalida." });
  }

  if (action === "suspend") {
    const now = Date.now();
    const durationToMs = {
      "24h": 24 * 60 * 60 * 1000,
      "7d": 7 * 24 * 60 * 60 * 1000,
      permanent: null
    };
    const durationMs = Object.prototype.hasOwnProperty.call(durationToMs, duration)
      ? durationToMs[duration]
      : durationToMs.permanent;
    const suspendedUntil = durationMs ? new Date(now + durationMs).toISOString() : null;
    targetUser.suspendedAt = new Date().toISOString();
    targetUser.suspendedUntil = suspendedUntil;
    targetUser.suspensionReason = reason || "Violacao das regras da comunidade.";
    pushModerationHistory(targetUser, {
      action: "suspend",
      byUserId: req.user.id,
      byUserSlug: req.user.slug,
      byUserName: req.user.name,
      reason: targetUser.suspensionReason,
      duration,
      suspendedUntil
    });
    onlineUsers.delete(targetUser.id);
    io.to(`user:${targetUser.id}`).emit("session:blocked", {
      reason: targetUser.suspensionReason
    });
  } else {
    targetUser.suspendedAt = null;
    targetUser.suspendedUntil = null;
    targetUser.suspensionReason = "";
    pushModerationHistory(targetUser, {
      action: "reactivate",
      byUserId: req.user.id,
      byUserSlug: req.user.slug,
      byUserName: req.user.name,
      reason: reason || "Conta reativada manualmente."
    });
  }

  saveData();
  res.json({
    dashboard: adminDashboardPayload(),
    users: adminUsersPayload("", "all").users
  });
});

app.post("/api/admin/users/:id/lobbypoints", requireAuth, requireAdmin, (req, res) => {
  const targetId = Number(req.params.id);
  const amount = Math.floor(Number(req.body.amount || 0));
  const targetUser = db.users.find((user) => user.id === targetId);

  if (!targetUser) {
    return res.status(404).json({ message: "Usuario nao encontrado." });
  }
  if (!Number.isFinite(amount) || amount <= 0) {
    return res.status(400).json({ message: "Informe uma quantidade valida de LobbyPoints." });
  }
  if (amount > 1000000) {
    return res.status(400).json({ message: "Quantidade muito alta para uma unica operacao." });
  }

  ensureUserEconomy(targetUser);
  targetUser.lobbyPoints = Math.max(0, Math.floor(Number(targetUser.lobbyPoints || 0)) + amount);
  recordWalletTransaction(targetUser, amount, "admin_adjustment", { adminUserId: req.user.id, adminName: req.user.name });
  const targetPublicUser = publicUser(targetUser);
  pushModerationHistory(targetUser, {
    action: "add_lobbypoints",
    byUserId: req.user.id,
    byUserSlug: req.user.slug,
    byUserName: req.user.name,
    reason: `${amount} LobbyPoints adicionados`
  });

  saveData();
  io.to(`user:${targetUser.id}`).emit("user:lobbypoints-updated", {
    lobbyPoints: targetPublicUser.lobbyPoints,
    amount,
    user: targetPublicUser
  });
  res.json({
    dashboard: adminDashboardPayload(),
    users: adminUsersPayload("", "all").users,
    user: targetPublicUser
  });
});

app.patch("/api/admin/reports/:id", requireAuth, requireAdmin, async (req, res) => {
  const action = String(req.body.action || "dismiss");
  const target = findAdminReportTarget(req.params.id);

  if (!target) {
    return res.status(404).json({ message: "Denuncia nao encontrada." });
  }

  if (action === "delete-post") {
    if (!target.post || target.postIndex < 0 || !target.posts) {
      return res.status(404).json({ message: "Post nao encontrado." });
    }
    await removePostImageFile(target.post);
    target.posts.splice(target.postIndex, 1);
  } else if (action === "delete-comment") {
    if (!target.comment || target.commentIndex < 0 || !target.comments) {
      return res.status(404).json({ message: "Comentario nao encontrado." });
    }
    target.comments.splice(target.commentIndex, 1);
  } else if (target.scopeType === "user-account") {
    if (!target.reports || target.reportIndex < 0 || !target.reports[target.reportIndex]) {
      return res.status(404).json({ message: "Denuncia nao encontrada." });
    }
    target.reports.splice(target.reportIndex, 1);
  } else {
    const reportList = target.comment?.reports || target.post?.reports;
    if (!reportList || !reportList[target.reportIndex]) {
      return res.status(404).json({ message: "Denuncia nao encontrada." });
    }
    reportList.splice(target.reportIndex, 1);
  }

  saveData();
  res.json(adminDashboardPayload());
});

app.post("/api/admin/reports/reply", requireAuth, requireAdmin, (req, res) => {
  const kind=String(req.body?.kind||""),reportId=String(req.body?.reportId||""),messageText=String(req.body?.message||"").trim();
  if(!["bug","report"].includes(kind)||!reportId)return res.status(400).json({message:"Report inválido."});
  if(!messageText||messageText.length>1500)return res.status(400).json({message:"A resposta deve ter entre 1 e 1500 caracteres."});
  let recipientId=null;
  if(kind==="bug"){
    const bug=(db.bugReports||[]).find(item=>String(item.id)===reportId);if(!bug)return res.status(404).json({message:"Bug reportado não encontrado."});recipientId=bug.userId;
  }else{
    const report=collectAdminReports().find(item=>String(item.id)===reportId);if(!report)return res.status(404).json({message:"Denúncia não encontrada."});recipientId=report.reporter?.id;
  }
  const recipient=db.users.find(user=>String(user.id)===String(recipientId));if(!recipient)return res.status(404).json({message:"Usuário que enviou o report não foi encontrado."});
  db.conversations[recipient.id]||={};db.conversations[recipient.id][LOBBYCHAT_OFFICIAL_CONVERSATION_ID]||=[];
  const message={id:`official-${crypto.randomUUID()}`,from:"LobbyChat",fromUserId:null,text:messageText,sentAt:new Date().toISOString(),readAt:null,system:true};
  db.conversations[recipient.id][LOBBYCHAT_OFFICIAL_CONVERSATION_ID].push(message);
  createNotification(recipient.id,{type:"system",actorName:"LobbyChat",text:"A equipe do LobbyChat respondeu ao seu report.",targetRoute:"messages",targetFriendId:LOBBYCHAT_OFFICIAL_CONVERSATION_ID,link:"#messages"});
  saveData();
  io.to(`user:${recipient.id}`).emit("message:new",{friendId:LOBBYCHAT_OFFICIAL_CONVERSATION_ID,message,incoming:true});
  res.status(201).json({ok:true,messageId:message.id});
});

app.post("/api/notifications/read", requireAuth, requireActiveUser, (req, res) => {
  db.notifications[req.user.id] ||= [];
  db.notifications[req.user.id].forEach((notification) => {
    notification.read = true;
  });
  saveData();
  res.json({ notifications: db.notifications[req.user.id].slice(0, 60).map(notificationPayload) });
});

app.get("/api/communities", requireAuth, (req, res) => {
  res.json(communityPayloadForUser(req.user.id));
});

app.get("/api/communities/search", requireAuth, (req, res) => {
  res.json(communitiesForUser(req.user.id, String(req.query.q || "")));
});

app.get("/api/public/communities/:id", optionalAuth, (req, res) => {
  const community = db.communities.find((item) => item.id === req.params.id);
  if (!community) {
    return res.status(404).json({ message: "Comunidade nao encontrada." });
  }

  res.json(publicCommunityPayload(community, req.viewer?.id || null));
});

app.post("/api/communities", requireAuth, requireActiveUser, (req, res) => {
  const name = String(req.body.name || "").trim();
  const game = String(req.body.game || "").trim();
  const category = String(req.body.category || game).trim();
  const description = String(req.body.description || "").trim();
  const joinMode = String(req.body.joinMode || "open").trim().toLowerCase() === "approval" ? "approval" : "open";
  const postMode = String(req.body.postMode || "members").trim().toLowerCase() === "admins" ? "admins" : "members";
  const visibility = String(req.body.visibility || "public").trim().toLowerCase() === "listed" ? "listed" : "public";
  const avatar = safeCommunityImage(req.body.avatar);
  const banner = safeCommunityImage(req.body.banner);
  const rules = String(req.body.rules || "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 8);
  const tags = String(req.body.tags || "")
    .split(",")
    .map((tag) => tag.trim())
    .filter(Boolean)
    .slice(0, 6);

  if (!name || !category || !description) {
    return res.status(400).json({ message: "Nome, categoria e descricao sao obrigatorios." });
  }

  const community = {
    id: uniqueCommunityId(name),
    name,
    game: game || category,
    category,
    description,
    tags,
    avatar,
    banner,
    visibility,
    ownerId: req.user.id,
    roles: { [req.user.id]: "owner" },
    joinMode,
    postMode,
    rules,
    pendingJoins: [],
    pinnedPostIds: [],
    mutedMembers: {},
    createdAt: new Date().toISOString(),
    memberJoinedAt: { [req.user.id]: new Date().toISOString() },
    members: [req.user.id],
    posts: [
      {
        id: db.nextCommunityPostId++,
        authorId: req.user.id,
        author: req.user.name,
        authorSlug: req.user.slug,
        authorAvatar: req.user.avatar,
        text: `${req.user.name} criou a comunidade ${name}.`,
        createdAt: new Date().toISOString(),
        likedBy: [],
        likes: 0,
        comments: [],
        reports: []
      }
    ]
  };

  db.communities.unshift(community);
  saveData();
  io.to(`user:${req.user.id}`).emit("communities:refresh");
  res.status(201).json(communityPayloadForUser(req.user.id));
});

app.post("/api/communities/:id/join", requireAuth, requireActiveUser, (req, res) => {
  const community = db.communities.find((item) => item.id === req.params.id);
  if (!community) {
    return res.status(404).json({ message: "Comunidade nao encontrada." });
  }

  if ((community.pendingJoins || []).includes(req.user.id)) {
    return res.json(communityPayloadForUser(req.user.id));
  }

  if (!community.members.includes(req.user.id)) {
    if ((community.joinMode || "open") === "approval") {
      community.pendingJoins ||= [];
      community.pendingJoins.push(req.user.id);
      if (community.ownerId) {
        createNotification(community.ownerId, {
          type: "community",
          actorId: req.user.id,
          actorName: req.user.name,
          actorAvatar: req.user.avatar,
          entityName: community.name,
          entityAvatar: community.avatar || community.photo || community.logo || null,
          text: `${req.user.name} pediu para entrar em ${community.name}.`,
          link: `/c/${community.id}`
        });
      }
      saveData();
      return res.status(202).json({
        ...communityPayloadForUser(req.user.id),
        message: "Pedido de entrada enviado."
      });
    }
    community.members.push(req.user.id);
    community.memberJoinedAt ||= {};
    community.memberJoinedAt[req.user.id] ||= new Date().toISOString();
    community.roles ||= {};
    community.roles[req.user.id] ||= "member";
    community.posts.unshift({
      id: db.nextCommunityPostId++,
      author: "LobbyChat",
      text: `${req.user.name} entrou na comunidade.`,
      createdAt: new Date().toISOString(),
      likedBy: [],
      likes: 0,
      comments: [],
      reports: []
    });
    saveData();
    io.to(`user:${req.user.id}`).emit("communities:refresh");
    io.to(`community:${community.id}`).emit("communities:refresh");
  }

  res.json(communityPayloadForUser(req.user.id));
});

app.post("/api/communities/:id/leave", requireAuth, requireActiveUser, (req, res) => {
  const community = db.communities.find((item) => item.id === req.params.id);
  if (!community) {
    return res.status(404).json({ message: "Comunidade nao encontrada." });
  }
  if (!community.members.includes(req.user.id)) {
    return res.status(400).json({ message: "Voce nao participa desta comunidade." });
  }

  community.members = community.members.filter((memberId) => memberId !== req.user.id);
  if (community.roles) {
    delete community.roles[req.user.id];
  }
  community.posts.unshift({
    id: db.nextCommunityPostId++,
    author: "LobbyChat",
    text: `${req.user.name} saiu da comunidade.`,
    createdAt: new Date().toISOString(),
    likedBy: [],
    likes: 0,
    comments: [],
    reports: []
  });
  saveData();
  io.to(`user:${req.user.id}`).emit("communities:refresh");
  io.to(`community:${community.id}`).emit("communities:refresh");
  res.json(communityPayloadForUser(req.user.id));
});

app.patch("/api/communities/:id/settings", requireAuth, requireActiveUser, (req, res) => {
  const community = db.communities.find((item) => item.id === req.params.id);
  if (!community) {
    return res.status(404).json({ message: "Comunidade nao encontrada." });
  }
  if (community.ownerId !== req.user.id) {
    return res.status(403).json({ message: "Apenas o dono pode editar configuracoes." });
  }

  const joinMode = String(req.body.joinMode || community.joinMode || "open").trim().toLowerCase();
  community.joinMode = joinMode === "approval" ? "approval" : "open";
  const postMode = String(req.body.postMode || community.postMode || "members").trim().toLowerCase();
  community.postMode = postMode === "admins" ? "admins" : "members";
  community.rules = String(req.body.rules || "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 8);
  saveData();
  res.json(publicCommunityPayload(community, req.user.id));
});

app.post("/api/communities/:id/join-requests/:userId/approve", requireAuth, requireActiveUser, (req, res) => {
  const community = db.communities.find((item) => item.id === req.params.id);
  const targetUserId = Number(req.params.userId);
  if (!community) {
    return res.status(404).json({ message: "Comunidade nao encontrada." });
  }
  if (!canModerateCommunity(community, req.user.id)) {
    return res.status(403).json({ message: "Sem permissao para aprovar pedidos." });
  }
  community.pendingJoins ||= [];
  if (!community.pendingJoins.includes(targetUserId)) {
    return res.status(404).json({ message: "Pedido nao encontrado." });
  }
  community.pendingJoins = community.pendingJoins.filter((id) => id !== targetUserId);
  if (!community.members.includes(targetUserId)) {
    community.members.push(targetUserId);
  }
  community.memberJoinedAt ||= {};
  community.memberJoinedAt[targetUserId] ||= new Date().toISOString();
  community.roles ||= {};
  community.roles[targetUserId] ||= "member";
  createNotification(targetUserId, {
    type: "community",
    actorId: req.user.id,
    actorName: req.user.name,
    actorAvatar: req.user.avatar,
    entityName: community.name,
    entityAvatar: community.avatar || community.photo || community.logo || null,
    text: `Seu pedido para entrar em ${community.name} foi aprovado.`,
    link: `/c/${community.id}`
  });
  saveData();
  io.to(`user:${targetUserId}`).emit("communities:refresh");
  res.json(publicCommunityPayload(community, req.user.id));
});

app.post("/api/communities/:id/join-requests/:userId/reject", requireAuth, requireActiveUser, (req, res) => {
  const community = db.communities.find((item) => item.id === req.params.id);
  const targetUserId = Number(req.params.userId);
  if (!community) {
    return res.status(404).json({ message: "Comunidade nao encontrada." });
  }
  if (!canModerateCommunity(community, req.user.id)) {
    return res.status(403).json({ message: "Sem permissao para recusar pedidos." });
  }
  community.pendingJoins ||= [];
  if (!community.pendingJoins.includes(targetUserId)) {
    return res.status(404).json({ message: "Pedido nao encontrado." });
  }
  community.pendingJoins = community.pendingJoins.filter((id) => id !== targetUserId);
  createNotification(targetUserId, {
    type: "community",
    actorId: req.user.id,
    actorName: req.user.name,
    text: `Seu pedido para entrar em ${community.name} foi recusado.`,
    link: `/c/${community.id}`
  });
  saveData();
  io.to(`user:${targetUserId}`).emit("communities:refresh");
  res.json(publicCommunityPayload(community, req.user.id));
});

app.patch("/api/communities/:id/members/:userId/role", requireAuth, requireActiveUser, (req, res) => {
  const community = db.communities.find((item) => item.id === req.params.id);
  const targetUserId = Number(req.params.userId);
  const role = String(req.body.role || "member").trim().toLowerCase();
  if (!community) {
    return res.status(404).json({ message: "Comunidade nao encontrada." });
  }
  if (community.ownerId !== req.user.id) {
    return res.status(403).json({ message: "Apenas o dono pode alterar cargos." });
  }
  if (community.ownerId === targetUserId) {
    return res.status(400).json({ message: "O dono sempre mantem o cargo owner." });
  }
  if (!community.members.includes(targetUserId)) {
    return res.status(404).json({ message: "Membro nao encontrado." });
  }
  if (!["member", "mod", "admin"].includes(role)) {
    return res.status(400).json({ message: "Cargo invalido." });
  }
  community.roles ||= {};
  community.roles[targetUserId] = role;
  createNotification(targetUserId, {
    type: "community",
    actorId: req.user.id,
    actorName: req.user.name,
    text: `Seu cargo em ${community.name} foi atualizado para ${role}.`,
    link: `/c/${community.id}`
  });
  saveData();
  res.json(publicCommunityPayload(community, req.user.id));
});

app.patch("/api/communities/:id/members/:userId/mute", requireAuth, requireActiveUser, (req, res) => {
  const community = db.communities.find((item) => item.id === req.params.id);
  const targetUserId = Number(req.params.userId);
  const action = String(req.body.action || "mute");
  const duration = String(req.body.duration || "24h").toLowerCase();
  if (!community) {
    return res.status(404).json({ message: "Comunidade nao encontrada." });
  }
  if (!canModerateCommunity(community, req.user.id) || !canModerateTargetMember(community, req.user.id, targetUserId)) {
    return res.status(403).json({ message: "Sem permissao para silenciar este membro." });
  }
  community.mutedMembers ||= {};
  if (action === "unmute") {
    delete community.mutedMembers[targetUserId];
    createNotification(targetUserId, {
      type: "community",
      actorId: req.user.id,
      actorName: req.user.name,
      text: `Voce foi desmutado em ${community.name}.`,
      link: `/c/${community.id}`
    });
  } else {
    const durationMs = duration === "1h" ? 60 * 60 * 1000 : duration === "7d" ? 7 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
    community.mutedMembers[targetUserId] = new Date(Date.now() + durationMs).toISOString();
    createNotification(targetUserId, {
      type: "community",
      actorId: req.user.id,
      actorName: req.user.name,
      text: `Voce foi silenciado em ${community.name}.`,
      link: `/c/${community.id}`
    });
  }
  saveData();
  io.to(`user:${targetUserId}`).emit("communities:refresh");
  res.json(publicCommunityPayload(community, req.user.id));
});

app.delete("/api/communities/:id/members/:userId", requireAuth, requireActiveUser, (req, res) => {
  const community = db.communities.find((item) => item.id === req.params.id);
  const targetUserId = Number(req.params.userId);
  if (!community) {
    return res.status(404).json({ message: "Comunidade nao encontrada." });
  }
  if (!canModerateCommunity(community, req.user.id) || !canModerateTargetMember(community, req.user.id, targetUserId)) {
    return res.status(403).json({ message: "Sem permissao para expulsar este membro." });
  }
  community.members = (community.members || []).filter((id) => id !== targetUserId);
  if (community.roles) delete community.roles[targetUserId];
  if (community.mutedMembers) delete community.mutedMembers[targetUserId];
  createNotification(targetUserId, {
    type: "community",
    actorId: req.user.id,
    actorName: req.user.name,
    text: `Voce foi removido da comunidade ${community.name}.`,
    link: "#communities"
  });
  saveData();
  io.to(`user:${targetUserId}`).emit("communities:refresh");
  res.json(publicCommunityPayload(community, req.user.id));
});

app.patch("/api/communities/:communityId/posts/:postId/pin", requireAuth, requireActiveUser, (req, res) => {
  const { community, post } = findCommunityPost(req.params.communityId, req.params.postId);
  if (!community || !post) {
    return res.status(404).json({ message: "Post da comunidade nao encontrado." });
  }
  if (!canModerateCommunity(community, req.user.id)) {
    return res.status(403).json({ message: "Sem permissao para fixar post." });
  }
  community.pinnedPostIds ||= [];
  const postId = post.id;
  if (community.pinnedPostIds.includes(postId)) {
    community.pinnedPostIds = community.pinnedPostIds.filter((id) => id !== postId);
  } else {
    community.pinnedPostIds.unshift(postId);
    community.pinnedPostIds = community.pinnedPostIds.slice(0, 3);
  }
  createNotification(post.authorId, {
    type: "community",
    actorId: req.user.id,
    actorName: req.user.name,
    text: community.pinnedPostIds.includes(postId)
      ? `Seu post foi fixado em ${community.name}.`
      : `Seu post foi desfixado em ${community.name}.`,
    link: `/c/${community.id}`
  });
  saveData();
  io.to(`community:${community.id}`).emit("communities:refresh");
  res.json(publicCommunityPayload(community, req.user.id));
});

app.post("/api/communities/:id/posts", requireAuth, requireActiveUser, (req, res) => {
  const community = db.communities.find((item) => item.id === req.params.id);
  const text = String(req.body.text || "").trim();
  const imageUrl = safeCommunityImage(req.body.image);

  if (!community) {
    return res.status(404).json({ message: "Comunidade nao encontrada." });
  }
  if (!community.members.includes(req.user.id)) {
    return res.status(403).json({ message: "Entre na comunidade para postar." });
  }
  if (isCommunityMuted(community, req.user.id)) {
    return res.status(403).json({ message: "Voce esta silenciado nesta comunidade." });
  }
  if ((community.postMode || "members") === "admins" && !canModerateCommunity(community, req.user.id)) {
    return res.status(403).json({ message: "Apenas admins e moderadores podem criar posts nesta comunidade." });
  }
  if (!text && !imageUrl) {
    return res.status(400).json({ message: "Texto do post e obrigatorio." });
  }

  const post = {
    id: db.nextCommunityPostId++,
    authorId: req.user.id,
    author: req.user.name,
    authorSlug: req.user.slug,
    authorAvatar: req.user.avatar,
    text,
    createdAt: new Date().toISOString(),
    likedBy: [],
    likes: 0,
    comments: [],
    reports: []
  };
  if (imageUrl) {
    post.image = {
      url: imageUrl,
      mimeType: "image/jpeg"
    };
  }
  community.posts.unshift(post);
  notifyMentions(req.user, text, {
    type: "community_post",
    targetRoute: "community-profile",
    targetPostId: post.id,
    targetCommunityId: community.id,
    link: `/c/${community.id}`
  });
  saveData();
  io.to(`community:${community.id}`).emit("communities:refresh");
  res.status(201).json(communityPayloadForUser(req.user.id));
});

app.post("/api/communities/:communityId/posts/:postId/like", requireAuth, requireActiveUser, (req, res) => {
  const { community, post } = findCommunityPost(req.params.communityId, req.params.postId);
  const isMember = community?.members?.some((memberId) => Number(memberId) === Number(req.user.id));
  const canViewPost = community && (community.visibility || "public") !== "private";
  if (!community || !post || (!isMember && !canViewPost)) {
    return res.status(404).json({ message: "Post da comunidade nao encontrado." });
  }
  if (isCommunityMuted(community, req.user.id)) {
    return res.status(403).json({ message: "Voce esta silenciado nesta comunidade." });
  }

  post.likedBy ||= [];
  if (post.likedBy.includes(req.user.id)) {
    post.likedBy = post.likedBy.filter((userId) => userId !== req.user.id);
  } else {
    post.likedBy.push(req.user.id);
    if (post.author !== req.user.name) {
      const owner = db.users.find((user) => user.name === post.author || user.slug === post.authorSlug);
      createNotification(owner?.id, {
        type: "like",
        actorId: req.user.id,
        actorName: req.user.name,
        text: `${req.user.name} curtiu seu post.`,
        targetRoute: "community-profile",
        targetPostId: post.id,
        targetCommunityId: community.id,
        link: "#feed"
      });
    }
  }
  post.likes = post.likedBy.length;
  saveData();
  io.to(`community:${community.id}`).emit("communities:refresh");
  res.json(communityPayloadForUser(req.user.id));
});

for(const action of ['like','report'])app.post('/api/communities/:communityId/posts/:postId/comments/:commentId/'+action,requireAuth,requireActiveUser,(req,res)=>{
 const {community,post}=findCommunityPost(req.params.communityId,req.params.postId),comment=post?.comments?.find(c=>String(c.id)===String(req.params.commentId));
 if(!community||!comment||!community.members.includes(req.user.id))return res.status(404).json({message:'Comentário não encontrado.'});
 if(isCommunityMuted(community,req.user.id))return res.status(403).json({message:'Você está silenciado nesta comunidade.'});
 normalizeComment(comment,post.author,post.createdAt);
 if(action==='like'){comment.likedBy=comment.likedBy.includes(req.user.id)?comment.likedBy.filter(id=>id!==req.user.id):[...comment.likedBy,req.user.id];comment.likes=comment.likedBy.length;}
 else{const reason=String(req.body.reason||'').trim(),details=String(req.body.details||'').trim();if(!reason||reason.length>200||details.length>2000)return res.status(400).json({message:'Informe um motivo válido para denunciar.'});if(isRecentDuplicateReport(comment.reports,req.user.id,{reason,details}))return res.json({ok:true,duplicate:true});comment.reports.push({userId:req.user.id,reason,details,createdAt:new Date().toISOString()});}
 saveData();res.json({ok:true});
});
app.post('/api/communities/:communityId/posts/:postId/save', requireAuth, requireActiveUser, (req, res) => {
  const { community, post } = findCommunityPost(req.params.communityId, req.params.postId);
  if (!community || !post || !community.members.includes(req.user.id)) {
    return res.status(404).json({ message: 'Post não encontrado.' });
  }

  const key = `${community.id}:${post.id}`;
  const current = Array.isArray(req.user.savedCommunityPosts) ? req.user.savedCommunityPosts : [];
  const saved = !current.some((item) => String(item) === key);
  req.user.savedCommunityPosts = saved
    ? [...current, key]
    : current.filter((item) => String(item) !== key);
  saveData();

  const savedPost = {
    ...communityPostPayload(community, post, req.user.id),
    saved,
    feedSource: 'community',
    ownerId: post.authorId || null,
    savedAt: saved ? (post.createdAt || new Date().toISOString()) : null,
    isFollowing: post.authorId ? isFollowing(req.user.id, post.authorId) : false,
    canManage: canModerateCommunity(community, req.user.id)
  };
  res.json({ saved, post: savedPost });
});

app.post("/api/communities/:communityId/posts/:postId/comments", requireAuth, requireActiveUser, (req, res) => {
  const { community, post } = findCommunityPost(req.params.communityId, req.params.postId);
  const text = String(req.body.text || "").trim();

  if (!community || !post || !community.members.includes(req.user.id)) {
    return res.status(404).json({ message: "Post da comunidade nao encontrado." });
  }
  if (isCommunityMuted(community, req.user.id)) {
    return res.status(403).json({ message: "Voce esta silenciado nesta comunidade." });
  }
  if (!text) {
    return res.status(400).json({ message: "Comentario vazio." });
  }

  post.comments ||= [];
  post.comments.push({
    id: db.nextCommentId++,
    authorId: req.user.id,
    author: req.user.name,
    authorSlug: req.user.slug,
    authorAvatar: req.user.avatar,
    text,
    createdAt: new Date().toISOString(),
    likedBy: [],
    likes: 0,
    reports: []
  });
  notifyMentions(req.user, text, {
    type: "community_comment",
    targetRoute: "community-profile",
    targetPostId: post.id,
    targetCommunityId: community.id,
    link: `/c/${community.id}`
  });
  saveData();
  io.to(`community:${community.id}`).emit("communities:refresh");
  res.status(201).json(communityPayloadForUser(req.user.id));
});

app.post("/api/communities/:id/forum/topics", requireAuth, requireActiveUser, (req, res) => {
  const community = db.communities.find((item) => item.id === req.params.id);
  const title = String(req.body.title || "").trim();
  const body = String(req.body.body || "").trim();
  const tag = forumTopicTag(req.body.tag);
  const media = safeForumMedia(req.body.media);

  if (!community) {
    return res.status(404).json({ message: "Comunidade nao encontrada." });
  }
  if (!community.members.includes(req.user.id)) {
    return res.status(403).json({ message: "Entre na comunidade para criar topicos." });
  }
  if (isCommunityMuted(community, req.user.id)) {
    return res.status(403).json({ message: "Voce esta silenciado nesta comunidade." });
  }
  if (!title || !body) {
    return res.status(400).json({ message: "Informe titulo e texto do topico." });
  }
  if (title.length > 90 || body.length > 4000) {
    return res.status(400).json({ message: "Topico muito longo." });
  }

  community.forumTopics ||= [];
  const topic = normalizeForumTopic({
    id: db.nextForumTopicId++,
    title,
    body,
    tag,
    media,
    authorId: req.user.id,
    author: req.user.name,
    authorSlug: req.user.slug,
    authorAvatar: req.user.avatar,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    comments: []
  }, community);
  community.forumTopics.unshift(topic);
  notifyMentions(req.user, `${title}\n${body}`, {
    type: "community_forum_topic",
    targetRoute: "community-profile",
    targetCommunityId: community.id,
    link: `/c/${community.id}`
  });
  saveData();
  io.to(`community:${community.id}`).emit("communities:refresh");
  res.status(201).json(publicCommunityPayload(community, req.user.id));
});

app.post("/api/communities/:communityId/forum/topics/:topicId/up",requireAuth,requireActiveUser,(req,res)=>{
 const community=db.communities.find(c=>c.id===req.params.communityId),topic=community?.forumTopics?.find(t=>String(t.id)===String(req.params.topicId));
 if(!community||!topic||!community.members.includes(req.user.id))return res.status(404).json({message:"Tópico não encontrado ou você não participa da comunidade."});
 if(isCommunityMuted(community,req.user.id))return res.status(403).json({message:"Você está silenciado nesta comunidade."});
 topic.upvotedBy ||= [];topic.upvotedBy=topic.upvotedBy.includes(req.user.id)?topic.upvotedBy.filter(id=>id!==req.user.id):[...topic.upvotedBy,req.user.id];saveData();io.to(`community:${community.id}`).emit("communities:refresh");res.json(publicCommunityPayload(community,req.user.id));
});

app.post("/api/communities/:communityId/forum/topics/:topicId/comments", requireAuth, requireActiveUser, (req, res) => {
  const community = db.communities.find((item) => item.id === req.params.communityId);
  const topic = community?.forumTopics?.find((item) => String(item.id) === String(req.params.topicId));
  const text = String(req.body.text || "").trim();

  if (!community || !topic || !community.members.includes(req.user.id)) {
    return res.status(404).json({ message: "Topico do forum nao encontrado." });
  }
  if (isCommunityMuted(community, req.user.id)) {
    return res.status(403).json({ message: "Voce esta silenciado nesta comunidade." });
  }
  if (!text || text.length>240) {
    return res.status(400).json({ message: "Comentario vazio." });
  }

  topic.comments ||= [];
  const parentCommentId=req.body.parentCommentId==null?null:String(req.body.parentCommentId);
  if(parentCommentId!==null&&!topic.comments.some(c=>String(c.id)===parentCommentId))return res.status(400).json({message:"O comentário respondido não pertence a este tópico."});
  topic.comments.push({
    parentCommentId,
    id: db.nextCommentId++,
    authorId: req.user.id,
    author: req.user.name,
    authorSlug: req.user.slug,
    authorAvatar: req.user.avatar,
    text,
    createdAt: new Date().toISOString(),
    likedBy: [],
    likes: 0,
    reports: []
  });
  topic.updatedAt = new Date().toISOString();
  notifyMentions(req.user, text, {
    type: "community_forum_comment",
    targetRoute: "community-profile",
    targetCommunityId: community.id,
    link: `/c/${community.id}`
  });
  saveData();
  io.to(`community:${community.id}`).emit("communities:refresh");
  res.status(201).json(publicCommunityPayload(community, req.user.id));
});

app.post("/api/communities/:communityId/forum/topics/:topicId/comments/:commentId/like", requireAuth, requireActiveUser, (req, res) => {
  const community = db.communities.find((item) => item.id === req.params.communityId);
  const topic = community?.forumTopics?.find((item) => String(item.id) === String(req.params.topicId));
  const comment = topic?.comments?.find((item) => String(item.id) === String(req.params.commentId));

  if (!community || !topic || !comment || !community.members.includes(req.user.id)) {
    return res.status(404).json({ message: "Comentario do forum nao encontrado." });
  }
  if (isCommunityMuted(community, req.user.id)) {
    return res.status(403).json({ message: "Voce esta silenciado nesta comunidade." });
  }

  comment.likedBy ||= [];
  if (comment.likedBy.includes(req.user.id)) {
    comment.likedBy = comment.likedBy.filter((userId) => userId !== req.user.id);
  } else {
    comment.likedBy.push(req.user.id);
  }
  comment.likes = comment.likedBy.length;
  topic.updatedAt = new Date().toISOString();
  saveData();
  io.to(`community:${community.id}`).emit("communities:refresh");
  res.json(publicCommunityPayload(community, req.user.id));
});

app.post("/api/communities/:communityId/posts/:postId/report", requireAuth, requireActiveUser, (req, res) => {
  const { community, post } = findCommunityPost(req.params.communityId, req.params.postId);
  const reason = String(req.body.reason || "").trim();
  const details = String(req.body.details || "").trim();

  if (!community || !post || !community.members.includes(req.user.id)) {
    return res.status(404).json({ message: "Post da comunidade nao encontrado." });
  }
  if (isCommunityMuted(community, req.user.id)) {
    return res.status(403).json({ message: "Voce esta silenciado nesta comunidade." });
  }
  if (!reason) {
    return res.status(400).json({ message: "Selecione um motivo para reportar." });
  }

  post.reports ||= [];
  if (isRecentDuplicateReport(post.reports, req.user.id, { reason, details })) {
    return res.status(200).json({ ok: true, duplicate: true });
  }
  post.reports.push({
    userId: req.user.id,
    reason,
    details,
    createdAt: new Date().toISOString()
  });
  saveData();
  res.status(201).json({ ok: true });
});

app.post("/api/posts", requireAuth, requireActiveUser, (req,res,next)=>postMediaUpload.fields([{name:"image",maxCount:10},{name:"media",maxCount:10}])(req,res,error=>error?res.status(400).json({message:"Envie até 10 mídias, com no máximo 30 MB por arquivo."}):next()), async (req, res) => {
  const files=[...(req.files?.media||[]),...(req.files?.image||[])];
  try{require("./post-media").validatePostMedia(files);}catch(error){return res.status(400).json({message:error.message});}
  const text = String(req.body.text || "").trim();
  if (!text && !files.length) {
    return res.status(400).json({ message: "Escreva algo ou envie uma midia." });
  }

  const media=[];
  try{for(const file of files)media.push(await saveMulterFile(file,{folder:"posts",prefix:`post-${req.user.id}-${crypto.randomUUID()}`}));}
  catch(error){for(const stored of media)await removeStoredMedia(stored,"posts").catch(()=>{});return res.status(400).json({message:"Não foi possível salvar as mídias."});}

  const post = {
    id: db.nextPostId++,
    author: req.user.name,
    authorSlug: req.user.slug,
    authorAvatar: req.user.avatar,
    text,
    image: media[0] || null,
    media,
    likes: 0,
    isPrivate: false,
    likedBy: [],
    repostedBy: [],
    reposts: 0,
    reports: [],
    createdAt: new Date().toISOString(),
    comments: []
  };
  db.posts[req.user.id].unshift(post);
  notifyMentions(req.user, text, {
    type: "post",
    targetRoute: "feed",
    targetPostId: post.id,
    targetOwnerId: req.user.id,
    link: "#feed"
  });
  saveData();
  emitFeedRefreshForPostOwner(req.user.id);
  res.status(201).json({ posts: postsForUser(req.user.id) });
});

app.delete("/api/posts/:id", requireAuth, requireActiveUser, async (req, res) => {
  const { posts, index, post } = findOwnPost(req.user.id, req.params.id);
  if (!post) {
    return res.status(404).json({ message: "Post nao encontrado." });
  }

  await removePostImageFile(post);
  posts.splice(index, 1);
  saveData();
  emitFeedRefreshForPostOwner(req.user.id);
  res.json({
    posts: postsForUser(req.user.id),
    ownPosts: (db.posts[req.user.id] || []).map((item) => postPayload(item, req.user.id, req.user.id))
  });
});

app.patch("/api/posts/:id/privacy", requireAuth, requireActiveUser, (req, res) => {
  const { post } = findOwnPost(req.user.id, req.params.id);
  if (!post) {
    return res.status(404).json({ message: "Post nao encontrado." });
  }

  post.isPrivate = !post.isPrivate;
  saveData();
  emitFeedRefreshForPostOwner(req.user.id);
  res.json({
    posts: postsForUser(req.user.id),
    ownPosts: (db.posts[req.user.id] || []).map((item) => postPayload(item, req.user.id, req.user.id))
  });
});

app.post("/api/posts/:id/like", requireAuth, requireActiveUser, (req, res) => {
  const { ownerId, post } = findVisiblePost(req.user.id, req.params.id);
  if (!post) {
    return res.status(404).json({ message: "Post nao encontrado." });
  }
  post.likedBy ||= [];
  if (post.likedBy.includes(req.user.id)) {
    post.likedBy = post.likedBy.filter((userId) => userId !== req.user.id);
  } else {
    post.likedBy.push(req.user.id);
    notifyPostOwner(ownerId, req.user, "like", `${req.user.name} curtiu seu post.`, post);
  }
  post.likes = post.likedBy.length;
  saveData();
  emitFeedRefreshForPostOwner(ownerId);
  res.json({
    post: postPayload(post, req.user.id, ownerId),
    posts: postsForUser(req.user.id),
    ...profileInteractionsPayload(req.user.id)
  });
});

app.post("/api/posts/:id/repost", requireAuth, requireActiveUser, (req, res) => {
  const { ownerId, post } = findVisiblePost(req.user.id, req.params.id);
  if (!post) {
    return res.status(404).json({ message: "Post nao encontrado." });
  }

  post.repostedBy ||= [];
  let reposted = false;
  if (post.repostedBy.includes(req.user.id)) {
    post.repostedBy = post.repostedBy.filter((userId) => userId !== req.user.id);
  } else {
    post.repostedBy.push(req.user.id);
    reposted = true;
    notifyPostOwner(ownerId, req.user, "repost", `${req.user.name} repostou seu post.`, post);
  }
  post.reposts = post.repostedBy.length;
  saveData();
  emitFeedRefreshForPostOwner(ownerId);
  res.json({ reposted, posts: postsForUser(req.user.id), ...profileInteractionsPayload(req.user.id) });
});

app.post("/api/posts/:id/report", requireAuth, requireActiveUser, (req, res) => {
  const { ownerId, post } = findVisiblePost(req.user.id, req.params.id);
  const reason = String(req.body.reason || "").trim();
  const details = String(req.body.details || "").trim();

  if (!post) {
    return res.status(404).json({ message: "Post nao encontrado." });
  }

  if (!reason) {
    return res.status(400).json({ message: "Selecione um motivo para reportar." });
  }

  post.reports ||= [];
  if (isRecentDuplicateReport(post.reports, req.user.id, { reason, details })) {
    return res.status(200).json({ ok: true, duplicate: true });
  }
  post.reports.push({
    userId: req.user.id,
    reason,
    details,
    createdAt: new Date().toISOString()
  });
  saveData();
  emitFeedRefreshForPostOwner(ownerId);
  res.status(201).json({ ok: true });
});

app.post("/api/bug-reports", requireAuth, requireActiveUser, bugReportUpload.single("attachment"), async (req, res) => {
  const category = String(req.body.category || "").trim();
  const priority = String(req.body.priority || "normal").trim();
  const details = String(req.body.details || "").trim();
  const page = String(req.body.page || "").trim();
  const userAgent = String(req.body.userAgent || "").trim();

  if (!category) {
    return res.status(400).json({ message: "Selecione o tipo de problema." });
  }
  if (!details && !req.file) {
    return res.status(400).json({ message: "Descreva o bug ou anexe uma imagem/video." });
  }

  db.bugReports ||= [];
  if (isRecentDuplicateReport(db.bugReports, req.user.id, { category, priority, details, page })) {
    return res.status(200).json({ ok: true, duplicate: true });
  }

  let attachment = null;
  try {
    attachment = req.file ? await saveMulterFile(req.file, {
      folder: "bug-reports",
      prefix: `bug-${req.user.id}`
    }) : null;
  } catch (error) {
    return res.status(400).json({ message: "Nao foi possivel salvar o anexo." });
  }

  const report = {
    id: db.nextBugReportId++,
    userId: req.user.id,
    userName: req.user.name,
    userSlug: req.user.slug,
    category,
    priority,
    details,
    page,
    userAgent,
    attachment,
    status: "open",
    createdAt: new Date().toISOString()
  };

  db.bugReports.unshift(report);
  saveData();
  res.status(201).json({ ok: true, report });
});

app.post("/api/posts/:id/comments", requireAuth, requireActiveUser, (req, res) => {
  const text = String(req.body.text || "").trim();
  const { ownerId, post } = findVisiblePost(req.user.id, req.params.id);

  if (!post) {
    return res.status(404).json({ message: "Post nao encontrado." });
  }

  if (!text) {
    return res.status(400).json({ message: "Comentario vazio." });
  }

  post.comments.push({
    id: db.nextCommentId++,
    authorId: req.user.id,
    author: req.user.name,
    authorSlug: req.user.slug,
    authorAvatar: req.user.avatar,
    text,
    createdAt: new Date().toISOString(),
    likedBy: [],
    likes: 0,
    reports: []
  });
  notifyMentions(req.user, text, {
    type: "comment",
    targetRoute: "feed",
    targetPostId: post.id,
    targetOwnerId: ownerId,
    link: "#feed",
    entityMedia: postNotificationMedia(post)
  });
  notifyPostOwner(ownerId, req.user, "comment", `${req.user.name} comentou no seu post.`, post);
  saveData();
  emitFeedRefreshForPostOwner(ownerId);
  res.status(201).json({ posts: postsForUser(req.user.id) });
});

app.post("/api/posts/:postId/comments/:commentId/like", requireAuth, requireActiveUser, (req, res) => {
  const { ownerId, post } = findVisiblePost(req.user.id, req.params.postId);
  const comment = post?.comments.find((item) => String(item.id) === String(req.params.commentId));

  if (!post || !comment) {
    return res.status(404).json({ message: "Comentario nao encontrado." });
  }

  normalizeComment(comment, post.author || "Jogador", post.createdAt);
  if (comment.likedBy.includes(req.user.id)) {
    comment.likedBy = comment.likedBy.filter((userId) => userId !== req.user.id);
  } else {
    comment.likedBy.push(req.user.id);
  }
  comment.likes = comment.likedBy.length;
  saveData();
  emitFeedRefreshForPostOwner(ownerId);
  res.json({ posts: postsForUser(req.user.id) });
});

app.post("/api/posts/:postId/comments/:commentId/report", requireAuth, requireActiveUser, (req, res) => {
  const { ownerId, post } = findVisiblePost(req.user.id, req.params.postId);
  const comment = post?.comments.find((item) => String(item.id) === String(req.params.commentId));
  const reason = String(req.body.reason || "").trim();
  const details = String(req.body.details || "").trim();

  if (!post || !comment) {
    return res.status(404).json({ message: "Comentario nao encontrado." });
  }
  if (!reason) {
    return res.status(400).json({ message: "Selecione um motivo para reportar." });
  }

  normalizeComment(comment, post.author || "Jogador", post.createdAt);
  comment.reports ||= [];
  if (isRecentDuplicateReport(comment.reports, req.user.id, { reason, details })) {
    return res.status(200).json({ ok: true, duplicate: true });
  }
  comment.reports.push({
    userId: req.user.id,
    reason,
    details,
    createdAt: new Date().toISOString()
  });
  saveData();
  emitFeedRefreshForPostOwner(ownerId);
  res.status(201).json({ ok: true });
});

require('./chat-preferences').registerChatPreferences(app,{getDb:()=>db,saveData,requireAuth,requireActiveUser,findFriendById});
require('./chat-message-actions').registerChatMessageActions(app,{
  getDb:()=>db,
  saveData,
  requireAuth,
  requireActiveUser,
  findFriendById,
  findPrivateGroupByConversationId,
  friendIdForUser,
  sendDirectMessage,
  io
});

app.get("/api/messages", requireAuth, (req, res) => {
  normalizeUserChats(req.user.id);
  saveData();
  const groups = Object.values(db.privateGroups || {})
    .filter((group) => (group.memberIds || []).some((id) => String(id) === String(req.user.id)))
    .map((group) => privateGroupSummary(db, group));
  const conversations = db.conversations[req.user.id] || {};
  for (const group of groups) conversations[group.id] ||= [];
  res.json({ conversations, groups });
});

registerPrivateGroupChat(app, { getDb: () => db, saveData, requireAuth, requireActiveUser, findFriendById, friendIdForUser, userSummary, chatEmojiForUser, createReplySnapshot, createNotification, io });

function rejectOfficialInboxWrite(req,res,next){if(String(req.params.friendId||"")===LOBBYCHAT_OFFICIAL_CONVERSATION_ID)return res.status(403).json({message:"Este canal oficial é somente para comunicados."});next();}

app.post("/api/message-groups/:conversationId/images", requireAuth, requireActiveUser, chatImageUpload.single("image"), async (req, res) => {
  if (!req.file) return res.status(400).json({ message: "Nenhuma imagem enviada." });
  let image;
  try { image = await saveMulterFile(req.file, { folder: "chat", prefix: `chat-${req.user.id}` }); }
  catch { return res.status(400).json({ message: "Não foi possível salvar a imagem." }); }
  const result = sendPrivateGroupMessage(db, req.user, req.params.conversationId, { text: req.body.text, image, replyToMessageId: req.body.replyToMessageId }, { saveData, createReplySnapshot, userSummary, chatEmojiForUser });
  if (!result) return res.status(404).json({ message: "Conversa em grupo não encontrada ou mensagem inválida." });
  emitPrivateGroupMessage(io, result);
  res.status(201).json({ ok: true, friendId: result.ownPayload.friendId, message: result.ownPayload.message });
});

app.post("/api/messages/:friendId", requireAuth, requireActiveUser, rejectOfficialInboxWrite, (req, res) => {
  if (isUserBlockedEitherWay(req.user.id, findUserFromFriendKey(req.params.friendId)?.id)) {
    return res.status(403).json({ message: "Esta conversa nao esta disponivel." });
  }
  const text = String(req.body.text || "").trim();

  if (!text) {
    return res.status(400).json({ message: "Mensagem vazia." });
  }

  const result = sendDirectMessage(req.user, req.params.friendId, { text, replyToMessageId: req.body.replyToMessageId });
  if (!result) {
    return res.status(404).json({ message: "Amigo nao encontrado." });
  }

  if (result.recipientUserId && result.recipientPayload) {
    io.to(`user:${result.recipientUserId}`).emit("message:new", result.recipientPayload);
  }

  res.status(201).json({
    ok: true,
    friendId: result.ownPayload.friendId,
    message: result.ownPayload.message
  });
});

app.post("/api/messages/:friendId/emoji", requireAuth, requireActiveUser, rejectOfficialInboxWrite, (req, res) => {
  if (isUserBlockedEitherWay(req.user.id, findUserFromFriendKey(req.params.friendId)?.id)) {
    return res.status(403).json({ message: "Esta conversa nao esta disponivel." });
  }
  const emoji = chatEmojiForUser(req.user, req.body.emojiId);
  if (!emoji) {
    return res.status(403).json({ message: "Compre este emoji na loja antes de usar." });
  }

  const result = sendDirectMessage(req.user, req.params.friendId, { text: "", emoji, replyToMessageId: req.body.replyToMessageId });
  if (!result) {
    return res.status(404).json({ message: "Amigo nao encontrado." });
  }

  if (result.recipientUserId && result.recipientPayload) {
    io.to(`user:${result.recipientUserId}`).emit("message:new", result.recipientPayload);
  }

  res.status(201).json({
    ok: true,
    friendId: result.ownPayload.friendId,
    message: result.ownPayload.message
  });
});

app.post("/api/messages/:friendId/read", requireAuth, requireActiveUser, (req, res) => {
  const status = markConversationAsRead(req.user.id, req.params.friendId);
  if (status?.friendUserId) {
    io.to(`user:${status.friendUserId}`).emit("message:read", {
      friendId: status.mirrorFriendId,
      readAt: status.readAt
    });
  }
  res.json({ ok: true });
});

app.post("/api/messages/:friendId/image", requireAuth, requireActiveUser, rejectOfficialInboxWrite, chatImageUpload.single("image"), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ message: "Nenhuma imagem enviada." });
  }
  let image;
  try {
    image = await saveMulterFile(req.file, {
      folder: "chat",
      prefix: `chat-${req.user.id}`
    });
  } catch (error) {
    return res.status(400).json({ message: "Não foi possível salvar a imagem." });
  }
  const result = sendDirectMessage(req.user, req.params.friendId, { text: req.body.text || "", image, replyToMessageId: req.body.replyToMessageId });
  if (!result) {
    return res.status(404).json({ message: "Amigo nao encontrado." });
  }
  if (result.recipientUserId && result.recipientPayload) {
    io.to(`user:${result.recipientUserId}`).emit("message:new", result.recipientPayload);
  }
  res.status(201).json({
    ok: true,
    friendId: result.ownPayload.friendId,
    message: result.ownPayload.message
  });
});

app.use("/api", (req, res) => {
  res.status(404).json({ message: "Rota da API nao encontrada neste servidor." });
});

app.use((error, req, res, next) => {
  console.error("Erro ao processar requisicao:", error);
  if (res.headersSent) return next(error);
  const status = Number(error.status || error.statusCode);
  if (Number.isInteger(status) && status >= 400 && status < 500) {
    return res.status(status).json({ message: error.message || "Requisicao invalida." });
  }
  res.status(500).json({ message: "Nao foi possivel concluir esta operacao. Tente novamente." });
});

app.get("*", (req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

io.use((socket, next) => {
  try {
    const token = socket.handshake.auth?.token;
    const payload = jwt.verify(String(token || ""), JWT_SECRET);
    const user = db.users.find((item) => item.id === payload.userId);
    if (!user) {
      return next(new Error("Usuario nao encontrado."));
    }
    if (payload.sessionVersion !== undefined && Number(payload.sessionVersion) !== Number(user.sessionVersion || 0)) {
      return next(new Error("Sessao expirada."));
    }
    if (isUserSuspended(user)) {
      return next(new Error("Conta suspensa."));
    }
    socket.user = user;
    next();
  } catch {
    next(new Error("Nao autorizado."));
  }
});

io.on("connection", (socket) => {
  socket.join(`user:${socket.user.id}`);
  joinCommunityRooms(socket);
  const previousCount = onlineUsers.get(socket.user.id) || 0;
  onlineUsers.set(socket.user.id, previousCount + 1);
  recentlyOnlineUsers.set(socket.user.id, Date.now());
  socket.emit("presence:snapshot", presenceSnapshotForUser(socket.user.id));
  if (previousCount === 0) {
    notifyPresence(socket.user.id, true);
  }

  socket.on("message:send", (payload, callback) => {
    if (isUserSuspended(socket.user)) {
      callback?.({ ok: false, message: "Conta suspensa." });
      return;
    }
    const friendId = String(payload?.friendId || "");
    if(friendId===LOBBYCHAT_OFFICIAL_CONVERSATION_ID){callback?.({ok:false,message:"Este canal oficial é somente para comunicados."});return;}
    const text = String(payload?.text || "").trim();
    const emoji = payload?.emojiId ? chatEmojiForUser(socket.user, payload.emojiId) : null;
    if (payload?.emojiId && !emoji) {
      callback?.({ ok: false, message: "Compre este emoji na loja antes de usar." });
      return;
    }
    if (friendId.startsWith("group-")) {
      const groupResult = sendPrivateGroupMessage(db, socket.user, friendId, { text, emoji, replyToMessageId: payload?.replyToMessageId }, { saveData, createReplySnapshot, userSummary, chatEmojiForUser });
      if (!groupResult) {
        callback?.({ ok: false, message: "Conversa em grupo inválida." });
        return;
      }
      emitPrivateGroupMessage(io, groupResult);
      callback?.({ ok: true });
      return;
    }
    if (isUserBlockedEitherWay(socket.user.id, findUserFromFriendKey(friendId)?.id)) {
      callback?.({ ok: false, message: "Esta conversa nao esta disponivel." });
      return;
    }
    const result = sendDirectMessage(socket.user, friendId, { text, emoji, replyToMessageId: payload?.replyToMessageId });

    if (!result) {
      callback?.({ ok: false, message: "Mensagem invalida." });
      return;
    }

    socket.emit("message:new", result.ownPayload);
    if (result.recipientUserId && result.recipientPayload) {
      io.to(`user:${result.recipientUserId}`).emit("message:new", result.recipientPayload);
    }

    callback?.({ ok: true });
  });

  socket.on("message:typing", (payload) => {
    const friendId = String(payload?.friendId || "");
    if (friendId.startsWith("group-")) {
      const group = findPrivateGroupByConversationId(socket.user.id, friendId);
      if (!group) return;
      for (const memberId of group.memberIds) {
        if (String(memberId) === String(socket.user.id)) continue;
        io.to(`user:${memberId}`).emit("message:typing", { friendId, typing: Boolean(payload?.typing), fromUser: userSummary(socket.user) });
      }
      return;
    }
    const friend = findFriendById(socket.user.id, friendId);
    if (!friend?.userId) return;
    io.to(`user:${friend.userId}`).emit("message:typing", {
      friendId: friendIdForUser(socket.user.id),
      typing: Boolean(payload?.typing),
      fromUser: userSummary(socket.user)
    });
  });

  socket.on("message:read", (payload) => {
    const friendId = String(payload?.friendId || "");
    const status = markConversationAsRead(socket.user.id, friendId);
    if (!status?.friendUserId) return;
    io.to(`user:${status.friendUserId}`).emit("message:read", {
      friendId: status.mirrorFriendId,
      readAt: status.readAt
    });
  });

  socket.on("communities:join-rooms", () => {
    joinCommunityRooms(socket);
  });

  socket.on("disconnect", () => {
    const currentCount = onlineUsers.get(socket.user.id) || 0;
    const nextCount = Math.max(0, currentCount - 1);
    if (nextCount === 0) {
      onlineUsers.delete(socket.user.id);
      notifyPresence(socket.user.id, false);
      return;
    }
    onlineUsers.set(socket.user.id, nextCount);
  });
});

function shutdown(signal) {
  console.log(`\n${signal} recebido. Encerrando LobbyChat...`);
  io.close();
  server.close(() => {
    saveDataQueue
      .then(() => pgPool?.end())
      .catch(() => null)
      .finally(() => {
        console.log("Servidor local encerrado.");
        process.exit(0);
      });
  });
}

process.on("SIGINT", () => shutdown("Ctrl+C"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

server.on("error", (error) => {
  if (error.code === "EADDRINUSE") {
    console.error(`A porta ${PORT} ja esta em uso. Feche o outro terminal ou encerre o processo antigo antes de rodar npm start.`);
    process.exit(1);
  }
  throw error;
});

async function startServer() {
  db = await loadRelationalUsers(await loadData());
  db = await loadRelationalGameStats(db);
  db = await loadRelationalPosts(db);
  db = await loadRelationalPostSaves(db);
  db = await loadRelationalRelationships(db);
  db = await loadRelationalChat(db);
  db = await loadRelationalNotifications(db);
  db = await loadRelationalCommunities(db);
  db = await loadRelationalEconomy(db);
  db = await loadRelationalAds(db);
  db = await loadRelationalReports(db);
  badgeAdmin.sync();
  bannerAdmin.sync();
  storeAdmin.sync();
  normalizeLoadedData();
  require('./quiz-admin-service').publicPlan(db, Date.now());
  if (relationalCommunitiesAvailable) {
    try { relationalCommunitiesSnapshot = JSON.stringify(createRelationalCommunitiesSnapshot()); }
    catch (error) { console.warn("Snapshot de comunidades inválido; preservando a última gravação relacional:", error.message); }
  }
  if (relationalEconomyAvailable) {
    try { relationalEconomySnapshot = JSON.stringify(collectEconomySnapshot(db, STORE_ITEMS, BADGES)); }
    catch (error) { console.warn("Snapshot da loja e conquistas inválido; preservando a última gravação relacional:", error.message); }
  }
  if (relationalAdsAvailable) {
    try { relationalAdsSnapshot = JSON.stringify(collectAdsSnapshot(db)); }
    catch (error) { console.warn("Snapshot de anúncios inválido; preservando a última gravação relacional:", error.message); }
  }
  if (relationalReportsAvailable) {
    try { relationalReportsSnapshot = JSON.stringify(collectReportsSnapshot(db)); }
    catch (error) { console.warn("Snapshot de denúncias inválido; preservando a última gravação relacional:", error.message); }
  }
  if (relationalPostSavesAvailable) {
    try { relationalPostSavesSnapshot = JSON.stringify(collectPostSavesSnapshot(db)); }
    catch (error) { console.warn("Snapshot de posts salvos inválido; preservando a última gravação relacional:", error.message); }
  }
  if (relationalGameStatsAvailable) {
    try { relationalGameStatsSnapshot = JSON.stringify(collectGameStatsSnapshot(db)); }
    catch (error) { console.warn("Snapshot de estatísticas por jogo inválido; preservando a última gravação relacional:", error.message); }
  }
  saveData();
  const onListening = () => {
    const host = process.env.BIND_HOST || "localhost";
    console.log(`LobbyChat rodando em http://${host}:${PORT}`);
    console.log(postgresAvailable ? "Banco principal: Supabase/Postgres." : "Banco principal: gamer-data.json local.");
    if (postgresAvailable) {
      console.log(relationalUsersAvailable ? "Usuários/perfis: tabelas relacionais ativadas." : "Usuários/perfis: compatibilidade JSON.");
      console.log(relationalPostsAvailable ? "Publicações/comentários: tabelas relacionais ativadas." : "Publicações/comentários: compatibilidade JSON.");
      console.log(relationalRelationshipsAvailable ? "Relações sociais: tabelas relacionais ativadas." : "Relações sociais: compatibilidade JSON.");
      console.log(relationalChatAvailable ? "Conversas/mensagens: tabelas relacionais ativadas." : "Conversas/mensagens: compatibilidade JSON.");
      console.log(relationalNotificationsAvailable ? "Notificações: tabelas relacionais ativadas." : "Notificações: compatibilidade JSON.");
      console.log(relationalCommunitiesAvailable ? "Comunidades/fórum: tabelas relacionais ativadas." : "Comunidades/fórum: compatibilidade JSON.");
      console.log(relationalEconomyAvailable ? "Badges/loja/saldo: tabelas relacionais ativadas." : "Badges/loja/saldo: compatibilidade JSON.");
      console.log(relationalAdsAvailable ? "Anúncios/campanhas: tabela relacional ativada." : "Anúncios/campanhas: compatibilidade JSON.");
      console.log(relationalReportsAvailable ? "Denúncias/relatos de bugs: tabelas relacionais ativadas." : "Denúncias/relatos de bugs: compatibilidade JSON.");
      console.log(relationalPostSavesAvailable ? "Posts salvos: tabela relacional ativada." : "Posts salvos: compatibilidade JSON.");
      console.log(relationalGameStatsAvailable ? "Estatísticas por jogo: tabela relacional ativada." : "Estatísticas por jogo: compatibilidade JSON.");
    }
    console.log("Pressione Ctrl+C para parar o servidor local.");
  };
  if (process.env.BIND_HOST) server.listen(PORT, process.env.BIND_HOST, onListening);
  else server.listen(PORT, onListening);
}

startServer().catch((error) => {
  console.error("Nao foi possivel iniciar o servidor:", error);
  process.exit(1);
});

