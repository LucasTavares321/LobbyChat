const API_URL = window.location.protocol === "file:" ? "http://127.0.0.1:3334" : "";
const SESSION_KEY = "gamerComCurrentSession";
const SAVED_ACCOUNTS_KEY = "gamerComSavedAccounts";
const STEAM_SYNC_KEY = "gamerComSteamLinkedAt";

const state = {
  token: getCurrentSession()?.token || null,
  user: {
    name: "Player",
    email: "",
    bio: "Entre ou crie uma conta para personalizar seu perfil.",
    avatar: "https://images.unsplash.com/photo-1542751371-adc38448a05e?auto=format&fit=crop&w=360&q=80",
    games: []
  },
  platforms: [],
  stats: [],
  friends: [],
  friendRequests: { incoming: [], outgoing: [] },
  searchResults: [],
  friendSuggestions: [],
  blockedUsers: [],
  friendsPage: { tab: "all", q: "", sort: "name", limit: 6, openMenuId: null },
  friendsPlayerSearch: { q: "" },
  posts: [],
  savedPosts: [],
  feedViewPosts: [],
  feedSearch: { q: "" },
  feedSearchResults: { users: [], communities: [], hashtags: [] },
  feedFilter: "for-you",
  feedSort: "recent",
  communities: [],
  communitySearch: { q: "" },
  suggestedCommunities: [],
  joinedCommunities: [],
  communityFeed: [],
  publicCommunity: null,
  communityForumTopicId: null,
  notifications: [],
  notificationsPage: { filter: "all", limit: 8 },
  adminDashboard: { stats: {}, recentUsers: [], reports: [] },
  adminDashboardRange: "30d",
  adminLogRange: "30d",
  adminReportsTab: "denuncias",
  adminUsers: [],
  adminBeta: { settings: { enabled: true, endAt: null }, badge: null, counters: { usersWithBadge: 0 } },
  adminAds: [],
  publicProfile: null,
  publicProfileTab: "posts",
  publicProfileBadgerCategory: "Todos",
  publicProfileBadgerPage: 0,
  selectedPublicProfileBadgerId: null,
  publicProfilePosts: [],
  publicProfileLikedPosts: [],
  publicProfileRepostedPosts: [],
  publicProfileSavedPosts: [],
  publicProfileExpandedComments: {},
  publicProfileStats: [],
  profileLikedPosts: [],
  profileRepostedPosts: [],
  profileTab: "posts",
  profileEditorVisibleLinks: [],
  profileBannerPage: 0,
  profileBadgerCategory: "Todos",
  profileBadgerPage: 0,
  selectedProfileBadgerId: null,
  profilePosts: [],
  reportingPostId: null,
  reportingPostType: "feed",
  reportingCommunityId: null,
  reportingCommentId: null,
  reportingMode: "content",
  reportSubmitting: false,
  conversations: {},
  privateGroups: [],
  unreadMessages: {},
  activeConversation: "luna",
  replyTargetMessage: null,
  typingByFriend: {},
  store: { items: [], popular: [], cart: [], category: "all", q: "" },
  sidebarMenuOpen: false,
  socket: null,
  googleSignup: null,
  settingsSessions: [],
  settingsModalMode: null
};

const routes = ["home", "profile", "public", "community-profile", "feed", "messages", "friends", "notifications", "communities", "store", "games", "admin", "settings", "steam-result", "help", "players"];
const byId = (id) => document.getElementById(id);
const PROFILE_BADGER_GRID_SLOTS = 12;

function readJsonStorage(storage, key, fallback) {
  try {
    return JSON.parse(storage.getItem(key)) || fallback;
  } catch {
    return fallback;
  }
}

function getCurrentSession() {
  return readJsonStorage(sessionStorage, SESSION_KEY, null);
}

function getSavedAccounts() {
  return readJsonStorage(localStorage, SAVED_ACCOUNTS_KEY, []);
}

function setSavedAccounts(accounts) {
  localStorage.setItem(SAVED_ACCOUNTS_KEY, JSON.stringify(accounts));
}

async function api(path, options = {}) {
  const isFormData = options.body instanceof FormData;
  let response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      ...options,
      headers: {
        ...(isFormData ? {} : { "Content-Type": "application/json" }),
        ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}),
        ...(options.headers || {})
      }
    });
  } catch {
    throw new Error("Nao foi possivel acessar o servidor da LobbyChat neste endereco. Verifique se o dominio esta apontando para o tunnel/servidor local.");
  }

  const text = await response.text().catch(() => "");
  let data = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { message: text.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim() };
    }
  }
  if (!response.ok) {
    throw new Error(data.message || "Erro ao comunicar com o servidor.");
  }
  return data;
}

function assertAuthPayload(data) {
  if (!data?.token || !data?.user?.id) {
    throw new Error("O dominio abriu o site, mas nao respondeu como servidor da LobbyChat. Verifique o tunnel ou o DNS do dominio.");
  }
}

function saveSession(token, user, remember = false) {
  state.token = token;
  state.user = user;
  sessionStorage.setItem(SESSION_KEY, JSON.stringify({ token, user }));
  syncAuthLayout();

  if (remember) {
    const accounts = getSavedAccounts().filter((account) => account.user.id !== user.id);
    accounts.unshift({ token, user, savedAt: new Date().toISOString() });
    setSavedAccounts(accounts.slice(0, 8));
    renderSavedAccounts();
  }
}

function persistCurrentSessionUser() {
  if (!state.token || !state.user?.id) return;
  sessionStorage.setItem(SESSION_KEY, JSON.stringify({ token: state.token, user: state.user }));
  const accounts = getSavedAccounts();
  const accountIndex = accounts.findIndex((account) => String(account.user?.id) === String(state.user.id));
  if (accountIndex >= 0) {
    accounts[accountIndex] = {
      ...accounts[accountIndex],
      token: state.token,
      user: state.user,
      savedAt: new Date().toISOString()
    };
    setSavedAccounts(accounts);
    renderSavedAccounts();
  }
}

function clearSession() {
  state.token = null;
  state.sidebarMenuOpen = false;
  state.socket?.disconnect();
  state.socket = null;
  sessionStorage.removeItem(SESSION_KEY);
  syncAuthLayout();
}

function syncAuthLayout() {
  document.body.classList.toggle("guest", !state.token);
  document.body.classList.toggle("authenticated", Boolean(state.token));
  document.body.classList.toggle("admin-user", Boolean(state.user?.isAdmin));
}

function showToast(message) {
  const toast = byId("toast");
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add("show");
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => toast.classList.remove("show"), 2400);
}

function setText(id, value) {
  const element = byId(id);
  if (element) element.textContent = value;
}

function renderSidebarMenu() {
  const wrap = byId("sidebarUserMenuWrap");
  const menu = byId("sidebarUserMenu");
  const button = byId("sidebarUserMoreBtn");
  const adminButton = byId("sidebarAdminMenuBtn");
  if (!wrap || !menu || !button) return;
  const isOpen = Boolean(state.sidebarMenuOpen && state.token);
  const isAdminUser = state.user?.isAdmin === true || state.user?.isAdmin === 1;
  wrap.classList.toggle("open", isOpen);
  menu.hidden = !isOpen;
  button.setAttribute("aria-expanded", isOpen ? "true" : "false");
  if (adminButton) adminButton.hidden = !isAdminUser;
}

function closeSidebarMenu() {
  if (!state.sidebarMenuOpen) return;
  state.sidebarMenuOpen = false;
  renderSidebarMenu();
}

function activateAuthTab(tab, options = {}) {
  document.querySelectorAll("[data-auth-tab]").forEach((item) => {
    item.classList.toggle("active", item.dataset.authTab === tab);
  });
  document.querySelectorAll("[data-auth-form]").forEach((form) => {
    form.classList.toggle("active", form.dataset.authForm === tab);
  });
  if (!options.keepGoogleSignup && tab !== "signup") {
    setGoogleSignup(null);
  }
}

function setGoogleSignup(payload) {
  state.googleSignup = payload;
  const emailInput = byId("signupEmail");
  const passwordLabel = byId("signupPasswordLabel");
  const confirmPasswordLabel = byId("signupConfirmPasswordLabel");
  const passwordInput = byId("signupPassword");
  const confirmPasswordInput = byId("signupConfirmPassword");
  const notice = byId("googleSignupNotice");

  document.body.classList.toggle("google-signup-pending", Boolean(payload));
  if (notice) notice.hidden = !payload;
  if (passwordLabel) passwordLabel.hidden = Boolean(payload);
  if (confirmPasswordLabel) confirmPasswordLabel.hidden = Boolean(payload);
  if (emailInput) {
    emailInput.readOnly = Boolean(payload);
    if (payload?.profile?.email) emailInput.value = payload.profile.email;
  }
  if (passwordInput && payload) passwordInput.value = "";
  if (confirmPasswordInput && payload) confirmPasswordInput.value = "";
  if (payload?.profile?.name && !byId("signupName").value.trim()) {
    byId("signupName").value = payload.profile.name;
  }
}

function resetPageScroll() {
  const targets = [
    document.scrollingElement,
    document.documentElement,
    document.body,
    document.querySelector(".content"),
    document.querySelector("[data-page].active"),
    document.querySelector("#adminPage.active .admin-main")
  ].filter(Boolean);

  targets.forEach((target) => {
    target.scrollTop = 0;
    target.scrollLeft = 0;
  });
  window.scrollTo({ top: 0, left: 0, behavior: "auto" });
}

function fillSignupBirthDateFields() {
  const daySelect = byId("signupBirthDay");
  const monthSelect = byId("signupBirthMonth");
  const yearSelect = byId("signupBirthYear");
  if (!daySelect || !monthSelect || !yearSelect || daySelect.dataset.ready) return;

  daySelect.innerHTML = `<option value="">Dia</option>${Array.from({ length: 31 }, (_, index) => {
    const value = String(index + 1).padStart(2, "0");
    return `<option value="${value}">${value}</option>`;
  }).join("")}`;
  const months = ["Mes", "Janeiro", "Fevereiro", "Marco", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
  monthSelect.innerHTML = months.map((month, index) => {
    const value = index ? String(index).padStart(2, "0") : "";
    return `<option value="${value}">${month}</option>`;
  }).join("");
  const currentYear = new Date().getFullYear();
  yearSelect.innerHTML = `<option value="">Ano</option>${Array.from({ length: 100 }, (_, index) => {
    const year = currentYear - index;
    return `<option value="${year}">${year}</option>`;
  }).join("")}`;
  daySelect.dataset.ready = "true";
}

function signupBirthDateValue() {
  const day = byId("signupBirthDay")?.value || "";
  const month = byId("signupBirthMonth")?.value || "";
  const year = byId("signupBirthYear")?.value || "";
  if (!day || !month || !year) return "";
  return `${year}-${month}-${day}`;
}

async function finishAuth(data, message, remember = true) {
  assertAuthPayload(data);
  saveSession(data.token, data.user, remember);
  const loaded = await loadAppData();
  if (!loaded) return false;
  setGoogleSignup(null);
  showToast(message);
  setRoute("feed");
  return true;
}

function setRoute(route) {
  let nextRoute = routes.includes(route) ? route : "home";
  const publicRoutes = ["home", "public", "community-profile", "steam-result"];
  if (!state.token && !publicRoutes.includes(nextRoute)) {
    nextRoute = "home";
  }
  closeSidebarMenu();
  if (nextRoute === "profile" && state.token) {
    void openOwnProfile();
    return;
  }
  document.body.classList.toggle("admin-route-active", nextRoute === "admin");
  document.body.classList.toggle("games-route-active", nextRoute === "games");
  document.querySelectorAll("[data-page]").forEach((page) => {
    page.classList.toggle("active", page.dataset.page === nextRoute);
  });
  resetPageScroll();
  requestAnimationFrame(resetPageScroll);
  document.querySelectorAll(".nav-link").forEach((link) => {
    const isOwnUnifiedProfile = nextRoute === "public" && state.publicProfile?.isSelf && link.dataset.route === "profile";
    link.classList.toggle("active", link.dataset.route === nextRoute || (nextRoute === "players" && link.dataset.route === "feed") || isOwnUnifiedProfile);
  });
  if (nextRoute === "settings" && state.token) {
    renderSettings();
    setSettingsSection(state.settingsSection||'all');
    void loadSettingsSessions();
  }
  if(nextRoute==="players"&&state.token)void window.loadPlayersPage?.();
  if (nextRoute === "games" && state.token) {
    void loadQuizPage();
  }
  if (nextRoute === "store" && state.token) {
    void loadStore();
  }
  if (window.location.hash !== `#${nextRoute}`) {
    const routePath = (window.location.pathname.startsWith("/c/") || window.location.pathname.startsWith("/u/")) &&
      !["public", "community-profile"].includes(nextRoute)
      ? `/#${nextRoute}`
      : `#${nextRoute}`;
    history.replaceState(null, "", routePath);
  }
}

function requireLogin() {
  if (state.token) return true;
  showToast("Faca login ou crie uma conta para continuar.");
  setRoute("home");
  return false;
}

function initials(name) {
  return String(name || "?")
    .split(" ")
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

function slugifyText(value) {
  return String(value || "item")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "item";
}

function avatarMarkup(entity, className) {
  if (entity.isGroup) {
    const members = entity.members || [];
    const avatars = members.slice(0, 3).filter((member) => member.avatar).map((member) => `<img src="${escapeAttr(member.avatar)}" alt="">`).join("");
    const fallback = members.length ? initials(members.map((member) => member.name).slice(0, 2).join(" ")) : "GR";
    return `<span class="${className} group-avatar-stack" aria-hidden="true">${avatars || `<span>${escapeAttr(fallback)}</span>`}</span>`;
  }
  if (entity.avatar) {
    return `<span class="${className} image-avatar"><img src="${entity.avatar}" alt=""></span>`;
  }
  return `<span class="${className}">${initials(entity.name)}</span>`;
}

function profileLink(slug, text, className = "profile-inline-link") {
  if (!slug) return text;
  return `<a class="${className}" href="/u/${slug}">${text}</a>`;
}

function timeLabel(createdAt) {
  if (!createdAt) return "agora";
  const created = new Date(createdAt.replace(" ", "T"));
  const minutes = Math.max(1, Math.round((Date.now() - created.getTime()) / 60000));
  if (Number.isNaN(minutes) || minutes < 2) return "agora";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h`;
  return `${Math.round(hours / 24)} d`;
}

function canEditDirectMessage(message, now = Date.now()) {
  if (message?.from !== "me" || !String(message.text || "").trim() || message.image?.url || message.emoji) return false;
  const sentAt = Date.parse(message.sentAt || "");
  return Number.isFinite(sentAt) && now >= sentAt && now - sentAt <= 5 * 60 * 1000;
}

function publicProfilePath(user = state.user) {
  return `/u/${user.slug || user.name.toLowerCase().replace(/\s+/g, "")}`;
}

function publicProfileUrl(user = state.user) {
  return `${window.location.origin}${publicProfilePath(user)}`;
}

function communityPath(communityId) {
  return `/c/${encodeURIComponent(communityId)}`;
}

function communityLink(community, text = community.name, className = "profile-inline-link") {
  if (!community?.id) return text;
  return `<a class="${className}" href="${communityPath(community.id)}">${text}</a>`;
}

function userGames(user = state.user) {
  return Array.isArray(user?.games) ? user.games : [];
}

function renderPostText(text = "") {
  return String(text || "")
    .split(/(\s+)/)
    .map((part) => {
      if (/^#[\p{L}\p{N}_-]+$/u.test(part)) {
        return `<span class="post-hashtag">${part}</span>`;
      }
      return part;
    })
    .join("");
}

function escapeAttr(value = "") {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function profileSlugPreview(value = "") {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
}

function profileEditorGames() {
  return String(byId("gamesInput")?.value || "")
    .split(",")
    .map((game) => game.trim())
    .filter(Boolean)
    .slice(0, 5);
}

function syncProfileEditorMeta() {
  const name = byId("nameInput")?.value || state.user?.name || "player";
  const slug = profileSlugPreview(name) || state.user?.slug || "player";
  const path = `/u/${slug}`;
  if (byId("profileSlugPreview")) byId("profileSlugPreview").value = path;
  if (byId("profileEditorPublicUrl")) byId("profileEditorPublicUrl").textContent = `${window.location.origin}${path}`;
  if (byId("profileBioCounter")) byId("profileBioCounter").textContent = `${byId("bioInput")?.value?.length || 0}/160`;
  if (byId("profileGamesCounter")) byId("profileGamesCounter").textContent = `${profileEditorGames().length}/5`;
}

function normalizeProfileBio(value = "") {
  return String(value || "").trim().slice(0, 160);
}

function renderProfileGameChips() {
  const container = byId("profileGameChips");
  if (!container) return;
  const games = profileEditorGames();
  container.innerHTML = games
    .map((game) => `<button type="button" data-profile-game-remove="${escapeAttr(game)}" aria-label="Remover ${escapeAttr(game)}">${escapeAttr(game)}<span aria-hidden="true">×</span></button>`)
    .join("");
  renderProfileGameOptions();
  syncProfileEditorMeta();
}

function setProfileEditorGames(games = []) {
  const nextGames = [...new Set(games.map((game) => String(game || "").trim()).filter(Boolean))].slice(0, 5);
  if (byId("gamesInput")) byId("gamesInput").value = nextGames.join(", ");
  renderProfileGameChips();
}

function renderProfileGameOptions() {
  const container = byId("profileGamesOptions");
  if (!container) return;
  const selected = profileEditorGames();
  const query = String(byId("profileGamesSearch")?.value || "").trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const catalog = Array.isArray(window.PROFILE_GAME_CATALOG) ? window.PROFILE_GAME_CATALOG : [];
  const available = [...new Set([...catalog, ...selected])].filter((game) => !query || game.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().includes(query));
  container.innerHTML = available.length
    ? available.map((game) => {
      const isSelected = selected.includes(game);
      const disabled = !isSelected && selected.length >= 5;
      return `<button type="button" role="option" aria-selected="${isSelected}" aria-pressed="${isSelected}" class="profile-game-option ${isSelected ? "is-selected" : ""}" data-profile-game-option="${escapeAttr(game)}" ${disabled ? "disabled" : ""}><span>${escapeAttr(game)}</span><span class="profile-game-option-check" aria-hidden="true">${isSelected ? "✓" : "+"}</span></button>`;
    }).join("")
    : '<p class="profile-games-empty">Nenhum jogo encontrado.</p>';
}

function renderProfile() {
  const games = userGames();
  state.profileEditorVisibleLinks = [];
  renderLevelPill({
    user: state.user,
    posts: state.profilePosts || [],
    stats: state.stats || [],
    pillId: "profileLevelPill",
    iconId: "profileLevelIcon",
    textId: "profileLevelText",
    xpId: "profileLevelXp"
  });
  const composerAvatar = byId("composerAvatar");
  if (composerAvatar) {
    composerAvatar.innerHTML = state.user.avatar
       ? `<img src="${state.user.avatar}" alt="">`
      : initials(state.user.name);
    composerAvatar.classList.toggle("image-avatar", Boolean(state.user.avatar));
  }
  const sidebarAvatar = byId("sidebarUserAvatar");
  if (sidebarAvatar) {
    sidebarAvatar.innerHTML = state.user.avatar
       ? `<img src="${state.user.avatar}" alt="">`
      : initials(state.user.name);
    sidebarAvatar.classList.toggle("image-avatar", Boolean(state.user.avatar));
  }
  if (byId("sidebarUserName")) {
    byId("sidebarUserName").textContent = state.user.name || "Player";
  }
  if (byId("profileMiniComposerAvatar")) {
    byId("profileMiniComposerAvatar").innerHTML = state.user.avatar
       ? `<img src="${state.user.avatar}" alt="">`
      : initials(state.user.name);
    byId("profileMiniComposerAvatar").classList.toggle("image-avatar", Boolean(state.user.avatar));
  }
  if (byId("profileAvatar")) byId("profileAvatar").src = state.user.avatar;
  const profileHero = document.querySelector("#profilePage .profile-hero");
  if (profileHero) {
    profileHero.style.setProperty("--profile-banner", state.user.banner ? `url("${state.user.banner}")` : "none");
    profileHero.classList.toggle("has-custom-banner", Boolean(state.user.banner));
  }
  const profileBannerInput = byId("profileBannerInput");
  if (profileBannerInput) profileBannerInput.value = profileBannerUrl(state.user.equippedBannerId) ? state.user.equippedBannerId : "";
  renderProfileBannerPreview();
  const editorAvatarPreview = byId("profileEditorAvatarPreview");
  if (editorAvatarPreview) editorAvatarPreview.src = state.user.avatar || "";
  if (byId("profileName")) byId("profileName").textContent = state.user.name;
  if (byId("profileHandle")) byId("profileHandle").textContent = `@${state.user.slug || state.user.name.toLowerCase().replace(/\s+/g, "")}`;
  if (byId("profileBio")) byId("profileBio").textContent = normalizeProfileBio(state.user.bio) || "Sem bio por enquanto.";
  if (byId("followerCount")) byId("followerCount").textContent = state.user.followerCount || 0;
  if (byId("profileFollowingCount")) byId("profileFollowingCount").textContent = state.friends?.length || 0;
  if (byId("profileCommunityCount")) byId("profileCommunityCount").textContent = state.joinedCommunities?.length || 0;
  if (byId("profileJoinedDate")) {
    const createdAt = state.user.createdAt ? new Date(state.user.createdAt) : null;
    byId("profileJoinedDate").textContent = createdAt && !Number.isNaN(createdAt.getTime())
       ? `Entrou em ${createdAt.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" })}`
      : "Entrou recentemente";
    if (byId("profileAboutJoined")) {
      byId("profileAboutJoined").textContent = createdAt && !Number.isNaN(createdAt.getTime())
        ? createdAt.toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: "numeric" })
        : "Recentemente";
    }
  }
  if (byId("nameInput")) byId("nameInput").value = state.user.name;
  if (byId("avatarInput")) byId("avatarInput").value = state.user.avatar;
  if (byId("bioInput")) byId("bioInput").value = normalizeProfileBio(state.user.bio);
  setProfileEditorGames(games);
  if (byId("steamLinkInput")) byId("steamLinkInput").value = profileLinkUrl(state.user, "steam");
  if (byId("psnLinkInput")) byId("psnLinkInput").value = profileLinkUrl(state.user, "playstation");
  if (byId("xboxLinkInput")) byId("xboxLinkInput").value = profileLinkUrl(state.user, "xbox");
  if (byId("discordLinkInput")) byId("discordLinkInput").value = profileLinkUrl(state.user, "discord");
  if (byId("githubLinkInput")) byId("githubLinkInput").value = profileLinkUrl(state.user, "github");
  renderProfileEditorLinks();
  syncProfileEditorMeta();
  renderProfileGameChips();
  if (byId("publicProfileLink")) byId("publicProfileLink").href = publicProfilePath();
  if (byId("profileWebsiteLink")) byId("profileWebsiteLink").href = publicProfilePath();
  if (byId("publicProfileUrl")) byId("publicProfileUrl").textContent = publicProfileUrl();
  renderProfilePanels();
}

function renderProfileEditorLinks() {
  const values = {
    steam: byId("steamLinkInput")?.value?.trim() || "",
    playstation: byId("psnLinkInput")?.value?.trim() || "",
    xbox: byId("xboxLinkInput")?.value?.trim() || "",
    discord: byId("discordLinkInput")?.value?.trim() || "",
    github: byId("githubLinkInput")?.value?.trim() || ""
  };
  const visible = new Set(
    (state.profileEditorVisibleLinks || []).concat(
      Object.entries(values)
        .filter(([, value]) => Boolean(value))
        .map(([key]) => key)
    )
  );
  document.querySelectorAll("[data-link-field]").forEach((field) => {
    field.hidden = !visible.has(field.dataset.linkField || "");
  });
}

function profileEditorPayload() {
  const selectedGames = byId("gamesInput").value
    .split(",")
    .map((game) => game.trim())
    .filter(Boolean)
    .slice(0, 5);
  return {
    name: byId("nameInput").value.trim() || state.user.name,
    avatar: byId("avatarInput").value.trim() || state.user.avatar,
    equippedBannerId: byId("profileBannerInput")?.value || "",
    bio: normalizeProfileBio(byId("bioInput").value) || normalizeProfileBio(state.user.bio),
    games: selectedGames,
    links: {
      steam: byId("steamLinkInput")?.value.trim() || "",
      playstation: byId("psnLinkInput")?.value.trim() || "",
      xbox: byId("xboxLinkInput")?.value.trim() || "",
      discord: byId("discordLinkInput")?.value.trim() || "",
      github: byId("githubLinkInput")?.value.trim() || ""
    }
  };
}

async function saveProfileEditor(options = {}) {
  if (!requireLogin()) return false;
  const data = await api("/api/me", {
    method: "PUT",
    body: JSON.stringify(profileEditorPayload())
  });
  await applySavedProfile(data.user);
  if (!options.keepEditorOpen) closeProfileEditor();
  showToast("Perfil salvo.");
  return true;
}

async function refreshCurrentUser() {
  if (!state.token) return null;
  const data = await api("/api/me");
  state.user = data.user || state.user;
  persistCurrentSessionUser();
  return state.user;
}

async function applySavedProfile(user, options = {}) {
  state.user = user || state.user;
  persistCurrentSessionUser();
  const editorOpen = !byId("profileEditorModal")?.hidden;
  const visibleEditorLinks = [...(state.profileEditorVisibleLinks || [])];
  renderAll();
  if (editorOpen) {
    state.profileEditorVisibleLinks = visibleEditorLinks;
    renderProfileEditorLinks();
  }

  const publicPageOpen = byId("publicProfilePage")?.classList.contains("active");
  const viewingSelf = publicPageOpen && (state.publicProfile?.isSelf || String(state.publicProfile?.id) === String(state.user?.id));
  if (options.reloadPublicProfile !== false && viewingSelf && state.user?.slug) {
    await loadPublicProfile(state.user.slug);
  }
}

function renderPlatforms() {
  state.platforms ||= [];
  const grid = byId("platformGrid");
  if (!grid) return;
  grid.innerHTML = state.platforms
    .map((platform) => `
      <article class="platform-card ${platform.connected ? "connected" : ""}">
        <div class="platform-top">
          <span class="platform-icon">${platform.tag}</span>
          <div>
            <strong>${platform.name}</strong>
            <div>${platform.connected ? "Conectada" : "Desconectada"}</div>
            ${platform.steamId ? `<small>SteamID: ${platform.steamId}</small>` : ""}
          </div>
        </div>
        <button type="button" data-platform="${platform.id}" ${platform.id === "steam" ? "data-steam-platform=\"true\"" : ""}>
          ${platform.id === "steam" && !platform.connected ? "Vincular Steam" : platform.connected ? "Desvincular" : "Vincular"}
        </button>
        ${platform.profileUrl ? `<a class="platform-link" href="${platform.profileUrl}" target="_blank" rel="noreferrer">Abrir perfil Steam</a>` : ""}
      </article>
    `)
    .join("");
}

async function openProfileEditor(focusId = "") {
  const modal = byId("profileEditorModal");
  if (!modal) return;
  const requestedFocus = typeof focusId === "string" ? focusId : "";
  try {
    await refreshCurrentUser();
  } catch (error) {
    showToast(error.message);
  }
  renderProfile();
  const focusPlatform = Object.entries({
    steam: "steamLinkInput",
    playstation: "psnLinkInput",
    xbox: "xboxLinkInput",
    discord: "discordLinkInput",
    github: "githubLinkInput"
  }).find(([, inputId]) => inputId === requestedFocus)?.[0];
  if (focusPlatform) {
    state.profileEditorVisibleLinks = Array.from(new Set([...(state.profileEditorVisibleLinks || []), focusPlatform]));
    renderProfileEditorLinks();
  }
  modal.hidden = false;
  const target = byId(requestedFocus) || byId("nameInput");
  window.setTimeout(() => target?.focus(), 20);
}

function closeProfileEditor() {
  const modal = byId("profileEditorModal");
  if (modal) modal.hidden = true;
}

function renderStats() {
  const games = userGames();
  state.stats ||= [];
  const totalHours = state.stats.reduce((total, item) => total + item.hours, 0);
  const totalBadges = state.user?.badges?.length || 0;
  const statCards = [
    { icon: "ðŸŽ®", label: "Horas jogadas", value: `${totalHours.toLocaleString("pt-BR")}h`, detail: "somadas nas plataformas" },
    { icon: "ðŸ†", label: "Badgers", value: totalBadges, detail: "badgers desbloqueados" },
    { icon: "ðŸ‘¥", label: "Comunidades", value: state.joinedCommunities?.length || 0, detail: "participando agora" },
    { icon: "*", label: "Reputacao", value: "4.9 / 5", detail: "perfil verificado" }
  ];

  byId("statsGrid").innerHTML = statCards
    .map((item) => `
      <article class="stat-card">
        <i aria-hidden="true">${item.icon}</i>
        <span>${item.label}</span>
        <strong>${item.value}</strong>
        <small>${item.detail}</small>
      </article>
    `)
    .join("");
  renderProfilePanels();
}

function profileGameArtwork(game) {
  const name = String(game || "").toLowerCase();
  if (name.includes("roblox")) return "https://tr.rbxcdn.com/180DAY-9f3057a5c8d85af94af3dc55a29e74de/150/150/Image/Webp/noFilter";
  if (name.includes("minecraft")) return "https://static.wikia.nocookie.net/minecraft_gamepedia/images/5/51/Grass_Block_JE7_BE6.png";
  if (name.includes("brawlhalla")) return "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/291550/header.jpg";
  if (name.includes("rocket")) return "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/252950/header.jpg";
  if (name.includes("valorant")) return "https://cmsassets.rgpub.io/sanity/images/dsfx7636/news_live/8f0df8efd5b986039cd37a4d5f3bf31b815d0c54-3840x2160.jpg";
  return "/assets/lobbychat-mascot.png";
}

function profileActivityIcon(type, entity = null) {
  if (type === "post" && entity) {
    return avatarMarkup(entity, "profile-activity-icon");
  }
  if (type === "community" && entity) {
    return communityIconMarkup(entity, "profile-activity-icon");
  }
  if (type === "friend" && entity) {
    return avatarMarkup(entity, "profile-activity-icon");
  }
  if (type === "badge" && entity) {
    return `<span class="profile-activity-icon profile-badge-activity-icon">${badgeIconMarkup(entity)}</span>`;
  }
  const icons = {
    post: "P",
    badge: "B",
    community: "ðŸ‘¥",
    friend: "+",
    profile: "âœ“"
  };
  return `<span class="profile-activity-icon">${icons[type] || "-"}</span>`;
}

function profileActivityDateValue(activity) {
  const date = activity.createdAt ? new Date(activity.createdAt) : null;
  return date && !Number.isNaN(date.getTime()) ? date.getTime() : 0;
}

function buildProfileActivities() {
  const activities = [];
  const name = state.user?.name || "Voce";

  (state.profilePosts || []).forEach((post) => {
    activities.push({
      type: "post",
      text: `${name} publicou uma postagem.`,
      detail: post.text ? `"${post.text.slice(0, 54)}${post.text.length > 54 ? "..." : ""}"` : "Novo post no perfil",
      createdAt: post.createdAt,
      entity: state.user
    });
  });

  (state.user?.badges || []).forEach((badge) => {
    activities.push({
      type: "badge",
      text: `${name} desbloqueou o badger ${badge.name}.`,
      detail: badge.description || "Novo badger desbloqueado",
      createdAt: badge.acquiredAt || badge.createdAt,
      entity: badge
    });
  });

  (state.joinedCommunities || []).forEach((community) => {
    activities.push({
      type: "community",
      text: `${name} entrou na comunidade ${community.name}.`,
      detail: community.game || `${communityCountLabel(community.membersCount)} membros`,
      createdAt: community.joinedAt || community.createdAt,
      entity: community
    });
  });

  (state.friends || [])
    .filter((friend) => friend.userId)
    .forEach((friend) => {
      activities.push({
        type: "friend",
        text: `${name} adicionou ${friend.name}.`,
        detail: friend.online ? "Online agora" : "Amigo na LobbyChat",
        createdAt: friend.createdAt,
        entity: friend
      });
    });

  if (state.user?.createdAt) {
    activities.push({
      type: "profile",
      text: `${name} criou o perfil na LobbyChat.`,
      detail: "Bem-vindo ao LobbyChat",
      createdAt: state.user.createdAt
    });
  }

  return activities
    .sort((a, b) => profileActivityDateValue(b) - profileActivityDateValue(a))
    .slice(0, 6);
}

function profileLinkUrl(user, key) {
  const links = user?.links || {};
  const direct = {
    steam: user?.steamUrl,
    discord: user?.discordUrl,
    github: user?.githubUrl,
    xbox: user?.xboxUrl,
    playstation: user?.playstationUrl || user?.psnUrl
  };
  return String(links[key] || direct[key] || "").trim();
}

function buildProfileLinks(user = state.user, platforms = state.platforms || []) {
  const platformMap = new Map((platforms || []).map((platform) => [platform.id, platform]));
  const items = [
    {
      id: "steam",
      label: "Steam",
      icon: "ST",
      status: "Perfil Steam",
      url: platformMap.get("steam")?.profileUrl || profileLinkUrl(user, "steam"),
      connected: Boolean(platformMap.get("steam")?.connected || profileLinkUrl(user, "steam"))
    },
    {
      id: "playstation",
      label: "PSN",
      icon: "PS",
      status: "PlayStation Network",
      url: platformMap.get("playstation")?.profileUrl || profileLinkUrl(user, "playstation"),
      connected: Boolean(platformMap.get("playstation")?.connected || profileLinkUrl(user, "playstation"))
    },
    {
      id: "xbox",
      label: "Xbox Account",
      icon: "XB",
      status: "Xbox conectado",
      url: platformMap.get("xbox")?.profileUrl || profileLinkUrl(user, "xbox"),
      connected: Boolean(platformMap.get("xbox")?.connected || profileLinkUrl(user, "xbox"))
    },
    {
      id: "discord",
      label: "Discord",
      icon: "DC",
      status: "Discord conectado",
      url: profileLinkUrl(user, "discord"),
      connected: Boolean(user?.authProviders?.discord || profileLinkUrl(user, "discord"))
    },
    {
      id: "github",
      label: "GitHub",
      icon: "GH",
      status: "Repositorio publico",
      url: profileLinkUrl(user, "github"),
      connected: Boolean(profileLinkUrl(user, "github"))
    }
  ];
  return items.filter((item) => item.connected);
}

function profilePlatformIcon(platformId) {
  const assets = {
    steam: "/assets/steam-logo-reference.png",
    playstation: "/assets/platform-icons/playstation.svg",
    xbox: "/assets/platform-icons/xbox.svg",
    discord: "/assets/platform-icons/discord.svg",
    github: "/assets/platform-icons/github.svg"
  };
  const src = assets[platformId];
  return src ? `<img src="${src}" alt="">` : "";
}

function renderProfileLinks(containerId, user, platforms, options = {}) {
  const container = byId(containerId);
  if (!container) return;
  const links = buildProfileLinks(user, platforms);
  if (!links.length) {
    container.innerHTML = `<div class="empty-state profile-links-empty">${options.publicView ? "Nenhum link conectado neste perfil." : "Nenhum link conectado ainda."}</div>`;
    return;
  }

  container.innerHTML = links.map((item) => {
    const content = `
      <span class="profile-link-icon profile-link-${item.id}" aria-hidden="true">${profilePlatformIcon(item.id)}</span>
      <div>
        <strong>${item.label}</strong>
        <small>${item.url ? "Abrir link conectado" : item.status}</small>
      </div>
      ${item.url ? `<span class="profile-link-arrow" aria-hidden="true">↗</span>` : `<span class="profile-link-state">Conectado</span>`}
    `;
    return item.url
      ? `<a class="profile-link-row" href="${escapeAttr(item.url)}" target="_blank" rel="noreferrer">${content}</a>`
      : `<article class="profile-link-row is-connected">${content}</article>`;
  }).join("");
}

function renderProfilePanels() {
  const games = userGames();
  const gamesList = byId("profileGamesList");
  if (gamesList) {
    gamesList.innerHTML = games.length
      ? games.slice(0, 4).map((game, index) => {
        const stat = (state.stats || []).find((item) => String(item.game || "").toLowerCase() === String(game).toLowerCase());
        const hours = stat?.hours ?? Math.max(80, 320 - index * 70);
        return `
          <article class="profile-game-row">
            <img src="${profileGameArtwork(game)}" alt="">
            <div>
              <strong>${game}</strong>
              <span>${hours}h jogadas</span>
            </div>
          </article>
        `;
      }).join("")
      : `<div class="empty-state">Adicione seus jogos favoritos.</div>`;
  }

  const activityList = byId("profileActivityList");
  if (activityList) {
    const activities = buildProfileActivities();
    activityList.innerHTML = activities.length
      ? activities
      .map((item) => `
        <article class="profile-activity-row">
          ${profileActivityIcon(item.type, item.entity)}
          <div>
            <strong>${item.text}</strong>
            <span>${item.detail || ""}${item.createdAt ? ` - ha ${timeLabel(item.createdAt)}` : ""}</span>
          </div>
        </article>
      `).join("")
      : `<div class="empty-state">Sem atividades recentes por enquanto.</div>`;
  }

  const favoriteCommunities = byId("profileFavoriteCommunities");
  if (favoriteCommunities) {
    const communities = [...(state.joinedCommunities || []), ...(state.suggestedCommunities || [])].slice(0, 5);
    favoriteCommunities.innerHTML = communities.length
      ? communities.map((community) => `
        <article class="profile-community-row">
          ${communityIconMarkup(community, "profile-community-icon")}
          <div>
            <strong>${community.name}</strong>
            <span>${communityCountLabel(community.membersCount)} membros</span>
          </div>
          <button type="button" aria-label="Favoritar">*</button>
        </article>
      `).join("")
      : `<div class="empty-state">Entre em comunidades para ve-las aqui.</div>`;
  }

  renderProfileLinks("profileLinksGrid", state.user, state.platforms);
}

function formatBadgeDate(isoDate) {
  if (!isoDate) return "data nao informada";
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return "data nao informada";
  return date.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" });
}

function formatDateTimeLocalValue(isoDate) {
  if (!isoDate) return "";
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return "";
  const offsetMs = date.getTimezoneOffset() * 60 * 1000;
  const local = new Date(date.getTime() - offsetMs);
  return local.toISOString().slice(0, 16);
}

function formatCurrency(cents = 0) {
  return (Number(cents || 0) / 100).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL"
  });
}

function badgeIconMarkup(badge) {
  const icon = String(badge?.icon || "").trim();
  if (icon && /^\/.+\.(png|jpe?g|webp|gif|svg)$/i.test(icon)) {
    return `<img class="badge-icon-image" src="${icon}" alt="${badge?.name || "Badger"}">`;
  }
  return icon || "*";
}

function renderBadges(containerId, badges = []) {
  const container = byId(containerId);
  if (!container) return;
  if (!badges.length) {
    container.innerHTML = `<div class="empty-state badge-empty-state">Nenhum badger desbloqueado ainda.</div>`;
    return;
  }
  container.innerHTML = badges.map((badge) => {
    const title = `${badge.name}\n${badge.description || "Badger especial."}\nDesbloqueado em: ${formatBadgeDate(badge.acquiredAt)}`;
    return `
      <article class="badge-card badge-earned" title="${title}" data-tooltip="${title.replace(/"/g, "&quot;")}">
        <span>${badgeIconMarkup(badge)}</span>
        <strong>${badge.name}</strong>
        <small>Desbloqueado em ${formatBadgeDate(badge.acquiredAt)}</small>
      </article>
    `;
  }).join("");
}

const PROFILE_BADGER_CATALOG = [
  {
    id: "beta_tester",
    category: "Conta",
    icon: "/assets/badges/beta-tester-store-v1.png",
    name: "Beta Tester",
    description: "Badger gratuito para quem quer apoiar a fase beta da LobbyChat.",
    goal: 1,
    progress: () => (state.user?.badges || []).some((badge) => badge.id === "beta_tester") ? 1 : 0
  },
  {
    id: "first_post",
    category: "Social",
    icon: "/assets/badges/first-post-uniform-v4.png",
    name: "Primeiro Post",
    description: "Publique seu primeiro post no feed.",
    goal: 1,
    progress: () => (state.profilePosts || []).length
  },
  {
    id: "squad_builder",
    category: "Social",
    icon: "/assets/badges/social-uniform-v4.png",
    name: "Social",
    description: "Adicione 5 amigos para montar seu primeiro squad.",
    goal: 5,
    progress: () => (state.friends || []).filter((friend) => friend.userId || friend.id).length
  },
  {
    id: "community_member",
    category: "Comunidades",
    icon: "CM",
    name: "Membro de Comunidade",
    description: "Entre em 3 comunidades diferentes.",
    goal: 3,
    progress: () => (state.joinedCommunities || []).length
  },
  {
    id: "dm_starter",
    category: "Mensagens",
    icon: "DM",
    name: "Primeira DM",
    description: "Envie 10 mensagens privadas para amigos.",
    goal: 10,
    progress: () => Object.values(state.conversations || {})
      .reduce((total, messages) => total + (messages || []).filter((message) => message.from === "me").length, 0)
  },
  {
    id: "library_active",
    category: "Perfil",
    icon: "GG",
    name: "Biblioteca Ativa",
    description: "Adicione 5 jogos favoritos ao perfil.",
    goal: 5,
    progress: () => userGames().length
  },
  {
    id: "profile_complete",
    category: "Perfil",
    icon: "OK",
    name: "Perfil Completo",
    description: "Personalize foto, bio e lista de jogos favoritos.",
    goal: 3,
    progress: () => {
      let total = 0;
      if (state.user?.avatar) total += 1;
      if (normalizeProfileBio(state.user?.bio).length > 12) total += 1;
      if (userGames().length > 0) total += 1;
      return total;
    }
  }
];

function profileBadgerCollection(options = {}) {
  const user = options.user || state.user || {};
  const posts = options.posts || state.profilePosts || [];
  const stats = options.stats || state.stats || [];
  const earnedBadgers = user.badges || [];
  const earnedMap = new Map(earnedBadgers.map((badge) => [badge.id || slugifyText(badge.name), badge]));
  const catalogBadgers = PROFILE_BADGER_CATALOG.map((badger) => {
    const earned = earnedMap.get(badger.id);
    const goal = Math.max(1, Number(badger.goal || 1));
    const publicProgress = {
      beta_tester: earned ? 1 : 0,
      first_post: posts.length,
      squad_builder: user.friendCount || user.friendsCount || 0,
      community_member: user.communityCount || (user.communities || user.joinedCommunities || []).length || 0,
      dm_starter: earned ? goal : 0,
      library_active: userGames(user).length,
      profile_complete: [
        user.avatar,
        normalizeProfileBio(user.bio).length > 12,
        userGames(user).length > 0
      ].filter(Boolean).length
    };
    const rawProgress = options.publicView
      ? publicProgress[badger.id]
      : badger.progress?.();
    const progress = Math.min(goal, Math.max(0, Number(rawProgress || 0)));
    return {
      ...badger,
      ...(earned || {}),
      category: earned?.category || badger.category,
      icon: earned?.icon || badger.icon,
      description: earned?.description || badger.description,
      acquiredAt: earned?.acquiredAt || earned?.createdAt || null,
      progress,
      goal,
      earned: Boolean(earned) || progress >= goal
    };
  });
  const customEarned = earnedBadgers
    .filter((badge) => !PROFILE_BADGER_CATALOG.some((item) => item.id === (badge.id || slugifyText(badge.name))))
    .map((badge) => ({
      id: badge.id || slugifyText(badge.name),
      category: badge.category || "Especiais",
      icon: badge.icon || "BD",
      name: badge.name,
      description: badge.description || "Badger especial desbloqueado.",
      acquiredAt: badge.acquiredAt || badge.createdAt,
      progress: 1,
      goal: 1,
      earned: true
    }));
  return [...catalogBadgers, ...customEarned].filter((badge) => badge.earned);
}

function levelXpForNext(level) {
  if (level < 5) return 300;
  if (level < 10) return 500;
  return 1000;
}

function levelTheme(level) {
  if (level >= 90) return "legend";
  if (level >= 80) return "rose";
  if (level >= 70) return "magenta";
  if (level >= 60) return "violet";
  if (level >= 50) return "blue";
  if (level >= 40) return "green";
  if (level >= 30) return "gold";
  if (level >= 20) return "orange";
  if (level >= 10) return "red";
  return "neutral";
}

function buildLevelState(options = {}) {
  const badges = profileBadgerCollection(options).filter((badge) => badge.earned);
  const xp = badges.length * 100;
  let level = 1;
  let spentXp = 0;
  let required = levelXpForNext(level);
  while (xp >= spentXp + required) {
    spentXp += required;
    level += 1;
    required = levelXpForNext(level);
  }
  return {
    level,
    xp,
    xpIntoLevel: xp - spentXp,
    xpForNext: required,
    earnedBadges: badges.length,
    theme: levelTheme(level)
  };
}

function renderLevelPill(options = {}) {
  const level = buildLevelState(options);
  const iconId = options.iconId;
  const pillId = options.pillId;
  const textId = options.textId;
  const xpId = options.xpId;
  const icon = byId(iconId);
  const pill = byId(pillId);
  if (icon) icon.textContent = String(level.level);
  if (pill) {
    pill.dataset.levelTheme = level.theme;
    pill.setAttribute('aria-label', `Nível ${level.level}. Ver progressão de XP`);
    pill.onclick = () => openLevelProgress(options);
  }
  setText(textId, `Nível ${level.level}`);
  setText(xpId, `${level.xpIntoLevel}/${level.xpForNext} XP`);
  return level;
}

function renderProfileBadgers(options = {}) {
  const container = byId(options.containerId || "profileRecentPosts");
  if (!container) return;
  const allBadgers = profileBadgerCollection(options);
  const categories = ["Todos", ...Array.from(new Set(allBadgers.map((badge) => badge.category)))];
  const categoryKey = options.categoryKey || "profileBadgerCategory";
  const pageKey = options.pageKey || "profileBadgerPage";
  const selectedKey = options.selectedKey || "selectedProfileBadgerId";
  const categoryAttr = options.categoryAttr || "data-profile-badger-category";
  const pageAttr = options.pageAttr || "data-profile-badger-page";
  const badgeAttr = options.badgeAttr || "data-profile-badger-id";
  const activeCategory = categories.includes(state[categoryKey]) ? state[categoryKey] : "Todos";
  state[categoryKey] = activeCategory;
  const filtered = activeCategory === "Todos"
    ? allBadgers
    : allBadgers.filter((badge) => badge.category === activeCategory);
  const pageCount = Math.max(1, Math.ceil(filtered.length / PROFILE_BADGER_GRID_SLOTS));
  const activePage = Math.max(0, Math.min(pageCount - 1, Number(state[pageKey]) || 0));
  state[pageKey] = activePage;
  const pageStart = activePage * PROFILE_BADGER_GRID_SLOTS;
  const visibleBadgers = filtered.slice(pageStart, pageStart + PROFILE_BADGER_GRID_SLOTS);
  const gridSlots = Array.from({ length: PROFILE_BADGER_GRID_SLOTS }, (_, index) => visibleBadgers[index] || null);
  const selected = filtered.find((badge) => badge.id === state[selectedKey]) || filtered[0] || allBadgers[0];
  state[selectedKey] = selected?.id || null;
  const earnedCount = allBadgers.filter((badge) => badge.earned).length;
  const selectedPercent = selected ? Math.round((selected.progress / selected.goal) * 100) : 0;

  container.classList.remove("profile-media-grid");
  container.innerHTML = `
    <section class="profile-badgers-collection">
      <header class="profile-badgers-head">
        <div>
          <span>Colecao de Badgers</span>
          <strong>${earnedCount} de ${allBadgers.length} desbloqueados</strong>
        </div>
      </header>

      <div class="profile-badger-categories" role="tablist" aria-label="Categorias de badgers">
        ${categories.map((category) => `
          <button class="${category === activeCategory ? "active" : ""}" type="button" ${categoryAttr}="${escapeAttr(category)}">
            ${category}
          </button>
        `).join("")}
      </div>

      <div class="profile-badger-shelf">
        ${gridSlots.map((badge) => badge ? `
          <button class="profile-badger-slot profile-badger-tile ${badge.earned ? "earned" : "locked"} ${selected?.id === badge.id ? "active" : ""}" type="button" ${badgeAttr}="${escapeAttr(badge.id)}" aria-label="${escapeAttr(badge.name)}">
            ${badgeIconMarkup(badge)}
            <strong>${badge.name}</strong>
          </button>
        ` : `
          <div class="profile-badger-slot empty" aria-label="Slot vazio"></div>
        `).join("")}
      </div>

      <footer class="profile-badger-pages" aria-label="Paginas de badgers">
        <button type="button" ${pageAttr}="prev" ${activePage <= 0 ? "disabled" : ""} aria-label="Pagina anterior">&lsaquo;</button>
        <span>${activePage + 1} / ${pageCount}</span>
        <button type="button" ${pageAttr}="next" ${activePage >= pageCount - 1 ? "disabled" : ""} aria-label="Proxima pagina">&rsaquo;</button>
      </footer>

      ${selected ? `
        <article class="profile-badger-detail ${selected.earned ? "earned" : "locked"}">
          <div class="profile-badger-detail-icon">${badgeIconMarkup(selected)}</div>
          <div class="profile-badger-detail-copy">
            <span>${selected.category}</span>
            <h3>${selected.name}</h3>
            <p>${selected.description}</p>
            <strong>${selected.earned ? `Desbloqueado em ${formatBadgeDate(selected.acquiredAt || new Date().toISOString())}` : `Faltam ${Math.max(0, selected.goal - selected.progress)} para conquistar`}</strong>
          </div>
          <div class="profile-badger-progress" aria-label="Progresso ${selected.progress} de ${selected.goal}">
            <span style="--badger-progress:${Math.max(0, Math.min(100, selectedPercent))}%"></span>
          </div>
        </article>
      ` : `<div class="empty-state">Nenhum badger disponivel por enquanto.</div>`}
    </section>
  `;
}

function renderProfilePosts() {
  const container = byId("profileRecentPosts");
  if (!container) return;
  const ownPosts = state.profilePosts.length
    ? state.profilePosts
    : (state.posts || []).filter((post) => post.ownerId === state.user.id || post.authorSlug === state.user.slug);
  const tab = state.profileTab || "posts";
  if (tab === "badgers") {
    renderProfileBadgers();
    return;
  }
  const posts = tab === "media"
    ? ownPosts.filter((post) => post.image?.url)
    : tab === "likes"
      ? (state.profileLikedPosts || [])
      : tab === "reposts"
        ? (state.profileRepostedPosts || [])
        : ownPosts;
  const emptyMessages = {
    posts: "Voce ainda nao publicou nada. Crie seu primeiro post no feed.",
    reposts: "Voce ainda nao repostou nenhuma publicacao.",
    media: "Suas fotos e videos publicados aparecerao aqui.",
    likes: "Posts curtidos por voce aparecerao aqui."
  };
  container.classList.toggle("profile-media-grid", tab === "media" && posts.length > 0);

  if (tab === "media") {
    container.innerHTML = posts.length
      ? posts.map((post) => {
        const media = post.image || {};
        const isVideo = String(media.mimeType || "").startsWith("video/");
        return `
          <button class="profile-media-tile ${isVideo ? "is-video" : ""}" type="button" data-profile-media-post="${post.id}" data-media-src="${escapeAttr(media.url)}" data-media-type="${isVideo ? "video" : "image"}" data-media-alt="Midia do perfil" aria-label="${isVideo ? "Video publicado" : "Imagem publicada"}">
            ${isVideo
              ? `<video src="${escapeAttr(media.url)}" muted playsinline preload="metadata"></video><span class="profile-media-play" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M8 5v14l11-7L8 5Z"/></svg></span>`
              : `<img src="${escapeAttr(media.url)}" alt="">`}
          </button>
        `;
      }).join("")
      : `<div class="empty-state">${emptyMessages.media}</div>`;
    return;
  }

  container.innerHTML = posts.length
    ? posts.map((post) => `
      <article class="profile-post-preview profile-feed-post ${post.isPrivate ? "private" : ""}">
        <div class="profile-post-preview-top">
          <div class="profile-post-author">
            ${(post.authorAvatar || state.user.avatar) ? `<span class="post-avatar image-avatar"><img src="${post.authorAvatar || state.user.avatar}" alt=""></span>` : `<span class="post-avatar">${initials(post.author || state.user.name)}</span>`}
            <div>
              <strong>${post.author || state.user.name} <small>${tab === "reposts" ? "Repost" : (post.isPrivate ? "Privado" : "Dono")}</small></strong>
              <span>ha ${timeLabel(post.createdAt)}</span>
            </div>
          </div>
          <button class="profile-more-button" type="button" aria-label="Mais opcoes">...</button>
        </div>
        <p>${post.text}</p>
        ${postImageMarkup(post)}
        <div class="post-actions profile-post-actions">
          <button class="post-action-button ${post.liked ? "liked" : ""}" type="button" data-like="${post.id}" aria-label="Curtir">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-7.5-4.7-9.5-9.1C.8 8.2 3.1 4.5 7 4.5c2.1 0 3.6 1.1 5 2.8 1.4-1.7 2.9-2.8 5-2.8 3.9 0 6.2 3.7 4.5 7.4C19.5 16.3 12 21 12 21Z"/></svg>
            <span>${post.likes || 0}</span>
          </button>
          <button class="post-action-button" type="button" data-profile-post-comments="${post.id}" aria-label="Comentarios">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v10H8.8L4 19.2V5Zm2 2v7.8l2.1-1.8H18V7H6Z"/></svg>
            <span>${(post.comments || []).length}</span>
          </button>
          <button class="post-action-button ${post.reposted ? "liked" : ""}" type="button" data-profile-post-share="${post.id}" aria-label="Repostar">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 16.1c-.8 0-1.5.3-2 .8L8.9 12.8a3.4 3.4 0 0 0 0-1.6L16 7.1a3 3 0 1 0-1-1.8L7.9 9.4a3 3 0 1 0 0 5.2l7.1 4.1A3 3 0 1 0 18 16.1Z"/></svg>
            <span>${post.reposts || 0}</span>
          </button>
          <button class="post-action-button post-action-report" type="button" data-profile-post-privacy="${post.id}" aria-label="${post.isPrivate ? "Publicar" : "Privar"}">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3h12l-.8 4L17 11H7v10H5V3Zm2 2v4h7.6l-.4-2 .4-2H7Z"/></svg>
          </button>
          <button class="post-action-button post-action-save" type="button" data-profile-post-delete="${post.id}" aria-label="Excluir">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h12v18l-6-4-6 4V3Zm2 2v12.3l4-2.7 4 2.7V5H8Z"/></svg>
          </button>
        </div>
      </article>
    `).join("")
    : `<div class="empty-state">${emptyMessages[tab] || emptyMessages.posts}</div>`;
}

function renderComment(comment, postId, type = "feed") {
  const item = typeof comment === "string" ? { text: comment } : (comment || {});
  const author = item.author || "Jogador";
  const text = item.text || "";
  const likeAttr = type === "community" ? "data-community-comment-like" : "data-comment-like";
  const reportAttr = type === "community" ? "data-community-comment-report" : "data-comment-report";
  const postAttr = type === "community" ? "data-community-id" : "data-comment-post";
  const postValue = type === "community" ? ` data-community-comment-post="${postId}"` : ` ${postAttr}="${postId}"`;

  return `
    <div class="comment">
      <div class="comment-content">
        <div class="comment-main">
          <strong>${item.authorSlug ? profileLink(item.authorSlug, author) : author}</strong>
          <span>ha ${timeLabel(item.createdAt)}</span>
        </div>
        <p>${text}</p>
      </div>
      ${item.id ? `
        <div class="comment-actions">
          <button class="comment-like-button ${item.liked ? "liked" : ""}" type="button" ${likeAttr}="${item.id}"${postValue} aria-label="Curtir comentario">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-7.2-4.4-9.4-8.7C.9 8.9 2.8 5 6.6 5c2 0 3.4 1 4.2 2.1C11.6 6 13 5 15 5c3.8 0 5.7 3.9 4 7.3C16.8 16.6 12 21 12 21Z"/></svg>
            <strong>${item.likes || 0}</strong>
          </button>
          <button class="comment-report-button" type="button" ${reportAttr}="${item.id}"${postValue} aria-label="Reportar comentario">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3h12l-.8 4L17 11H7v10H5V3Zm2 2v4h7.6l-.4-2 .4-2H7Z"/></svg>
          </button>
        </div>
      ` : ""}
    </div>
  `;
}

function postImageMarkup(post) {
  if(post?.media?.length>1)return renderMediaCarousel(post.media);
  if (!post?.image?.url) return "";
  const url = escapeAttr(post.image.url);
  if (String(post.image.mimeType || "").startsWith("video/")) {
    return `
    <figure class="post-image post-video">
      <button type="button" class="post-media-button" data-media-src="${url}" data-media-type="video" data-media-alt="Video anexado ao post" aria-label="Abrir video do post">
        <video src="${url}" playsinline preload="metadata"></video>
      </button>
      <span class="post-video-play" aria-hidden="true">
        <svg viewBox="0 0 24 24"><path d="M8 5v14l11-7L8 5Z"/></svg>
      </span>
    </figure>
  `;
  }
  return `
    <figure class="post-image">
      <button type="button" class="post-media-button" data-media-src="${url}" data-media-type="image" data-media-alt="Imagem anexada ao post" aria-label="Abrir imagem do post">
        <img src="${url}" alt="Imagem anexada ao post">
      </button>
    </figure>
  `;
}

function renderSponsoredAdCard(post) {
  let link = String(post.link || "").trim();
  try { if(!['http:', 'https:'].includes(new URL(link).protocol)) link=''; } catch { link=''; }
  return `
    <article class="post sponsored-post" ${post.testPreview ? 'data-ad-preview="true"' : `data-sponsored-ad="${escapeAttr(post.adId)}"`}>
      <header class="post-head post-head-spread">
        <div class="post-author-row">
          ${post.authorAvatar ? `<span class="post-avatar image-avatar"><img src="${escapeAttr(post.authorAvatar)}" alt="Foto do perfil do anunciante"></span>` : '<span class="post-avatar sponsored-avatar">AD</span>'}
          <div class="post-meta">
            <strong>${escapeAttr(post.author || "Patrocinador")}</strong>
            <span>Patrocinado</span>
          </div>
        </div>
        <span class="sponsored-label">${post.testPreview ? "Prévia de teste · só você" : "Patrocinado"}</span>
      </header>
      ${post.title ? `<h3>${escapeAttr(post.title)}</h3>` : ""}
      <p>${renderPostText(escapeAttr(post.text || ""))}</p>
      ${String(post.image?.mimeType||'').startsWith('video/')?`<figure class="post-image post-video"><video src="${escapeAttr(post.image.url)}" controls playsinline preload="metadata"></video></figure>`:postImageMarkup(post)}
      <div class="sponsored-footer">
        <small>${(post.targetGames || []).length ? `Para fas de ${post.targetGames.join(", ")}` : "Campanha LobbyChat"}</small>
        ${link ? `<a class="sponsored-cta" ${post.testPreview ? "" : `data-ad-click="${escapeAttr(post.adId)}"`} href="${escapeAttr(link)}" target="_blank" rel="noopener noreferrer">Abrir anuncio</a>` : ""}
      </div>
    </article>
  `;
}

function renderStatCards(targetId, user, stats) {
  const games = userGames(user);
  const totalHours = stats.reduce((total, item) => total + item.hours, 0);
  const totalBadges = user?.badges?.length || 0;
  const statCards = [
    { label: "Horas jogadas", value: totalHours.toLocaleString("pt-BR"), detail: "somadas nas plataformas" },
    { label: "Badgers", value: totalBadges, detail: "badgers desbloqueados" },
    { label: "Jogos favoritos", value: games.length, detail: games.slice(0, 3).join(", ") || "Sem jogos publicos" }
  ];

  byId(targetId).innerHTML = statCards
    .map((item) => `
      <article class="stat-card">
        <span>${item.label}</span>
        <strong>${item.value}</strong>
        <small>${item.detail}</small>
      </article>
    `)
    .join("");
}

function renderPublicStatsGrid(targetId, user, stats = [], platforms = []) {
  const games = userGames(user);
  const totalHours = stats.reduce((total, item) => total + (Number(item.hours) || 0), 0);
  const totalBadges = user?.badges?.length || 0;
  const statCards = [
    { icon: "ðŸŽ®", label: "Horas jogadas", value: `${totalHours.toLocaleString("pt-BR")}h`, detail: "somadas nas plataformas" },
    { icon: "ðŸ†", label: "Badgers", value: totalBadges, detail: "badgers desbloqueados" },
    { icon: "ðŸ‘¥", label: "Jogos favoritos", value: games.length, detail: games.slice(0, 3).join(", ") || "sem jogos publicos" },
    { icon: "*", label: "Contas conectadas", value: platforms.length, detail: "visiveis no perfil" }
  ];

  const grid = byId(targetId);
  if (!grid) return;
  grid.innerHTML = statCards
    .map((item) => `
      <article class="stat-card">
        <i aria-hidden="true">${item.icon}</i>
        <span>${item.label}</span>
        <strong>${item.value}</strong>
        <small>${item.detail}</small>
      </article>
    `)
    .join("");
}

function renderPublicProfilePanels(user, platforms = [], stats = [], posts = []) {
  const gamesList = byId("publicGamesList");
  if (gamesList) {
    const games = userGames(user);
    gamesList.innerHTML = games.length
      ? games.slice(0, 4).map((game, index) => {
        const stat = (stats || []).find((item) => String(item.game || "").toLowerCase() === String(game).toLowerCase());
        const hours = stat?.hours ?? Math.max(80, 320 - index * 70);
        return `
          <article class="profile-game-row">
            <img src="${profileGameArtwork(game)}" alt="">
            <div>
              <strong>${game}</strong>
              <span>${hours}h jogadas</span>
            </div>
          </article>
        `;
      }).join("")
      : `<div class="empty-state">Nenhum jogo favorito publico.</div>`;
  }

  const activityList = byId("publicActivityList");
  if (activityList) {
    const postActivities = posts.slice(0, 3).map((post) => ({
      type: "post",
      text: `${user.name} publicou uma postagem.`,
      detail: "",
      createdAt: post.createdAt,
      entity: user
    }));
    const badgeActivities = (user.badges || []).slice(0, 2).map((badge) => ({
      type: "badge",
      text: `${user.name} conquistou ${badge.name}.`,
      detail: "Badger desbloqueado",
      createdAt: badge.acquiredAt,
      entity: badge
    }));
    const activities = [...postActivities, ...badgeActivities]
      .sort((a, b) => profileActivityDateValue(b) - profileActivityDateValue(a))
      .slice(0, 5);

    activityList.innerHTML = activities.length
      ? activities.map((item) => `
        <article class="profile-activity-row">
          ${profileActivityIcon(item.type, item.entity)}
          <div>
            <strong>${item.text}</strong>
            <span>${item.detail || ""}${item.createdAt ? ` - ha ${timeLabel(item.createdAt)}` : ""}</span>
          </div>
        </article>
      `).join("")
      : `<div class="empty-state">Sem atividades recentes por enquanto.</div>`;
  }

  const platformGrid = byId("publicPlatformGrid");
  if (platformGrid) {
    const communities = (user.communities || user.joinedCommunities || []).slice(0, 5);
    platformGrid.innerHTML = communities.length
      ? communities.map((community) => `
        <article class="profile-community-row">
          ${communityIconMarkup(community, "profile-community-icon")}
          <div>
            <strong>${community.name}</strong>
            <span>${communityCountLabel(community.membersCount)} membros</span>
          </div>
          <button type="button" aria-label="Favoritar">*</button>
        </article>
      `).join("")
      : `<div class="empty-state">Sem comunidades publicas por enquanto.</div>`;
  }

  renderProfileLinks("publicLinksGrid", user, platforms, { publicView: true });
}

function renderPublicProfilePosts(user, posts = []) {
  const container = byId("publicRecentPosts");
  if (!container) return;
  const ownerOnlyTab = document.querySelector('[data-public-profile-tab="saved"]');
  if (ownerOnlyTab) ownerOnlyTab.hidden = !Boolean(user?.isSelf);
  if (state.publicProfileTab === "saved" && !user?.isSelf) state.publicProfileTab = "posts";
  const tab = state.publicProfileTab || "posts";
  if (tab === "badgers") {
    document.querySelectorAll("[data-public-profile-tab]").forEach((button) => {
      button.classList.toggle("active", button.dataset.publicProfileTab === tab);
    });
    renderProfileBadgers({
      containerId: "publicRecentPosts",
      user,
      posts,
      stats: state.publicProfileStats || [],
      publicView: true,
      categoryKey: "publicProfileBadgerCategory",
      selectedKey: "selectedPublicProfileBadgerId",
      categoryAttr: "data-public-profile-badger-category",
      pageKey: "publicProfileBadgerPage",
      pageAttr: "data-public-profile-badger-page",
      badgeAttr: "data-public-profile-badger-id"
    });
    return;
  }
  const visiblePosts = tab === "media"
    ? posts.filter((post) => post.image?.url)
    : tab === "reposts"
      ? (state.publicProfileRepostedPosts || [])
      : tab === "likes"
        ? (state.publicProfileLikedPosts || [])
      : tab === "saved"
        ? (state.publicProfileSavedPosts || [])
      : posts;
  const emptyMessages = {
    posts: "Este perfil ainda nao publicou nada.",
    reposts: "Reposts publicos aparecerao aqui.",
    media: "As midias publicas deste perfil aparecerao aqui.",
    likes: "Curtidas publicas aparecerao aqui.",
    saved: "Você ainda não salvou nenhum post."
  };

  document.querySelectorAll("[data-public-profile-tab]").forEach((button) => {
    button.classList.toggle("active", button.dataset.publicProfileTab === tab);
  });
  container.classList.toggle("profile-media-grid", tab === "media" && visiblePosts.length > 0);

  if (tab === "media") {
    container.innerHTML = visiblePosts.length
      ? visiblePosts.map((post) => {
        const media = post.image || {};
        const isVideo = String(media.mimeType || "").startsWith("video/");
        return `
          <button class="profile-media-tile ${isVideo ? "is-video" : ""}" type="button" data-media-src="${escapeAttr(media.url)}" data-media-type="${isVideo ? "video" : "image"}" data-media-alt="Midia do perfil" aria-label="${isVideo ? "Video publicado" : "Imagem publicada"}">
            ${isVideo
              ? `<video src="${escapeAttr(media.url)}" muted playsinline preload="metadata"></video><span class="profile-media-play" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M8 5v14l11-7L8 5Z"/></svg></span>`
              : `<img src="${escapeAttr(media.url)}" alt="">`}
          </button>
        `;
      }).join("")
      : `<div class="empty-state">${emptyMessages.media}</div>`;
    return;
  }

  container.innerHTML = visiblePosts.length
    ? visiblePosts.map((post) => renderFeedPostCard({
      ...post,
      author: post.author || user.name,
      authorSlug: post.authorSlug || user.slug,
      authorAvatar: post.authorAvatar || user.avatar
    }, {
      commentLimit: 3,
      expandedComments: state.publicProfileExpandedComments,
      latestComments: true
    })).join("")
    : `<div class="empty-state">${emptyMessages[tab] || emptyMessages.posts}</div>`;
}

function syncPublicProfilePostFromFeed(postId, posts = []) {
  const updated = (posts || []).find((post) => String(post.id) === String(postId));
  if (!updated) return false;
  state.publicProfilePosts = (state.publicProfilePosts || []).map((post) =>
    String(post.id) === String(postId) ? updated : post
  );
  state.publicProfileLikedPosts = (state.publicProfileLikedPosts || []).map((post) =>
    String(post.id) === String(postId) ? updated : post
  );
  state.publicProfileRepostedPosts = (state.publicProfileRepostedPosts || []).map((post) =>
    String(post.id) === String(postId) ? updated : post
  );
  renderPublicProfilePosts(state.publicProfile || {}, state.publicProfilePosts || []);
  return true;
}

function ensurePublicProfilePrivateLayout() {
  const page = byId("publicProfilePage");
  const hero = page?.querySelector(".public-profile-hero");
  const identity = page?.querySelector(".profile-identity-panel");
  if (!page || !hero || !identity) return;

  page.querySelector(".profile-cover-copy")?.remove();

  if (identity.parentElement !== hero) {
    hero.appendChild(identity);
  }

  let shade = hero.querySelector(".profile-hero-shade");
  if (!shade) {
    shade = document.createElement("div");
    shade.className = "profile-hero-shade";
    hero.prepend(shade);
  }

  let stats = identity.querySelector(".profile-stats");
  if (!stats) {
    stats = page.querySelector(".profile-stats");
    if (stats) identity.appendChild(stats);
  }

  let actions = identity.querySelector(".profile-action-row");
  if (!actions) {
    actions = page.querySelector(".profile-action-row");
    if (actions) identity.appendChild(actions);
  }

  const main = page.querySelector(".profile-main-panel");
  const oldFeedPanel = page.querySelector(".profile-content-grid .profile-feed-panel");
  if (main && oldFeedPanel) {
    main.appendChild(oldFeedPanel);
  }

  const rightColumn = page.querySelector(".profile-right-column");
  const oldBadges = page.querySelector(".profile-identity-right .profile-achievements-card");
  if (rightColumn && oldBadges && !rightColumn.querySelector("#publicBadges")) {
    rightColumn.prepend(oldBadges);
  }
}

function renderPublicProfile(data) {
  const { user, platforms = [], stats = [], posts = [], likedPosts = [], repostedPosts = [] } = data;
  ensurePublicProfilePrivateLayout();
  state.publicProfile = user;
  state.publicProfilePosts = posts;
  state.publicProfileLikedPosts = likedPosts;
  state.publicProfileRepostedPosts = repostedPosts;
  state.publicProfileSavedPosts = [];
  state.publicProfileStats = stats;
  state.publicProfileTab = "posts";
  state.publicProfileBadgerCategory = "Todos";
  state.selectedPublicProfileBadgerId = null;
  state.publicProfileExpandedComments = {};
  const publicAvatar = byId("publicAvatar");
  if (publicAvatar) publicAvatar.src = user.avatar;
  const publicHero = document.querySelector("#publicProfilePage .profile-hero");
  if (publicHero) {
    publicHero.style.setProperty("--profile-banner", user.banner ? `url("${user.banner}")` : "none");
    publicHero.classList.toggle("has-custom-banner", Boolean(user.banner));
  }
  setText("publicName", user.name);
  setText("publicHandle", `@${user.slug}`);
  setText("publicBio", user.bio || "Sem bio publica por enquanto.");
  renderLevelPill({
    user,
    posts,
    stats,
    publicView: true,
    pillId: "publicLevelPill",
    iconId: "publicLevelIcon",
    textId: "publicLevelText",
    xpId: "publicLevelXp"
  });
  setText("publicFollowerCount", user.followerCount || 0);
  setText("publicFollowingCount", user.friendCount || 0);
  setText("publicPostCount", user.postCount || 0);
  setText("publicCommunityCount", user.communityCount || 0);
  if (byId("publicJoinedDate")) {
    const createdAt = user.createdAt ? new Date(user.createdAt) : null;
    setText("publicJoinedDate", createdAt && !Number.isNaN(createdAt.getTime())
       ? `Entrou em ${createdAt.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" })}`
      : "Entrou recentemente");
    setText("publicAboutJoined", createdAt && !Number.isNaN(createdAt.getTime())
      ? createdAt.toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: "numeric" })
      : "Recentemente");
  }
  if (byId("publicWebsiteLink")) byId("publicWebsiteLink").href = publicProfilePath(user);
  const editButton = byId("publicEditProfileBtn");
  if (editButton) {
    editButton.hidden = !user.isSelf;
  }
  const followButton = byId("publicFollowBtn");
  if (followButton) {
    followButton.hidden = Boolean(user.isSelf);
    followButton.textContent = user.isFollowing ? "Seguindo" : "Seguir";
    followButton.classList.toggle("following", Boolean(user.isFollowing));
  }
  const moreWrap = byId("publicProfileMoreWrap");
  const moreButton = byId("publicProfileMoreBtn");
  const moreMenu = byId("publicProfileMoreMenu");
  const blockMenuItem = moreMenu?.querySelector('[data-public-profile-action="block"]');
  const isBlocked = (state.blockedUsers || []).some((item) => Number(item.id) === Number(user.id));
  if (blockMenuItem) blockMenuItem.textContent = isBlocked ? "Desbloquear" : "Bloquear";
  if (moreWrap) moreWrap.hidden = Boolean(user.isSelf);
  if (moreButton) moreButton.setAttribute("aria-expanded", "false");
  if (moreMenu) moreMenu.hidden = true;
  renderPublicProfilePosts(user, posts);
  renderPublicStatsGrid("publicStatsGrid", user, stats, platforms);
  renderPublicProfilePanels(user, platforms, stats, posts);
}

function setCommunityProfileTab(tab = "overview") {
  const nextTab = ["overview", "posts", "forum", "members", "roles"].includes(tab) ? tab : "overview";
  const managePanel = byId("communityManagePanel");
  if (nextTab === "roles" && managePanel?.hidden) {
    showToast("Apenas dono ou admins podem acessar cargos.");
    return;
  }

  document.querySelectorAll("[data-community-profile-tab]").forEach((button) => {
    button.classList.toggle("active", button.dataset.communityProfileTab === nextTab);
  });

  document.querySelectorAll("[data-community-profile-panel]").forEach((panel) => {
    const panelName = panel.dataset.communityProfilePanel;
    const visible = nextTab === "overview"
      ? ["overview", "posts"].includes(panelName)
      : panelName === nextTab;
    panel.classList.toggle("active", visible);
  });
}

function forumTopicMediaMarkup(topic) {
  const media = topic?.media;
  if (!media?.url) return "";
  const url = escapeAttr(media.url);
  if (media.type === "video" || String(media.mimeType || "").startsWith("video/")) {
    return `<video class="community-forum-topic-media" src="${url}" controls playsinline></video>`;
  }
  return `<img class="community-forum-topic-media" src="${url}" alt="Anexo do topico">`;
}

function renderForumCommentTree(topic,canPost){
 const comments=topic.comments||[],ids=new Set(comments.map(c=>String(c.id))),visited=new Set();
 function render(comment,depth){if(visited.has(String(comment.id)))return '';visited.add(String(comment.id));const replies=comments.filter(c=>c.parentCommentId!=null&&String(c.parentCommentId)===String(comment.id));return `<div class="forum-comment-thread" data-reply-depth="${depth}"><article class="community-forum-comment" data-community-forum-comment-id="${escapeAttr(comment.id)}">${comment.authorAvatar?`<span class="post-avatar image-avatar"><img src="${escapeAttr(comment.authorAvatar)}" alt=""></span>`:`<span class="post-avatar">${initials(comment.author)}</span>`}<div class="forum-comment-body"><strong>${comment.authorSlug?profileLink(comment.authorSlug,comment.author):escapeAttr(comment.author)}</strong><small>ha ${timeLabel(comment.createdAt)}</small><p>${escapeAttr(comment.text)}</p><button class="community-forum-comment-like ${comment.liked?'liked':''}" type="button" data-community-forum-comment-like="${escapeAttr(comment.id)}" data-community-forum-topic-like="${escapeAttr(topic.id)}" aria-label="Curtir comentário">♥ ${comment.likes||0}</button>${canPost?`<details class="forum-reply"><summary>Responder</summary><form class="community-forum-comment-form" data-community-forum-comment="${escapeAttr(topic.id)}" data-parent-comment-id="${escapeAttr(comment.id)}"><input type="text" maxlength="240" required placeholder="Responder a ${escapeAttr(comment.author)}…" aria-label="Resposta ao comentário de ${escapeAttr(comment.author)}"><button type="submit">Enviar</button></form></details>`:''}</div></article>${replies.length?`<div class="forum-comment-replies">${replies.map(c=>render(c,depth+1)).join('')}</div>`:''}</div>`;}
 const roots=comments.filter(c=>c.parentCommentId==null||!ids.has(String(c.parentCommentId)));const html=roots.map(c=>render(c,0)).join('');return html+comments.filter(c=>!visited.has(String(c.id))).map(c=>render(c,0)).join('');
}

function sortedForumTopics(topics,sort='recent'){
 return [...topics].sort((a,b)=>{const recent=Date.parse(b.createdAt)-Date.parse(a.createdAt);if(sort==='ups')return (b.ups||0)-(a.ups||0)||recent;if(sort==='comments')return (b.comments||[]).length-(a.comments||[]).length||recent;return recent;});
}
function forumUpButton(topic){return `<button class="community-forum-up ${topic.upvoted?'is-upvoted':''}" type="button" data-forum-up="${escapeAttr(topic.id)}" aria-label="${topic.upvoted?'Remover UP':'Dar UP'}" aria-pressed="${!!topic.upvoted}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 3 12h5v9h8v-9h5L12 3Z"/></svg></button>`;}

function renderCommunityForum(community) {
  const topics = sortedForumTopics(community.forumTopics||[],state.communityForumSort||'recent');
  const list = byId("communityForumList");
  const detail = byId("communityForumTopicDetail");
  const selectedTopic = topics.find((topic) => String(topic.id) === String(state.communityForumTopicId));
  const canPost = Boolean(state.token && community.joined && !community.muted);
  const newTopicButton = byId("communityForumNewTopicBtn");
  const composeForm = byId("communityForumComposeForm");
  const panel = detail?.closest(".community-forum-panel");
  if (newTopicButton) {
    newTopicButton.hidden = !canPost || Boolean(selectedTopic);
  }
  if (composeForm && selectedTopic) composeForm.hidden = true;
  panel?.classList.toggle("topic-open", Boolean(selectedTopic));
  if(byId("communityForumSort")){byId("communityForumSort").value=state.communityForumSort||"recent";byId("communityForumSort").parentElement.hidden=!!selectedTopic;}

  if (!list || !detail) return;
  list.hidden = Boolean(selectedTopic);
  detail.hidden = !selectedTopic;

  if (selectedTopic) {
    detail.innerHTML = `
      <button class="community-forum-back" type="button" data-community-forum-back>Voltar aos topicos</button>
      <header>
        <div>
          <span class="community-forum-tag">${escapeAttr(selectedTopic.tag || "Discussao")}</span>
          <span>${selectedTopic.authorSlug ? profileLink(selectedTopic.authorSlug, selectedTopic.author) : selectedTopic.author}</span>
          <small>ha ${timeLabel(selectedTopic.createdAt)}</small>
        </div>
        <span class="forum-topic-metrics">${forumUpButton(selectedTopic)}<span aria-label="Total de UPs">↑ ${selectedTopic.ups||0}</span><strong class="community-forum-comment-count"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H9l-5 4v-4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z"/></svg>${(selectedTopic.comments || []).length}</strong></span>
      </header>
      <h3>${escapeAttr(selectedTopic.title)}</h3>
      <p>${escapeAttr(selectedTopic.body)}</p>
      ${forumTopicMediaMarkup(selectedTopic)}
      <div class="community-forum-comments">
        ${(selectedTopic.comments || []).length
          ? renderForumCommentTree(selectedTopic,canPost)
          : `<div class="empty-state">Nenhum comentario ainda.</div>`}
      </div>
      ${canPost ? `
        <form class="community-forum-comment-form" data-community-forum-comment="${escapeAttr(selectedTopic.id)}">
          <input type="text" placeholder="Comente neste topico..." maxlength="240">
          <button type="submit">Enviar</button>
        </form>
      ` : `<div class="empty-state">Entre na comunidade para comentar.</div>`}
    `;
    return;
  }

  list.innerHTML = topics.length
    ? topics.map((topic, index) => `
      <article class="community-forum-topic-card" data-community-forum-topic="${escapeAttr(topic.id)}">
        <div class="community-forum-topic-copy">
          <div>
            ${topic.id===sortedForumTopics(topics)[0]?.id ? `<span class="community-forum-new">NOVO</span>` : ""}
            <span class="community-forum-tag">${escapeAttr(topic.tag || "Discussao")}</span>
            <strong>${topic.authorSlug ? profileLink(topic.authorSlug, topic.author) : topic.author}</strong>
            <small>ha ${timeLabel(topic.updatedAt || topic.createdAt)}</small>
          </div>
          <h3>${escapeAttr(topic.title)}</h3>
          <p>${escapeAttr(topic.body)}</p>
          ${topic.media ? `<span class="community-forum-attachment">${topic.media.type === "video" ? "Video anexado" : "Imagem anexada"}</span>` : ""}
          <span class="forum-topic-metrics"><span aria-label="Total de UPs">↑ ${topic.ups||0}</span><span class="community-forum-comment-count">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H9l-5 4v-4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z"/></svg>
            ${(topic.comments || []).length}
          </span></span>
        </div>
        ${forumUpButton(topic)}
      </article>
    `).join("")
    : `<div class="empty-state">Nenhum topico no forum ainda.</div>`;
}

function renderCommunityProfile(data) {
  const { community, posts = [], forumTopics = [] } = data;
  community.forumTopics = forumTopics;
  state.publicCommunity = community;
  const members = community.members || [];
  const rules = community.rules || [];
  const tags = community.tags || [];
  const canManage = Boolean(community.role === "owner" || community.role === "admin" || community.role === "mod");
  const canSeeRoles = Boolean(community.role === "owner" || community.role === "admin");
  const onlineCount = communityOnlineCount(community);
  const createdAt = community.createdAt ? new Date(community.createdAt) : null;
  const createdDate = createdAt && !Number.isNaN(createdAt.getTime())
    ? createdAt.toLocaleDateString("pt-BR", { day: "2-digit", month: "short", year: "numeric" }).replace(".", "")
    : "--";
  const privacyLabel = community.joinMode === "approval" ? "Entrada por aprovacao" : "Entrada livre";
  const profileLogo = communityLogoImage(community);
  const banner = communityCoverImage(community);
  const ownerLabel = community.ownerSlug
    ? profileLink(community.ownerSlug, community.ownerName || "LobbyChat")
    : (community.ownerName || "LobbyChat");

  const hero = byId("communityProfileHero");
  if (hero) {
    hero.style.setProperty("--community-profile-banner", banner ? `url("${banner}")` : "linear-gradient(135deg, #281069, #123d67 48%, #09162e)");
  }

  byId("communityProfileMark").classList.toggle("game-logo", Boolean(profileLogo));
  byId("communityProfileMark").innerHTML = profileLogo
     ? `<img src="${profileLogo}" alt="${community.game || community.name}" onerror="this.parentElement.classList.remove('game-logo'); this.parentElement.textContent='${initials(community.name)}';">`
    : initials(community.name);
  byId("communityProfileName").textContent = community.name;
  byId("communityProfileDescription").textContent = community.description || "Sem descricao por enquanto.";
  byId("communityProfileOnlineCount").textContent = `${onlineCount} membro${onlineCount === 1 ? "" : "s"} online`;
  byId("communityProfileOnlineStat").textContent = onlineCount;
  byId("communityProfileCreatedAt").textContent = createdDate;
  byId("communityProfileCreatedAtSide").textContent = createdDate;
  byId("communityProfileOwner").innerHTML = ownerLabel;
  byId("communityProfilePrivacy").textContent = privacyLabel;
  byId("communityProfileMembersCount").textContent = community.membersCount || 0;
  byId("communityProfilePostsCount").textContent = posts.length;
  byId("communityProfileMembersSummary").textContent = `${community.membersCount || members.length || 0} participante${(community.membersCount || members.length || 0) === 1 ? "" : "s"}`;
  const composer = byId("communityProfileComposer");
  const canCreateCommunityPost = Boolean(
    state.token
    && community.joined
    && !community.muted
    && ((community.postMode || "members") !== "admins" || canManage)
  );
  if (composer) {
    composer.hidden = !canCreateCommunityPost;
    const avatar = byId("communityProfileComposerAvatar");
    if (avatar) {
      avatar.innerHTML = state.user.avatar ? `<img src="${state.user.avatar}" alt="">` : initials(state.user.name);
      avatar.classList.toggle("image-avatar", Boolean(state.user.avatar));
    }
  }

  const actionButton = byId("communityProfileActionBtn");
  actionButton.textContent = community.joined
    ? "Sair"
    : (community.requestedJoin ? "Pedido enviado" : (community.joinMode === "approval" ? "Pedir entrada" : "Entrar"));
  actionButton.dataset.communityAction = community.joined ? "leave" : "join";
  actionButton.disabled = Boolean(!community.joined && community.requestedJoin);
  actionButton.hidden = !state.token;
  actionButton.classList.toggle("community-leave-button", Boolean(community.joined));

  byId("communityProfileTags").innerHTML = tags.length
    ? tags.map((tag) => `<span>${tag}</span>`).join("")
    : `<span>${community.category || community.game}</span>`;

  byId("communityProfileMembers").innerHTML = members.length
    ? members.map((member) => `
      <article class="community-member-row">
        ${avatarMarkup(member, "community-member-avatar")}
        <div>
          <strong>${profileLink(member.slug, member.name)}</strong>
          <span>${member.role === "owner" ? "Dono" : member.role === "admin" ? "Admin" : member.role === "mod" ? "Moderador" : (userGames(member).slice(0, 2).join(", ") || "Membro")}</span>
        </div>
      </article>
    `).join("")
    : `<div class="empty-state">Nenhum membro ainda.</div>`;

  byId("communityProfileOnlineMembers").innerHTML = members.length
    ? members.slice(0, 3).map((member) => `
      <article class="community-profile-online-member">
        ${avatarMarkup(member, "community-member-avatar")}
        <strong>${profileLink(member.slug, member.name)}</strong>
        ${member.role === "owner" ? `<span>Dono</span>` : ""}
      </article>
    `).join("")
    : `<div class="empty-state">Nenhum membro online.</div>`;

  const defaultRules = [
    "Seja respeitoso com todos os membros.",
    "Proibido qualquer tipo de preconceito ou discurso de odio.",
    "Sem spam ou conteudo irrelevante.",
    "Publique apenas conteudos relacionados a comunidade."
  ];
  const visibleRules = rules.length ? rules : defaultRules;
  const rulesText = escapeAttr(visibleRules.join("\n"));
  byId("communityRulesOverview").innerHTML = visibleRules.length
     ? `<div class="community-rules-text">${rulesText}</div>`
    : `<div class="empty-state">Sem regras cadastradas.</div>`;

  const managePanel = byId("communityManagePanel");
  const rolesTabButton = byId("communityRolesTabBtn");
  managePanel.hidden = !canSeeRoles;
  if (rolesTabButton) rolesTabButton.hidden = !canSeeRoles;
  if (canSeeRoles) {
    byId("communityJoinModeSelect").value = community.joinMode || "open";
    byId("communityPostModeSelect").value = community.postMode || "members";
    byId("communityRulesInput").value = (community.rules || []).join("\n");

    byId("communityPendingList").innerHTML = (community.pendingMembers || []).length
      ? community.pendingMembers.map((member) => `
        <article class="community-manage-item">
          <span>${member.slug ? profileLink(member.slug, member.name) : member.name}</span>
          <div class="community-manage-actions">
            <button class="secondary-button" type="button" data-community-approve="${member.id}">Aprovar</button>
            <button class="danger-button" type="button" data-community-reject="${member.id}">Recusar</button>
          </div>
        </article>
      `).join("")
      : `<div class="empty-state">Nenhum pedido pendente.</div>`;

    byId("communityRolesList").innerHTML = (community.members || []).length
      ? community.members.map((member) => `
        <article class="community-manage-item">
          <span>${member.slug ? profileLink(member.slug, member.name) : member.name}</span>
          <div class="community-manage-actions">
          <select data-community-role-user="${member.id}" ${community.role !== "owner" ? "disabled" : ""}>
            <option value="member" ${member.role === "member" ? "selected" : ""}>Membro</option>
            <option value="mod" ${member.role === "mod" ? "selected" : ""}>Moderador</option>
            <option value="admin" ${member.role === "admin" ? "selected" : ""}>Admin</option>
            <option value="owner" ${member.role === "owner" ? "selected" : ""} ${member.id !== community.ownerId ? "disabled" : ""}>Dono</option>
          </select>
          ${member.id !== community.ownerId && canManage ? `<button class="secondary-button" type="button" data-community-mute="${member.id}" data-community-muted="${member.mutedUntil ? "1" : "0"}">${member.mutedUntil ? "Desmutar" : "Silenciar 24h"}</button>` : ""}
          ${member.id !== community.ownerId && canManage ? `<button class="danger-button" type="button" data-community-kick="${member.id}">Expulsar</button>` : ""}
          </div>
        </article>
      `).join("")
      : `<div class="empty-state">Sem membros para gerenciar.</div>`;
  }

  if (!forumTopics.some((topic) => String(topic.id) === String(state.communityForumTopicId))) {
    state.communityForumTopicId = null;
  }
  renderCommunityForum(community);

  byId("communityProfilePosts").innerHTML = posts.length
    ? posts.map((post) => `
      <article class="community-profile-post-card" data-community-post="${post.id}" data-community-id="${post.communityId}">
        <header>
          <div class="post-author-row">
            ${post.authorAvatar ? `<span class="post-avatar image-avatar"><img src="${post.authorAvatar}" alt=""></span>` : `<span class="post-avatar">${initials(post.author)}</span>`}
            <div class="post-meta">
              <strong>${post.authorSlug ? profileLink(post.authorSlug, post.author) : post.author} ${post.authorId === community.ownerId ? "<small>Dono</small>" : ""}</strong>
              <span>ha ${timeLabel(post.createdAt)}</span>
            </div>
          </div>
          
        </header>
        <h3>${post.text?.split("\n")[0] || "Post da comunidade"}</h3>
        <p>${post.text || ""}</p>
        ${postImageMarkup(post)}
        <div class="post-actions community-profile-post-actions">
          <button class="post-action-button ${post.liked ? "liked" : ""}" type="button" data-community-like="${post.id}" data-community-id="${post.communityId}" aria-label="Curtir">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-7.2-4.4-9.4-8.7C.9 8.9 2.8 5 6.6 5c2 0 3.4 1 4.2 2.1C11.6 6 13 5 15 5c3.8 0 5.7 3.9 4 7.3C16.8 16.6 12 21 12 21Z"/></svg>
            <span>${post.likes || 0}</span>
          </button>
          <button class="post-action-button" type="button" data-community-focus-comment="${post.id}" aria-label="Comentar">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H9l-5 4v-4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm2 4v2h12V9H6Zm0 4v2h8v-2H6Z"/></svg>
            <span>${(post.comments || []).length}</span>
          </button>
          <button class="post-action-button" type="button" data-community-share-post="${post.id}" aria-label="Compartilhar">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 16.1c-1 0-1.9.4-2.5 1.1L8.9 13.4a3.2 3.2 0 0 0 0-2.8l6.5-3.8A3.4 3.4 0 1 0 14.5 5L8 8.8a3.5 3.5 0 1 0 0 6.4l6.5 3.8A3.5 3.5 0 1 0 18 16.1Z"/></svg>
            <span>${Math.max(0, (post.comments || []).length + (post.likes || 0))}</span>
          </button>
          ${canManage ? `<button class="post-action-button post-action-report" type="button" data-community-pin="${post.id}" data-community-id="${post.communityId}" aria-label="${post.pinned ? "Desfixar" : "Fixar"}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3h12l-.8 4L17 11H7v10H5V3Zm2 2v4h7.6l-.4-2 .4-2H7Z"/></svg></button>` : ""}
          <button class="post-action-button post-action-save ${post.saved ? "saved" : ""}" type="button" data-community-post-save="${post.id}" data-community-id="${post.communityId}" aria-pressed="${!!post.saved}" aria-label="${post.saved?'Remover dos favoritos':'Salvar nos favoritos'}" title="${post.saved?'Remover dos favoritos':'Salvar nos favoritos'}">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1Zm2 2v12.6l4-2.3 4 2.3V5H8Z"/></svg>
          </button>
        </div>
        <div class="comments">
          ${(post.comments || []).map((comment) => renderComment(comment, post.id, "community")).join("")}
        </div>
          <form class="comment-form" data-community-comment-form="${post.id}" data-community-id="${post.communityId}">
          <input type="text" placeholder="Escreva um comentario..." maxlength="180">
          <button type="submit">Enviar</button>
        </form>
      </article>
    `).join("")
    : `<div class="empty-state">Esta comunidade ainda nao tem posts.</div>`;

  setCommunityProfileTab("overview");
}

function feedSearchIsActive() {
  const search = state.feedSearch || {};
  return Boolean(search.q);
}

function currentFeedPosts() {
  const sourcePosts = feedSearchIsActive() ? (state.feedViewPosts || []) : (state.posts || []);
  const friendOwnerIds = new Set((state.friends || []).map((friend) => friend.userId).filter(Boolean));
  const filter = state.feedFilter || "for-you";
  const sort = state.feedSort || "recent";
  const currentUserId = state.user?.id;
  let posts = [...sourcePosts];

  if (filter === "following") {
    posts = posts.filter((post) => post.isFollowing);
  } else if (filter === "friends") {
    posts = posts.filter((post) => friendOwnerIds.has(post.ownerId));
  } else if (filter === "discover") {
    posts = posts.filter((post) => post.ownerId !== currentUserId && !post.isFollowing && !friendOwnerIds.has(post.ownerId));
  }

  posts.sort((a, b) => {
    if (sort === "popular") {
      return (b.likes || 0) - (a.likes || 0) || new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
    }
    if (sort === "commented") {
      return ((b.comments || []).length) - ((a.comments || []).length) || new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
    }
    return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
  });

  return posts;
}

function currentFeedEmptyMessage() {
  if (feedSearchIsActive()) {
    return "Nenhum post encontrado para essa busca.";
  }
  if ((state.feedFilter || "for-you") === "following") {
    return "Nenhum post de pessoas que voce segue por enquanto.";
  }
  if (state.feedFilter === "friends") {
    return "Nenhum post dos seus amigos por enquanto.";
  }
  if (state.feedFilter === "discover") {
    return "Nenhum post para descobrir por enquanto.";
  }
  return "Nenhum post no feed por enquanto.";
}

function syncFeedPostsFromResponse(posts = []) {
  state.posts = posts;
  if (!feedSearchIsActive()) {
    state.feedViewPosts = posts;
    return;
  }

  const postsByKey = new Map(posts.map((post) => [`${post.ownerId || ""}:${post.id}`, post]));
  state.feedViewPosts = (state.feedViewPosts || []).map((post) => {
    const key = `${post.ownerId || ""}:${post.id}`;
    return postsByKey.get(key) || posts.find((updatedPost) => String(updatedPost.id) === String(post.id)) || post;
  });
}

function applyProfileInteractionsPayload(data = {}) {
  if (Array.isArray(data.likedPosts)) {
    state.profileLikedPosts = data.likedPosts;
  }
  if (Array.isArray(data.repostedPosts)) {
    state.profileRepostedPosts = data.repostedPosts;
  }
}

async function reloadFeedAfterCommunityAction() {
  const data = await api("/api/posts");
  syncFeedPostsFromResponse(data.posts || []);
  renderFeed();
  renderProfilePosts();
}

function currentFeedPostById(postId) {
  return currentFeedPosts().find((post) => String(post.id) === String(postId));
}

function syncPostPayloadAcrossViews(updatedPost) {
  if (!updatedPost || updatedPost.id == null) return;
  const merge = (posts) => (Array.isArray(posts) ? posts : []).map((post) =>
    String(post.id) === String(updatedPost.id) ? { ...post, ...updatedPost } : post
  );
  state.posts = merge(state.posts);
  state.feedViewPosts = merge(state.feedViewPosts);
  state.profilePosts = merge(state.profilePosts);
  state.publicProfilePosts = merge(state.publicProfilePosts);
  state.publicProfileLikedPosts = merge(state.publicProfileLikedPosts);
  state.publicProfileRepostedPosts = merge(state.publicProfileRepostedPosts);
}

function syncCommunitySavedPost(post) {
  if (!post || post.id == null || !post.communityId) return;
  const samePost = (item) => String(item.id) === String(post.id)
    && String(item.communityId || "") === String(post.communityId);
  const merge = (items) => (Array.isArray(items) ? items : []).map((item) =>
    samePost(item) ? { ...item, ...post, feedSource: "community" } : item
  );
  state.communityFeed = merge(state.communityFeed);
  state.posts = merge(state.posts);
  state.feedViewPosts = merge(state.feedViewPosts);
  state.profilePosts = merge(state.profilePosts);
  state.publicProfilePosts = merge(state.publicProfilePosts);
  state.publicProfileLikedPosts = merge(state.publicProfileLikedPosts);
  state.publicProfileRepostedPosts = merge(state.publicProfileRepostedPosts);
  const update = (items) => {
    const next = (Array.isArray(items) ? items : []).filter((item) => !samePost(item));
    return post.saved ? [post, ...next] : next;
  };
  state.savedPosts = update(state.savedPosts);
  state.publicProfileSavedPosts = update(state.publicProfileSavedPosts);
}

async function refreshSavedPostCollections() {
  const data = await api("/api/me/saved-posts");
  const posts = data.posts || [];
  state.savedPosts = posts;
  state.publicProfileSavedPosts = posts;
  return posts;
}

function optimisticallyTogglePostLike(postId) {
  const collections = [state.posts, state.feedViewPosts, state.profilePosts, state.publicProfilePosts];
  const previous = collections.flatMap((posts) => Array.isArray(posts) ? posts : [])
    .find((post) => String(post.id) === String(postId));
  if (!previous) return null;
  const liked = !Boolean(previous.liked);
  const optimistic = {
    ...previous,
    liked,
    likes: Math.max(0, (Number(previous.likes) || 0) + (liked ? 1 : -1))
  };
  syncPostPayloadAcrossViews(optimistic);
  updateFeedPostLike(postId, optimistic);
  return previous;
}

function updateFeedPostLike(postId, updatedPost = null) {
  const post = updatedPost || currentFeedPostById(postId);
  const buttons = Array.from(document.querySelectorAll("[data-like]"))
    .filter((item) => String(item.dataset.like) === String(postId));
  if (!post || !buttons.length) return false;

  buttons.forEach((button) => {
    button.classList.toggle("liked", Boolean(post.liked));
    const count = button.querySelector("span");
    if (count) count.textContent = String(Number(post.likes) || 0);
  });
  return true;
}

function updateFeedCommentLike(postId, commentId) {
  const post = currentFeedPostById(postId);
  const comment = (post?.comments || []).find((item) => String(item.id) === String(commentId));
  const button = Array.from(document.querySelectorAll("[data-comment-like]"))
    .find((item) => String(item.dataset.commentPost) === String(postId) && String(item.dataset.commentLike) === String(commentId));
  if (!comment || !button) return false;

  button.classList.toggle("liked", Boolean(comment.liked));
  const count = button.querySelector("strong");
  if (count) count.textContent = comment.likes || 0;
  return true;
}

function renderGlobalSearchResults() {
  const container = byId("feedSearchResults");
  if (!container) return;
  if (!feedSearchIsActive()) {
    container.hidden = true;
    container.innerHTML = "";
    return;
  }
  const users = state.feedSearchResults.users || [];
  const communities = state.feedSearchResults.communities || [];
  const hashtags = state.feedSearchResults.hashtags || [];
  const hasAny = users.length || communities.length || hashtags.length;
  if (!hasAny) {
    container.hidden = true;
    container.innerHTML = "";
    return;
  }
  container.hidden = false;
  container.innerHTML = `
      <div class="feed-search-group">
        <h3>Usuarios</h3>
        ${users.length
    ? users.map((user) => `<a class="feed-search-item" href="/u/${encodeURIComponent(user.slug)}">${user.name} <span>@${user.slug}</span></a>`).join("")
    : `<div class="feed-search-empty">Nenhum usuario</div>`}
      </div>
      <div class="feed-search-group">
        <h3>Comunidades</h3>
        ${communities.length
    ? communities.map((community) => `<a class="feed-search-item" href="/c/${encodeURIComponent(community.id)}">${community.name} <span>${community.game} - ${community.membersCount} membros</span></a>`).join("")
    : `<div class="feed-search-empty">Nenhuma comunidade</div>`}
      </div>
      <div class="feed-search-group">
        <h3>Hashtags</h3>
        ${hashtags.length
    ? hashtags.map((item) => `<button class="feed-search-item feed-search-tag" type="button" data-search-tag="${item.tag}">${item.tag} <span>${item.count} posts</span></button>`).join("")
    : `<div class="feed-search-empty">Nenhuma hashtag</div>`}
      </div>
    `;
}

function renderFeedPostCard(post, options = {}) {
  const isCommunityPost = post.feedSource === "community";
  const articleAttrs = isCommunityPost
    ? `class="post community-post" data-community-post="${post.id}" data-community-id="${post.communityId}"`
    : `class="post" data-post="${post.id}"`;
  const authorLine = isCommunityPost
    ? `${communityLink({ id: post.communityId, name: post.communityName }, post.communityName)} - ha ${timeLabel(post.createdAt)}`
    : `ha ${timeLabel(post.createdAt)}`;
  const likeAttrs = isCommunityPost
    ? `data-community-like="${post.id}" data-community-id="${post.communityId}"`
    : `data-like="${post.id}"`;
  const commentAttrs = isCommunityPost
    ? `data-community-focus-comment="${post.id}"`
    : `data-focus-comment="${post.id}"`;
  const reportAttrs = isCommunityPost
    ? `data-community-report="${post.id}" data-community-id="${post.communityId}"`
    : `data-report="${post.id}"`;
  const shareButton = isCommunityPost
    ? `<button class="post-action-button" type="button" data-community-share-post="${post.id}" data-community-id="${post.communityId}" aria-label="Compartilhar">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 16.1c-1 0-1.9.4-2.5 1.1L8.9 13.4a3.2 3.2 0 0 0 0-2.8l6.5-3.8A3.4 3.4 0 1 0 14.5 5L8 8.8a3.5 3.5 0 1 0 0 6.4l6.5 3.8A3.5 3.5 0 1 0 18 16.1Z"/></svg>
        <span>${Math.max(0, (post.comments || []).length + (post.likes || 0))}</span>
      </button>`
    : `<button class="post-action-button ${post.reposted ? "liked" : ""}" type="button" data-repost="${post.id}" aria-label="Repostar">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 16.1c-1 0-1.9.4-2.5 1.1L8.9 13.4a3.2 3.2 0 0 0 0-2.8l6.5-3.8A3.4 3.4 0 1 0 14.5 5L8 8.8a3.5 3.5 0 1 0 0 6.4l6.5 3.8A3.5 3.5 0 1 0 18 16.1Z"/></svg>
        <span>${post.reposts || 0}</span>
      </button>`;
  const saveButton = isCommunityPost
    ? `<button class="post-action-button post-action-save ${post.saved ? "saved" : ""}" type="button" data-community-post-save="${escapeAttr(post.id)}" data-community-id="${escapeAttr(post.communityId)}" aria-pressed="${Boolean(post.saved)}" aria-label="${post.saved ? "Remover dos favoritos" : "Salvar nos favoritos"}" title="${post.saved ? "Remover dos favoritos" : "Salvar nos favoritos"}">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1Zm2 2v12.6l4-2.3 4 2.3V5H8Z"/></svg>
      </button>`
    : `<button class="post-action-button post-action-save ${post.saved ? "saved" : ""}" type="button" data-post-save="${escapeAttr(post.id)}" aria-pressed="${Boolean(post.saved)}" aria-label="${post.saved ? "Remover dos salvos" : "Salvar post"}" title="${post.saved ? "Remover dos salvos" : "Salvar post"}">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1Zm2 2v12.6l4-2.3 4 2.3V5H8Z"/></svg>
      </button>`;
  const commentType = isCommunityPost ? "community" : "feed";
  const formAttrs = isCommunityPost
    ? `data-community-comment-form="${post.id}" data-community-id="${post.communityId}"`
    : `data-comment-form="${post.id}"`;
  const allComments = (
    feedSearchIsActive()
      ? [...(post.comments || [])].sort((a, b) => (b.likes || 0) - (a.likes || 0) || new Date(b.createdAt || 0) - new Date(a.createdAt || 0))
      : options.latestComments
        ? [...(post.comments || [])].sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0))
        : (post.comments || [])
  );
  const commentLimit = Number(options.commentLimit || 0);
  const commentsExpanded = Boolean(options.expandedComments?.[post.id]);
  const visibleComments = commentLimit && !commentsExpanded
    ? allComments.slice(-commentLimit)
    : allComments;
  const showAllCommentsButton = commentLimit && !commentsExpanded && allComments.length > visibleComments.length
    ? `<button class="show-all-comments-button" type="button" data-show-all-comments="${escapeAttr(post.id)}">Mostrar todos os comentarios</button>`
    : "";

  return `
      <article ${articleAttrs}>
        <header class="post-head post-head-spread">
          <div class="post-author-row">
            ${post.authorAvatar ? `<span class="post-avatar image-avatar"><img src="${post.authorAvatar}" alt=""></span>` : `<span class="post-avatar">${initials(post.author)}</span>`}
            <div class="post-meta">
              <strong>${profileLink(post.authorSlug, post.author)}</strong>
              <span>${authorLine}</span>
            </div>
          </div>
          ${!isCommunityPost && post.canManage && String(post.ownerId)===String(state.user?.id) ? `<details class="owner-post-menu"><summary class="post-menu-button" aria-label="Opções do seu post">•••</summary><div class="owner-post-menu-options"><button type="button" data-owner-post-privacy="${escapeAttr(post.id)}">${post.isPrivate?'Tornar público':'Tornar privado'}</button><button type="button" data-owner-post-delete="${escapeAttr(post.id)}">Excluir post</button></div></details>` : ''}
        </header>
        <p>${renderPostText(post.text)}</p>
        ${postImageMarkup(post)}
        <div class="post-actions">
          <button class="post-action-button ${post.liked ? "liked" : ""}" type="button" ${likeAttrs} aria-label="Curtir">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-7.2-4.4-9.4-8.7C.9 8.9 2.8 5 6.6 5c2 0 3.4 1 4.2 2.1C11.6 6 13 5 15 5c3.8 0 5.7 3.9 4 7.3C16.8 16.6 12 21 12 21Z"/></svg>
            <span>${post.likes || 0}</span>
          </button>
          <button class="post-action-button" type="button" ${commentAttrs} aria-label="Comentar">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H9l-5 4v-4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm2 4v2h12V9H6Zm0 4v2h8v-2H6Z"/></svg>
            <span>${(post.comments || []).length}</span>
          </button>
          ${shareButton}
          <button class="post-action-button post-action-report" type="button" ${reportAttrs} aria-label="Reportar">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3h12l-.8 4L17 11H7v10H5V3Zm2 2v4h7.6l-.4-2 .4-2H7Z"/></svg>
          </button>
          ${saveButton}
        </div>
        <div class="comments">
          ${visibleComments.map((comment) => renderComment(comment, post.id, commentType)).join("")}
          ${showAllCommentsButton}
        </div>
        <form class="comment-form" ${formAttrs}>
          <input type="text" placeholder="Escreva um comentario...">
          <button type="submit">Enviar</button>
        </form>
      </article>
    `;
}

async function refreshFeedSearch() {
  if (!state.token) return;
  if (!feedSearchIsActive()) {
    state.feedViewPosts = state.posts || [];
    state.feedSearchResults = { users: [], communities: [], hashtags: [] };
    renderGlobalSearchResults();
    renderFeed();
    return;
  }

  const params = new URLSearchParams({
    q: state.feedSearch.q || ""
  });
  const data = await api(`/api/feed/search?${params.toString()}`);
  state.feedViewPosts = data.posts || [];
  state.feedSearchResults = {
    users: data.users || [],
    communities: data.communities || [],
    hashtags: data.hashtags || []
  };
  renderGlobalSearchResults();
  renderFeed();
}

function renderFeed() {
  state.posts ||= [];
  const feedPosts = currentFeedPosts();
  const composer = document.querySelector(".composer.panel");
  if (composer) {
    composer.hidden = feedSearchIsActive();
  }
  setText("postCount", feedPosts.filter((post) => !post.sponsored).length);
  byId("feedList").innerHTML = feedPosts.length
    ? feedPosts.map((post) => post.sponsored ? renderSponsoredAdCard(post) : renderFeedPostCard(post))
      .join("")
    : `<div class="empty-state">${currentFeedEmptyMessage()}</div>`;
}

function renderFriends() {
  state.friends ||= [];
  const friendCount = byId("friendCount");
  if (friendCount) {
    friendCount.textContent = state.friends.length;
  }
  byId("friendsList").innerHTML = state.friends
    .map((friend) => `
      <article class="friend">
        <div class="friend-main">
          ${avatarMarkup(friend, "friend-avatar")}
          <div class="friend-meta">
              <strong>${profileLink(friend.slug, friend.name)}</strong>
            <span>${friend.online ? "Online" : "Offline"}</span>
          </div>
        </div>
        <button type="button" data-message="${friend.id}">DM</button>
      </article>
    `)
    .join("");
}

function friendStatusLabel(friend) {
  if (friend.online) return "Online agora";
  if (friend.lastSeen) return `Ultima vez ha ${timeLabel(friend.lastSeen)}`;
  return "Offline";
}

function friendStatusMarkup(friend) {
  return `<span class="friends-status ${friend.online ? "online" : ""}"><i aria-hidden="true"></i>${friendStatusLabel(friend)}</span>`;
}

function filteredFriendsPageItems() {
  const tab = state.friendsPage?.tab || "all";
  const query = String(state.friendsPage?.q || "").trim().toLowerCase();
  let friends = [...(state.friends || [])];

  if (tab === "online") {
    friends = friends.filter((friend) => friend.online);
  } else if (tab === "requests") {
    return (state.friendRequests?.incoming || []).map((request) => ({ ...request.from, request }));
  } else if (tab === "suggestions") {
    return [...(state.friendSuggestions || []), ...(state.searchResults || [])]
      .filter((user, index, list) => list.findIndex((item) => item.id === user.id) === index);
  } else if (tab === "blocked") {
    friends = [...(state.blockedUsers || [])];
  }

  if (query) {
    friends = friends.filter((friend) =>
      String(friend.name || "").toLowerCase().includes(query)
      || String(friend.slug || "").toLowerCase().includes(query)
      || String(friend.game || friend.mainGame || "").toLowerCase().includes(query)
    );
  }

  if (state.friendsPage?.sort === "online") {
    friends.sort((a, b) => Number(Boolean(b.online)) - Number(Boolean(a.online)) || a.name.localeCompare(b.name, "pt-BR"));
  } else {
    friends.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  }

  return friends;
}

function renderFriendsPage() {
  const page = byId("friendsPage");
  if (!page) return;

  const friends = state.friends || [];
  const onlineFriends = friends.filter((friend) => friend.online);
  const incoming = state.friendRequests?.incoming || [];
  const suggestions = state.friendSuggestions || [];
  const items = filteredFriendsPageItems();
  const tab = state.friendsPage?.tab || "all";
  const limit = state.friendsPage?.limit || 6;
  const pagedItems = ["all", "online"].includes(tab) ? items.slice(0, limit) : items;

  setText("friendsPageOnlineCount", onlineFriends.length);
  setText("friendsPageTotalCount", tab === "requests"
    ? incoming.length
    : tab === "suggestions"
      ? suggestions.length
      : items.length);
  setText("friendsPageSummaryTotal", friends.length);
  setText("friendsPageSummaryOnline", onlineFriends.length);
  setText("friendsPageRequestBadge", incoming.length);

  const searchInput = byId("friendsPageSearchInput");
  if (searchInput && searchInput.value !== (state.friendsPage?.q || "")) {
    searchInput.value = state.friendsPage?.q || "";
  }
  const sortSelect = byId("friendsPageSortSelect");
  if (sortSelect) sortSelect.value = state.friendsPage?.sort || "name";
  document.querySelectorAll("[data-friends-tab]").forEach((button) => {
    button.classList.toggle("active", button.dataset.friendsTab === tab);
  });

  byId("friendsPageOnlineList").innerHTML = onlineFriends.length
    ? onlineFriends.slice(0, 4).map((friend) => `
      <article class="friends-online-card">
        ${avatarMarkup(friend, "friend-avatar")}
        <div>
          <strong>${friend.name}</strong>
          <span>@${friend.slug || friend.id}</span>
        </div>
      </article>
    `).join("")
    : `<div class="empty-state">Nenhum amigo online agora.</div>`;

  const titleByTab = {
    all: "Todos os amigos",
    online: "Amigos online",
    requests: "Solicitacoes",
    suggestions: "Sugestoes",
    blocked: "Bloqueados"
  };
  byId("friendsPageListTitle").innerHTML = `${titleByTab[tab] || "Todos os amigos"} <span>-</span> <strong>${items.length}</strong>`;

  byId("friendsPageList").innerHTML = pagedItems.length
    ? pagedItems.map((item) => {
      if (tab === "requests") {
        return `
          <article class="friends-directory-row">
            <div class="friends-person">
              ${avatarMarkup(item, "friend-avatar")}
              <div>
                <strong>${item.name}</strong>
                <span>@${item.slug || item.id}</span>
              </div>
            </div>
            <span class="friends-mutual">${item.request?.mutualFriends || 0} amigos em comum</span>
            <div class="friends-row-actions">
              <button class="friends-primary-action" type="button" data-friends-request-action="accept" data-request-id="${item.request.id}">Aceitar</button>
              <button class="friends-secondary-action" type="button" data-friends-request-action="decline" data-request-id="${item.request.id}">Recusar</button>
            </div>
          </article>
        `;
      }
      if (tab === "suggestions") {
        return `
          <article class="friends-directory-row">
            <div class="friends-person">
              ${avatarMarkup(item, "friend-avatar")}
              <div>
                <strong>${profileLink(item.slug, item.name)}</strong>
                <span>@${item.slug || item.id}</span>
              </div>
            </div>
            <span class="friends-mutual">${item.mutualFriends || 0} amigos em comum</span>
            <div class="friends-row-actions">
              <button class="friends-add-button" type="button" data-friends-add="${item.id}" ${item.status && item.status !== "none" ? "disabled" : ""}>${relationshipLabel(item.status || "none")}</button>
            </div>
          </article>
        `;
      }
      const friendId = String(item.id);
      if (tab === "blocked") {
        return `
          <article class="friends-directory-row">
            <div class="friends-person">${avatarMarkup(item, "friend-avatar")}<div><strong>${profileLink(item.slug, item.name)}</strong><span>@${item.slug || item.id}</span></div></div>
            <span class="friends-mutual">Bloqueado por voce</span>
            <div class="friends-row-actions"><button class="friends-secondary-action" type="button" data-friends-menu-action="unblock" data-friend-id="${friendId}">Desbloquear</button></div>
          </article>
        `;
      }
      const isMenuOpen = String(state.friendsPage.openMenuId || "") === friendId;
      return `
        <article class="friends-directory-row ${isMenuOpen ? "menu-open" : ""}">
          <div class="friends-person">
            ${avatarMarkup(item, "friend-avatar")}
            <div>
              <strong>${profileLink(item.slug, item.name)}</strong>
              <span>@${item.slug || item.id}</span>
            </div>
          </div>
          ${friendStatusMarkup(item)}
          <div class="friends-row-actions">
            <button class="friends-icon-button" type="button" data-friends-message="${item.id}" aria-label="Enviar mensagem">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H9l-5 4v-4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm2 4v2h12V9H6Zm0 4v2h8v-2H6Z"/></svg>
            </button>
            <div class="friends-more-wrap ${isMenuOpen ? "open" : ""}">
              <button class="friends-icon-button" type="button" data-friends-more="${friendId}" aria-haspopup="menu" aria-expanded="${isMenuOpen ? "true" : "false"}" aria-label="Mais opcoes">...</button>
              <div class="friends-more-menu" role="menu" ${isMenuOpen ? "" : "hidden"}>
                <button type="button" role="menuitem" data-friends-menu-action="block" data-friend-id="${friendId}">Bloquear</button>
                <button type="button" role="menuitem" data-friends-menu-action="mute" data-friend-id="${friendId}">Silenciar</button>
                <button type="button" role="menuitem" class="danger" data-friends-menu-action="unfriend" data-friend-id="${friendId}">Desfazer amizade</button>
              </div>
            </div>
          </div>
        </article>
      `;
    }).join("")
    : `<div class="empty-state">${tab === "blocked" ? "Nenhum usuario bloqueado." : "Nenhum resultado encontrado."}</div>`;

  const loadMoreButton = byId("friendsPageLoadMoreBtn");
  if (loadMoreButton) {
    loadMoreButton.hidden = !["all", "online"].includes(tab) || pagedItems.length >= items.length;
  }

  byId("friendsPageRequests").innerHTML = incoming.length
    ? incoming.slice(0, 3).map((request) => `
      <article class="friends-request-card">
        ${avatarMarkup(request.from, "friend-avatar")}
        <div>
          <strong>${request.from.name}</strong>
          <span>@${request.from.slug || request.from.id}</span>
          <small>${request.mutualFriends || 0} amigos em comum</small>
          <div>
            <button class="friends-primary-action" type="button" data-friends-request-action="accept" data-request-id="${request.id}">Aceitar</button>
            <button class="friends-secondary-action" type="button" data-friends-request-action="decline" data-request-id="${request.id}">Recusar</button>
          </div>
        </div>
      </article>
    `).join("")
    : `<div class="empty-state">Nenhum pedido pendente.</div>`;

  byId("friendsPageSuggestions").innerHTML = suggestions.length
    ? suggestions.slice(0, 3).map((user) => `
      <article class="friends-suggestion-card">
        ${avatarMarkup(user, "friend-avatar")}
        <div>
          <strong>${user.name}</strong>
          <span>@${user.slug || user.id}</span>
          <small>${user.mutualFriends || 0} amigos em comum</small>
        </div>
        <button type="button" data-friends-add="${user.id}">Adicionar</button>
      </article>
    `).join("")
    : `<div class="empty-state">Sem sugestoes no momento.</div>`;

  renderFriendsPageDiscovery();
}

function relationshipLabel(status) {
  const labels = {
    friend: "Amigo",
    pending_sent: "Pendente",
    pending_received: "Responder",
    none: "Adicionar"
  };
  return labels[status] || "Adicionar";
}

function renderFriendsPageDiscovery() {
  const results = byId("friendsPlayerSearchResults");
  if (!results) return;
  const query = String(state.friendsPlayerSearch?.q || "").trim();
  const input = byId("friendsPlayerSearchInput");
  if (input && input.value !== query) input.value = query;

  if (query.length < 2) {
    results.innerHTML = `<div class="empty-state">Busque outro jogador para adicionar.</div>`;
    return;
  }

  results.innerHTML = (state.searchResults || []).length
    ? state.searchResults.slice(0, 5).map((user) => `
      <article class="friend discovery-item social-person-row">
        <div class="friend-main">
          ${avatarMarkup(user, "friend-avatar")}
          <div class="friend-meta">
            <strong>${profileLink(user.slug, user.name)}</strong>
            <span>@${user.slug || user.id}</span>
          </div>
        </div>
        <button class="social-add-button" type="button" data-friends-add="${user.id}" ${user.status !== "none" ? "disabled" : ""} aria-label="${relationshipLabel(user.status)}" title="${relationshipLabel(user.status)}">
          +
        </button>
      </article>
    `).join("")
    : `<div class="empty-state">Busque outro jogador para adicionar.</div>`;
}

function renderFriendDiscovery() {
  state.searchResults ||= [];
  state.friendRequests ||= { incoming: [], outgoing: [] };
  state.friendRequests.incoming ||= [];
  const results = byId("playerSearchResults");
  const requests = byId("friendRequestsList");

  if (!results || !requests) return;

  results.innerHTML = state.searchResults.length
    ? state.searchResults
      .map((user) => `
        <article class="friend discovery-item social-person-row">
          <div class="friend-main">
            ${avatarMarkup(user, "friend-avatar")}
            <div class="friend-meta">
              <strong>${profileLink(user.slug, user.name)}</strong>
              <span>@${user.slug || user.id}</span>
            </div>
          </div>
          <button class="social-add-button" type="button" data-add-friend="${user.id}" ${user.status !== "none" ? "disabled" : ""} aria-label="${relationshipLabel(user.status)}">
            +
          </button>
        </article>
      `)
      .join("")
    : `<div class="empty-state">Busque outro jogador para adicionar.</div>`;

  requests.innerHTML = state.friendRequests.incoming.length
    ? state.friendRequests.incoming
      .map((request) => `
        <article class="friend request-item social-person-row">
          <div class="friend-main">
            ${avatarMarkup(request.from, "friend-avatar")}
            <div class="friend-meta">
              <strong>${request.from.name}</strong>
              <span>${request.mutualFriends || 0} amigo${(request.mutualFriends || 0) === 1 ? "" : "s"} em comum</span>
            </div>
          </div>
          <div class="request-actions">
            <button class="request-accept-button" type="button" data-request-action="accept" data-request-id="${request.id}" aria-label="Aceitar">&#10003;</button>
            <button class="request-decline-button" type="button" data-request-action="decline" data-request-id="${request.id}" aria-label="Recusar">x</button>
          </div>
        </article>
      `)
      .join("")
    : `<div class="empty-state">Nenhum pedido pendente.</div>`;
}

const COMMUNITY_CATEGORIES = [
  { key: "", label: "Todos", image: "/assets/categories/all.png" },
  { key: "FPS", label: "FPS", image: "/assets/categories/fps.png" },
  { key: "Battle Royale", label: "Battle Royale", image: "/assets/categories/battle-royale.png" },
  { key: "RPG", label: "RPG", image: "/assets/categories/rpg.png" },
  { key: "MOBA", label: "MOBA", image: "/assets/categories/moba.png" },
  { key: "Indie", label: "Indie", image: "/assets/categories/indie.png" }
];

function communityOnlineCount(community) {
  return Math.max(1, Math.round((community.membersCount || 0) * 0.28) + (community.friendMembers || 0));
}

function communityVisualClass(community) {
  const value = String(`${community.category || ""} ${community.game || ""} ${community.name || ""}`).toLowerCase();
  if (value.includes("fortnite")) return "fortnite";
  if (value.includes("valorant")) return "valorant";
  if (value.includes("minecraft")) return "minecraft";
  if (value.includes("rocket")) return "rocket";
  if (value.includes("warzone") || value.includes("call of duty")) return "warzone";
  return "default";
}

function communityCoverImage(community) {
  const customBanner = community.banner || community.cover || "";
  if (customBanner) return customBanner;
  const value = String(`${community.category || ""} ${community.game || ""} ${community.name || ""}`).toLowerCase();
  if (value.includes("fortnite")) {
    return "https://cdn2.unrealengine.com/fortnite-save-the-world-frostnite-special-delivery-banner-jpg-1920x1080-e3afc4b9eee2.jpg";
  }
  if (value.includes("elden ring")) {
    return "https://cdn.akamai.steamstatic.com/steam/apps/1245620/header.jpg";
  }
  if (value.includes("rocket league")) {
    return "https://cdn.akamai.steamstatic.com/steam/apps/252950/header.jpg";
  }
  if (value.includes("valorant")) {
    return "https://cmsassets.rgpub.io/sanity/images/dsfx7636/news_live/8f0df8efd5b986039cd37a4d5f3bf31b815d0c54-3840x2160.jpg";
  }
  return "";
}

function communityLogoImage(community) {
  const customLogo = community.avatar || community.photo || community.logo || community.image || "";
  if (customLogo) return customLogo;
  const value = String(`${community.category || ""} ${community.game || ""} ${community.name || ""}`).toLowerCase();
  if (value.includes("fortnite")) {
    return "https://cdn.simpleicons.org/fortnite/FFFFFF";
  }
  if (value.includes("elden ring")) {
    return "https://cdn.akamai.steamstatic.com/steam/apps/1245620/logo.png";
  }
  if (value.includes("rocket league")) {
    return "https://cdn.akamai.steamstatic.com/steam/apps/252950/logo.png";
  }
  if (value.includes("valorant")) {
    return "https://cdn.simpleicons.org/valorant/FFFFFF";
  }
  return "";
}

function communityIconMarkup(community, className = "community-mini-icon") {
  const logo = communityLogoImage(community);
  const visualClass = communityVisualClass(community);
  if (logo) {
    return `<span class="${className} community-cover-${visualClass} has-image"><img src="${logo}" alt="${community.game || community.name}" onerror="this.remove(); this.parentElement.classList.remove('has-image'); this.parentElement.textContent='${initials(community.name)}';"></span>`;
  }
  return `<span class="${className} community-cover-${visualClass}">${initials(community.name)}</span>`;
}

function communityCountLabel(value, short = false) {
  const count = Number(value || 0);
  if (short && count >= 1000) return `${(count / 1000).toFixed(count >= 10000 ? 1 : 1).replace(".", ",")}K`;
  return count.toLocaleString("pt-BR");
}

function isCommunitySystemPost(post) {
  const text = String(post?.text || "").toLowerCase();
  return post?.system === true
    || post?.type === "system"
    || text.includes("entrou na comunidade")
    || text.includes("criou a comunidade");
}

function communityActionButton(community, compact = false) {
  if (community.joined) {
    return compact
       ? `<a class="community-open-button" href="${communityPath(community.id)}">Abrir</a>`
      : `<button class="community-leave-button" type="button" data-leave-community="${community.id}">Sair</button>`;
  }
  const label = community.requestedJoin
    ? "Pedido enviado"
    : (community.joinMode === "approval" ? "Solicitar" : "Entrar");
  return `<button class="community-join-button" type="button" data-join-community="${community.id}" ${community.requestedJoin ? "disabled" : ""}>${label}</button>`;
}

function communityCard(community) {
  const reason = community.friendMembers > 0
     ? `${community.friendMembers} amigo${community.friendMembers > 1 ? "s" : ""} participa${community.friendMembers > 1 ? "m" : ""}`
    : `Baseada em ${community.game}`;
  const tags = (community.tags || []).slice(0, 3);
  const coverImage = communityCoverImage(community);
  return `
    <article class="community-card community-featured-card">
      <a class="community-card-cover community-cover-${communityVisualClass(community)}" href="${communityPath(community.id)}" aria-label="${community.name}" ${coverImage ? `style="--community-cover-image: url('${coverImage}')"` : ""}>
        <span>${community.game || community.name}</span>
      </a>
      <div class="community-card-body">
        <div class="community-featured-top">
          <div>
            <strong>${communityLink(community)}</strong>
            <p>${community.description || reason}</p>
          </div>
        </div>
        <div class="community-tags">
          ${tags.length ? tags.map((tag) => `<span>${tag}</span>`).join("") : `<span>${community.game}</span>`}
        </div>
      </div>
      <div class="community-featured-stats">
        <span><strong>${communityCountLabel(community.membersCount, true)}</strong>membros</span>
        <span><i aria-hidden="true"></i><strong>${communityCountLabel(communityOnlineCount(community), true)}</strong>online</span>
      </div>
      <div class="community-featured-action">
        ${communityActionButton(community)}
      </div>
    </article>
  `;
}

function communitySideCard(community, mode = "mine", index = null) {
  if (mode === "trending") {
    return `
      <article class="community-trending-row">
        <span class="community-rank">${index + 1}</span>
        ${communityIconMarkup(community)}
        <a href="${communityPath(community.id)}">${community.name}</a>
        <span>${communityOnlineCount(community).toLocaleString("pt-BR")} online</span>
      </article>
    `;
  }
  return `
    <article class="community-side-row">
      ${communityIconMarkup(community)}
      <div>
        <a href="${communityPath(community.id)}">${community.name}</a>
        <span>${mode === "mine" ? `${communityOnlineCount(community).toLocaleString("pt-BR")} online` : `${communityCountLabel(community.membersCount)} membros`}</span>
      </div>
      ${mode === "mine"
     ? `<span class="community-side-count">${Math.max(1, community.pendingCount || Math.min(12, community.membersCount || 1))}</span>`
    : communityActionButton(community, true)}
    </article>
  `;
}

function renderCommunityCategories() {
  const container = byId("communityCategoryGrid");
  if (!container) return;
  const communities = state.communities || [];
  const activeQuery = String(state.communitySearch?.q || byId("communitySearchInput")?.value || "").trim().toLowerCase();
  container.innerHTML = COMMUNITY_CATEGORIES.map((category) => {
    const count = category.key
      ? communities.filter((community) => [community.name, community.game, community.category, ...(community.tags || [])].join(" ").toLowerCase().includes(category.key.toLowerCase())).length
      : communities.length;
    const active = (!category.key && !activeQuery) || (category.key && activeQuery === category.key.toLowerCase());
    return `
      <button class="community-category-card ${active ? "active" : ""}" type="button" data-community-category="${category.key}">
        <span class="community-category-art"><img src="${category.image}" alt=""></span>
        <strong>${category.label}</strong>
        <small>${count.toLocaleString("pt-BR")} comunidades</small>
      </button>
    `;
  }).join("");
}

function communitySearchIsActive() {
  return Boolean(String(state.communitySearch?.q || "").trim());
}

function communityMatchesSearch(community, query) {
  const normalizedQuery = String(query || "").trim().toLowerCase();
  if (!normalizedQuery) return false;
  return [
    community.name,
    community.game,
    community.category,
    community.description,
    ...(community.tags || [])
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase()
    .includes(normalizedQuery);
}

function renderCommunitySearchPanel() {
  const panel = byId("communitySearchPanel");
  const label = byId("communitySearchLabel");
  const results = byId("communitySearchPanelResults");
  if (!panel || !results) return;

  const query = String(state.communitySearch?.q || "").trim();
  panel.hidden = !query;
  if (!query) {
    results.innerHTML = "";
    if (label) label.textContent = "";
    return;
  }

  if (label) label.textContent = query;
  const communities = (state.communities || []).filter((community) => communityMatchesSearch(community, query));
  results.innerHTML = communities.length
    ? communities.slice(0, 12).map((community) => `
      <a class="feed-search-item community-search-result-row" href="${communityPath(community.id)}">
        <strong>${escapeAttr(community.name)}</strong>
        <span>${escapeAttr(community.game || community.category || "Comunidade")} - ${communityCountLabel(community.membersCount)}</span>
      </a>
    `).join("")
    : `<div class="feed-search-empty">Nenhuma comunidade encontrada.</div>`;
}

function renderCommunities() {
  state.communities ||= [];
  state.suggestedCommunities ||= [];
  state.communityFeed ||= [];
  const searchResults = byId("communitySearchResults");
  const suggested = byId("suggestedCommunities");
  const joined = byId("joinedCommunities");
  const feed = byId("communityFeed");
  const trending = byId("communityTrendingList");

  if (!searchResults || !suggested || !joined || !feed) return;

  renderCommunitySearchPanel();

  joined.innerHTML = state.joinedCommunities.length
    ? state.joinedCommunities.slice(0, 5).map((community) => communitySideCard(community, "mine")).join("")
    : `<div class="empty-state">Voce ainda nao entrou em nenhuma comunidade.</div>`;

  const postSelect = byId("communityPostSelect");
  const postInput = byId("communityPostInput");
  if (postSelect && postInput) {
    postSelect.innerHTML = state.joinedCommunities.length
      ? state.joinedCommunities.map((community) => `<option value="${community.id}">${community.name}</option>`).join("")
      : `<option value="">Entre em uma comunidade</option>`;
    postInput.disabled = !state.joinedCommunities.length;
    postSelect.disabled = !state.joinedCommunities.length;
  }

  searchResults.innerHTML = state.communities.length
    ? state.communities.slice(0, 8).map(communityCard).join("")
    : `<div class="empty-state">Nenhuma comunidade encontrada.</div>`;

  suggested.innerHTML = state.suggestedCommunities.length
    ? state.suggestedCommunities.slice(0, 4).map((community) => communitySideCard(community, "suggested")).join("")
    : `<div class="empty-state">Entre em mais comunidades ou adicione jogos ao perfil.</div>`;

  if (trending) {
    trending.innerHTML = [...state.communities]
      .sort((a, b) => communityOnlineCount(b) - communityOnlineCount(a))
      .slice(0, 5)
      .map((community, index) => communitySideCard(community, "trending", index))
      .join("");
  }

  renderCommunityCategories();

  const visibleCommunityFeed = state.communityFeed.filter((post) => !isCommunitySystemPost(post));
  feed.innerHTML = visibleCommunityFeed.length
    ? visibleCommunityFeed.map((post) => renderFeedPostCard({ ...post, feedSource: "community" })).join("")
    : `<div class="empty-state">Entre em uma comunidade para acompanhar o feed dela.</div>`;
}

function conversationMessages(friendId) {
  return Array.isArray(state.conversations?.[friendId]) ? state.conversations[friendId] : [];
}

function conversationFallbackName(friendId, messages = conversationMessages(friendId)) {
  const incoming = [...messages].reverse().find((message) => message.from && message.from !== "me");
  return incoming?.from || "Chat antigo";
}

function conversationFriend(friendId) {
  if (friendId === "lobbychat-official") return { id: friendId, name: "LobbyChat", game: "Canal oficial", online: false, isOfficial: true };
  const friend = state.friends.find((item) => item.id === friendId);
  if (friend) return friend;
  const group = (state.privateGroups || []).find((item) => item.id === friendId);
  if (group) return group;
  return {
    id: friendId,
    name: conversationFallbackName(friendId),
    game: "Conversa salva",
    online: false
  };
}

function normalizeLocalConversations() {
  const friendByUserId = new Map();
  state.friends = state.friends.filter((friend) => {
    if (!friend.userId) return friend.id === "luna";
    if (friendByUserId.has(friend.userId)) {
      const canonical = friendByUserId.get(friend.userId);
      if (state.conversations[friend.id]?.length) {
        state.conversations[canonical.id] ||= [];
        state.conversations[canonical.id].push(...state.conversations[friend.id]);
        delete state.conversations[friend.id];
      }
      return false;
    }
    friendByUserId.set(friend.userId, friend);
    return true;
  });

  Object.keys(state.conversations || {}).forEach((friendId) => {
    if (friendId === "luna") return;
    if (friendId.startsWith("group-")) return;
    const fallbackName = conversationFallbackName(friendId);
    const realFriend = state.friends.find((friend) =>
      friend.userId && (friend.id === friendId || friend.name === fallbackName)
    );
    if (!realFriend || realFriend.id === friendId) return;
    state.conversations[realFriend.id] ||= [];
    state.conversations[realFriend.id].push(...state.conversations[friendId]);
    delete state.conversations[friendId];
  });
}

function conversationEntries() {
  normalizeLocalConversations();
  const ids = new Set([
    ...state.friends.map((friend) => friend.id),
    ...(state.privateGroups || []).map((group) => group.id),
    ...Object.keys(state.conversations || {})
  ]);

  return [...ids]
    .map((friendId) => {
      const messages = conversationMessages(friendId);
      const lastMessage = messages[messages.length - 1] || null;
      const lastTime = lastMessage?.sentAt ? new Date(lastMessage.sentAt).getTime() : 0;
      return {
        friend: conversationFriend(friendId),
        messages,
        lastMessage,
        lastTime: Number.isNaN(lastTime) ? 0 : lastTime
      };
    })
    .sort((a, b) =>
      Number(Boolean(b.lastMessage)) - Number(Boolean(a.lastMessage)) ||
      b.lastTime - a.lastTime ||
      a.friend.name.localeCompare(b.friend.name, "pt-BR")
    );
}

function renderConversations() {
  const query = String(byId("messageSearchInput")?.value || "").trim().toLowerCase();
  const available = conversationEntries().filter(({ friend, lastMessage }) => {
    if (!query) return true;
    return String(friend.name || "").toLowerCase().includes(query) ||
      String(friend.slug || "").toLowerCase().includes(query) ||
      (friend.isGroup && (friend.members || []).some((member) => String(member.name || "").toLowerCase().includes(query) || String(member.slug || "").toLowerCase().includes(query))) ||
      String(lastMessage?.text || "").toLowerCase().includes(query);
  });
  if (!available.some((entry) => entry.friend.id === state.activeConversation) && available[0]) {
    state.activeConversation = available[0].friend.id;
  }

  byId("conversationList").innerHTML = available.length
    ? available
      .map(({ friend, lastMessage }) => `
        <button class="conversation ${friend.isGroup ? "is-group-conversation" : ""} ${friend.isOfficial ? "is-official-conversation" : ""} ${state.activeConversation === friend.id ? "active" : ""}" type="button" data-conversation="${escapeAttr(friend.id)}">
          ${avatarMarkup(friend, `conversation-avatar${friend.isGroup ? " group-chat-avatar" : ""}`)}
          <span class="conversation-meta">
            <strong>${friend.isGroup || friend.isOfficial ? escapeAttr(friend.name) : profileLink(friend.slug, friend.name)} <small class="conversation-presence ${friend.isGroup || friend.isOfficial ? "offline" : friend.online ? "online" : "offline"}">${friend.isOfficial ? "Canal oficial" : friend.isGroup ? `${friend.memberCount || friend.members?.length || 0} pessoas` : friend.online ? "Online" : "Offline"}</small></strong>
            <span class="conversation-preview">${lastMessage ? `${friend.isGroup && lastMessage.from !== "me" ? `${escapeAttr(lastMessage.from)}: ` : ""}${escapeAttr(lastMessage.text || (lastMessage.image?.url ? "Imagem" : (lastMessage.emoji?.name || "Emoji")))}` : (friend.isGroup ? "Grupo criado" : friend.online ? "Online agora" : "Comece uma conversa")}</span>
          </span>
          <span class="conversation-time">${lastMessage?.sentAt ? timeLabel(lastMessage.sentAt) : (friend.online ? "agora" : "")}</span>
          ${state.unreadMessages[friend.id] ? `<span class="conversation-unread">${state.unreadMessages[friend.id] > 99 ? "99+" : state.unreadMessages[friend.id]}</span>` : ""}
        </button>
      `)
      .join("")
    : `<div class="empty-state">Adicione amigos para iniciar novas mensagens.</div>`;

  const friend = conversationFriend(state.activeConversation);
  const isOfficial = Boolean(friend?.isOfficial);
  const messages = conversationMessages(state.activeConversation);
  byId("chatName").innerHTML = !friend?.isGroup && friend?.slug ? profileLink(friend.slug, friend.name) : escapeAttr(friend?.name || "Mensagem");
  const chatStatus = byId("chatStatus");
  chatStatus.textContent = isOfficial ? "Canal oficial · somente comunicados" : friend?.isGroup
    ? `${friend.memberCount || friend.members?.length || 0} participantes${friend.members?.length ? ` · ${(friend.members || []).map((member) => member.name).join(", ")}` : ""}`
    : state.typingByFriend[state.activeConversation]
    ? "Digitando..."
    : (friend?.online ? "Online agora" : "Offline");
  chatStatus.classList.toggle("is-online", Boolean(friend?.online));
  byId("chatWindow")?.classList.toggle("is-official-conversation", isOfficial);
  const composer=byId("messageForm"),officialNotice=byId("officialChatNotice");
  if(composer)composer.hidden=isOfficial;
  if(officialNotice)officialNotice.hidden=!isOfficial;
  byId("chatMessages").innerHTML = messages.length
    ? messages
      .map((message) => `
      <article class="chat-message-row ${message.from === "me" ? "is-own" : ""} ${isOfficial ? "is-official-message" : ""}" data-message-id="${escapeAttr(message.id || "")}" data-friend-id="${escapeAttr(state.activeConversation)}">
        ${isOfficial ? "" : `<div class="message-hover-actions">
          <button type="button" data-message-inline-action="react" aria-label="Reagir à mensagem" aria-expanded="false">☺</button>
          <button type="button" data-message-inline-action="reply" aria-label="Responder à mensagem">↶</button>
          <button class="message-menu-toggle" type="button" aria-label="Opções da mensagem" aria-haspopup="menu" aria-expanded="false">⋮</button>
          <div class="message-action-menu" role="menu" hidden>
            <div class="message-menu-timestamp">${escapeAttr(message.sentAt ? new Date(message.sentAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : "agora")}${message.editedAt ? " · Editado" : (message.from === "me" ? ` · ${message.readAt ? "lida" : "enviada"}` : "")}</div>
            ${canEditDirectMessage(message) ? '<button type="button" role="menuitem" data-message-action="edit"><span aria-hidden="true">✎</span>Editar</button>' : ""}
            <button type="button" role="menuitem" data-message-action="forward" ${friend?.isGroup ? 'disabled title="Encaminhar mensagens de grupo ainda não está disponível."' : ""}><span aria-hidden="true">➤</span>Encaminhar</button>
            <button type="button" role="menuitem" data-message-action="copy" ${message.text || message.image?.url || message.emoji ? "" : "disabled"}><span aria-hidden="true">▢</span>Copiar</button>
            <button type="button" role="menuitem" data-message-action="pin"><span aria-hidden="true">⌖</span>${message.pinned ? "Desafixar" : "Fixar"}</button>
            <button type="button" role="menuitem" class="is-danger" data-message-action="report" ${message.from === "me" ? 'disabled title="Você não pode denunciar sua própria mensagem."' : ""}><span aria-hidden="true">⚑</span>Denunciar</button>
          </div>
          <div class="message-reaction-picker" hidden>
            <div class="message-reaction-quick">${["❤️", "😂", "😮", "😢", "😡", "👍"].map((emoji) => `<button type="button" data-reaction-emoji="${emoji}" aria-label="Reagir com ${emoji}">${emoji}</button>`).join("")}<button type="button" data-reaction-more aria-label="Mais reações">＋</button></div>
            <div class="message-reaction-more" hidden>${["👎", "🔥", "🎉", "👏", "🥰", "🙏", "💯", "😎", "🤔", "😭", "💀", "✨", "🙌", "🤝"].map((emoji) => `<button type="button" data-reaction-emoji="${emoji}" aria-label="Reagir com ${emoji}">${emoji}</button>`).join("")}</div>
          </div>
        </div>`}
        <div class="bubble ${message.from === "me" ? "me" : ""} ${message.image?.url ? "has-image" : ""} ${chatEmojiImage(message.emoji) ? "has-emoji" : ""} ${message.pinned ? "is-pinned" : ""}">
          ${isOfficial && message.from !== "me" ? '<span class="official-message-author">LobbyChat · Equipe oficial</span>' : ""}
          ${friend?.isGroup && message.from !== "me" ? `<span class="group-message-author">${escapeAttr(message.from || "Participante")}</span>` : ""}
          ${message.forwardedFrom ? '<span class="message-forwarded-label">Encaminhada</span>' : ""}
          ${message.pinned ? '<span class="message-pinned-label">⌖ Fixada</span>' : ""}
          ${message.replyTo ? `<div class="message-reply-quote"><strong>${escapeAttr(message.replyTo.author || "Mensagem")}</strong><span>${escapeAttr(message.replyTo.text || "[mensagem]")}</span></div>` : ""}
          ${message.image?.url ? `
            <button class="chat-image-button" type="button" data-media-src="${escapeAttr(message.image.url)}" data-media-alt="Imagem enviada no chat">
              <img class="chat-image" src="${escapeAttr(message.image.url)}" alt="Imagem enviada no chat">
            </button>
          ` : ""}
          ${chatEmojiImage(message.emoji) ? `<img class="chat-emoji-sticker" src="${escapeAttr(chatEmojiImage(message.emoji))}" alt="${escapeAttr(message.emoji.name || "Emoji")}">` : ""}
          ${message.text ? `<span class="bubble-message-text">${escapeAttr(message.text).replace(/\r?\n/g, "<br>")}</span>` : ""}
          <small class="bubble-meta">
            ${timeLabel(message.sentAt)}
            ${message.from === "me" ? ` - ${message.readAt ? "lida" : "enviada"}` : ""}
          </small>
        </div>
        ${Object.entries(message.reactions || {}).filter(([, users]) => Array.isArray(users) && users.length).length ? `<div class="message-reaction-list">${Object.entries(message.reactions || {}).filter(([, users]) => Array.isArray(users) && users.length).map(([emoji, users]) => `<button type="button" class="message-reaction ${users.some((id) => String(id) === String(state.user?.id)) ? "is-picked" : ""}" data-reaction-emoji="${escapeAttr(emoji)}" aria-label="${users.length} reação(ões) com ${escapeAttr(emoji)}">${escapeAttr(emoji)}${users.length > 1 ? ` <span>${users.length}</span>` : ""}</button>`).join("")}</div>` : ""}
        </article>
      `)
      .join("")
    : `<div class="empty-state">Envie uma mensagem para iniciar este chat.</div>`;
  const replyPreview = byId("chatReplyPreview");
  if (replyPreview && !state.replyTargetMessage) replyPreview.hidden = true;
  byId("chatMessages").scrollTop = byId("chatMessages").scrollHeight;

  renderChatDetails(friend, messages);
}

function renderChatDetails(friend, messages = []) {
  const summary = byId("chatDetailsSummary");
  const about = byId("chatDetailsAbout");
  const mediaGrid = byId("chatMediaGrid");
  const mediaCount = byId("chatMediaCount");
  if (!summary || !about || !mediaGrid || !mediaCount) return;

  const memberDate = friend?.createdAt
    ? new Date(friend.createdAt).toLocaleDateString("pt-BR")
    : "20/05/2024";
  const avatar = avatarMarkup(friend || { name: "Mensagem" }, "chat-details-avatar");
  summary.innerHTML = `
    ${avatar}
    <strong>${friend?.name || "Mensagem"}</strong>
    <span>${friend?.online ? "Online agora" : "Offline"}</span>
  `;
  about.innerHTML = `
    <p>Membro desde ${memberDate}</p>
    <p>ID: @${friend?.slug || String(friend?.id || "usuario").toLowerCase()}</p>
  `;
  const media = messages.filter((message) => message.image?.url).reverse();
  mediaCount.textContent = String(media.length);
  mediaGrid.innerHTML = media.length
    ? media.map((message) => `
      <button class="chat-media-thumb" type="button" data-media-src="${escapeAttr(message.image.url)}" data-media-type="${String(message.image.mimeType||'').startsWith('video/')?'video':'image'}" data-media-alt="Midia enviada">
        ${String(message.image.mimeType||'').startsWith('video/')?`<video src="${escapeAttr(message.image.url)}" muted playsinline preload="metadata"></video>`:`<img src="${escapeAttr(message.image.url)}" alt="Midia enviada">`}
      </button>
    `).join("")
    : `<div class="chat-media-empty">Nenhuma midia enviada ainda.</div>`;
  window.updateChatDetailsPreferences?.();
}

function unreadTotal() {
  return Object.values(state.unreadMessages).reduce((total, count) => total + count, 0);
}

function renderUnreadBadge() {
  const badge = byId("messageUnreadBadge");
  if (!badge) return;
  const total = unreadTotal();
  badge.textContent = total > 99 ? "99+" : String(total);
  badge.classList.toggle("show", total > 0);
}

function clearUnread(friendId) {
  if (!friendId || !state.unreadMessages[friendId]) return;
  delete state.unreadMessages[friendId];
  renderUnreadBadge();
}

function addUnread(friendId) {
  state.unreadMessages[friendId] = (state.unreadMessages[friendId] || 0) + 1;
  renderUnreadBadge();
}

function addRealtimeMessage(friendId, message, incoming = message.from !== "me", fromUser = null) {
  if (incoming && friendId.startsWith("group-") && fromUser) {
    const group = (state.privateGroups || []).find((item) => item.id === friendId);
    if (group) {
      group.members ||= [];
      if (!group.members.some((member) => String(member.id) === String(fromUser.id))) group.members.push(fromUser);
    }
  }
  if (incoming && fromUser && !friendId.startsWith("group-") && !state.friends.some((friend) => friend.id === friendId)) {
    state.friends.push({
      id: friendId,
      userId: fromUser.id,
      slug: fromUser.slug,
      name: fromUser.name,
      avatar: fromUser.avatar,
      game: fromUser.mainGame || "Jogando agora",
      online: true
    });
  }

  const messagesPageOpen = document.querySelector('[data-page="messages"]')?.classList.contains("active");
  if (incoming && friendId.startsWith("group-") && messagesPageOpen && state.activeConversation === friendId) {
    clearUnread(friendId);
    state.socket?.emit("message:read", { friendId });
  } else if (incoming && friendId.startsWith("group-")) {
    if (!state.chatPreferences?.[friendId]?.muted) addUnread(friendId);
  } else if (incoming && (!document.querySelector('[data-page="messages"]')?.classList.contains("active") || state.activeConversation !== friendId)) {
    if (!state.chatPreferences?.[friendId]?.muted) addUnread(friendId);
  } else if (incoming) {
    clearUnread(friendId);
    state.socket?.emit("message:read", { friendId });
    api(`/api/messages/${friendId}/read`, { method: "POST" }).catch(() => {});
  }

  state.conversations[friendId] ||= [];
  const exists = state.conversations[friendId].some((item) =>
    item.sentAt && message.sentAt && item.sentAt === message.sentAt && item.text === message.text && item.from === message.from
  );
  if (!exists) {
    state.conversations[friendId].push(message);
  }
  renderConversations();
}

function notificationIcon(type) {
  const svg = {
    like: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-7.5-4.5-9.6-9.2C.8 8.2 2.6 4.5 6.4 4.5c2 0 3.6 1.1 4.5 2.5.9-1.4 2.5-2.5 4.5-2.5 3.8 0 5.6 3.7 4 7.3C19.5 16.5 12 21 12 21Z"/></svg>`,
    comment: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5.8A3.8 3.8 0 0 1 7.8 2h8.4A3.8 3.8 0 0 1 20 5.8v5.4a3.8 3.8 0 0 1-3.8 3.8H10l-5.3 4.2A1 1 0 0 1 3 18.4V5.8Zm4-.8a2 2 0 0 0-2 2v8.9l3-2.4a1 1 0 0 1 .6-.2h6.6a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2H8Z"/></svg>`,
    follow: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.5 12a4.5 4.5 0 1 1 0-9 4.5 4.5 0 0 1 0 9Zm0 2c3.7 0 6.8 2 7.4 5.2.1.6-.4 1.1-1 1.1H3.1c-.6 0-1.1-.5-1-1.1C2.7 16 5.8 14 9.5 14Zm8.5-5V6h2v3h3v2h-3v3h-2v-3h-3V9h3Z"/></svg>`,
    friend: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.5 11a4 4 0 1 1 0-8 4 4 0 0 1 0 8Zm0 2c3.2 0 5.9 1.8 6.4 4.6.1.6-.4 1.1-1 1.1H3.1c-.6 0-1.1-.5-1-1.1C2.6 14.8 5.3 13 8.5 13Zm8.6-1.2a3.4 3.4 0 1 1 0-6.8 3.4 3.4 0 0 1 0 6.8Zm.1 1.7c2.4 0 4.4 1.3 4.8 3.4.1.6-.3 1.1-.9 1.1h-3.7c-.2-1.8-1.1-3.3-2.5-4.3.7-.1 1.5-.2 2.3-.2Z"/></svg>`,
    mention: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a10 10 0 1 0 5.2 18.5l-1-1.7A8 8 0 1 1 20 12v1.2c0 1-.6 1.8-1.5 1.8S17 14.2 17 13.2V8h-2v.8A4.2 4.2 0 1 0 15 14c.5 1.7 1.8 2.7 3.5 2.7 2 0 3.5-1.5 3.5-3.5V12A10 10 0 0 0 12 2Zm0 12.2a2.2 2.2 0 1 1 0-4.4 2.2 2.2 0 0 1 0 4.4Z"/></svg>`,
    community: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 11a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7Zm8 0a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7ZM8 13c2.8 0 5 1.5 5.6 3.7.2.7-.3 1.3-1 1.3H3.4c-.7 0-1.2-.6-1-1.3C3 14.5 5.2 13 8 13Zm8 0c2.8 0 5 1.5 5.6 3.7.2.7-.3 1.3-1 1.3h-4.9a5.6 5.6 0 0 0-2.1-3.8c.7-.8 1.5-1.2 2.4-1.2Z"/></svg>`,
    badge: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2 2.6 5.4 6 .9-4.3 4.2 1 6-5.3-2.8-5.3 2.8 1-6-4.3-4.2 6-.9L12 2Z"/></svg>`,
    store: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7V6a5 5 0 0 1 10 0v1h3l-1.1 13H5.1L4 7h3Zm2 0h6V6a3 3 0 0 0-6 0v1Zm0 3v2H7v-2h2Zm8 0v2h-2v-2h2Z"/></svg>`,
    general: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 4h2v10h-2V4Zm0 12h2v3h-2v-3Z"/></svg>`
  };
  if (svg[type]) return svg[type];
  const icons = {
    message: "",
    general: svg.general
  };
  return icons[type] || icons.general;
}

function notificationCategory(type) {
  if (type === "mention") return "mentions";
  if (["like", "comment", "follow"].includes(type)) return "interactions";
  if (type === "friend") return "friendships";
  return "system";
}

function notificationTypeClass(type) {
  return `notification-type-${notificationCategory(type)} notification-kind-${type || "general"}`;
}

function notificationStoreItemImage(notification) {
  if (notification.entityMedia?.url) return notification.entityMedia.url;
  if (notification.type !== "store") return "";
  const storeItemIds = Array.isArray(notification.storeItemIds) ? notification.storeItemIds : [];
  const knownFrame = Object.values(PROFILE_FRAME_ITEMS).find((frame) =>
    storeItemIds.includes(frame.id)
    || String(notification.entityName || "").includes(frame.name)
    || String(notification.text || "").includes(frame.name)
  );
  return knownFrame?.image || Object.values(PROFILE_FRAME_ITEMS)[0]?.image || "";
}

function notificationAvatar(notification) {
  const storeItemImage = notificationStoreItemImage(notification);
  if (notification.type === "store" && storeItemImage) {
    return `<span class="notification-icon notification-avatar notification-store-item"><img src="${escapeAttr(storeItemImage)}" alt="${escapeAttr(notification.entityName || "Item comprado")}"></span>`;
  }
  if (notification.type === "community" && notification.entityAvatar) {
    return `<span class="notification-icon notification-avatar"><img src="${notification.entityAvatar}" alt="${notification.entityName || "Comunidade"}"></span>`;
  }
  if (notification.type === "badge" && notification.entityAvatar) {
    return `<span class="notification-icon notification-avatar notification-badge-avatar"><img src="${notification.entityAvatar}" alt="${notification.entityName || "Badger"}"></span>`;
  }
  if (notification.type === "party" && notification.entityAvatar) {
    return `<span class="notification-icon notification-avatar notification-party-avatar"><img src="${escapeAttr(notification.entityAvatar)}" alt="${escapeAttr(`Lobby Party ${notification.entityName || "jogo"}`)}"></span>`;
  }
  if (notification.actorAvatar) {
    return `<span class="notification-icon notification-avatar"><img src="${notification.actorAvatar}" alt=""></span>`;
  }
  return `<span class="notification-icon">${notificationIcon(notification.type)}</span>`;
}

function filteredNotifications() {
  const filter = state.notificationsPage?.filter || "all";
  return (state.notifications || []).filter((notification) => {
    if (notification.type === "message") return false;
    return filter === "all" || notificationCategory(notification.type) === filter;
  });
}

function notificationPreview(notification) {
  if (notification.type === "store") return "";
  const media = notification.entityMedia;
  if (!media?.url) return "";
  if (String(media.mimeType || media.type || "").startsWith("video") || media.type === "video") {
    return `
      <span class="notifications-post-preview notifications-video-preview">
        <video src="${media.url}" muted playsinline preload="metadata"></video>
        <i aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg></i>
      </span>
    `;
  }
  return `<span class="notifications-post-preview"><img src="${media.url}" alt="Previa da publicacao"></span>`;
}

function notificationAction(notification) {
  if (notification.type === "follow" && notification.actorId) {
    return `<button class="notifications-row-action" type="button" data-notification-follow="${notification.actorId}" data-notification-id="${notification.id}">Seguir de volta</button>`;
  }
  if (notification.link) {
    return `<button class="notifications-row-action" type="button" data-notification-open="${notification.id}">Ver atividade</button>`;
  }
  return "";
}

function notificationTitle(notification) {
  if (notification.type === "store") {
    const itemName = notification.entityName
      || (state.store.items || []).find((item) => (notification.storeItemIds || []).includes(item.id))?.name
      || "item da loja";
    return `Comprou ${itemName}`;
  }
  return notification.text || "";
}

function renderNotifications() {
  state.notifications ||= [];
  const list = byId("notificationsList");
  const navBadge = byId("notificationUnreadBadge");
  const panelNotifications = state.notifications.filter((notification) => notification.type !== "message");
  const unread = panelNotifications.filter((notification) => !notification.read).length;
  if (navBadge) {
    navBadge.textContent = unread > 9 ? "9+" : String(unread);
    navBadge.classList.toggle("show", unread > 0);
  }
  renderNotificationsPage();
  if (!list) return;
  list.innerHTML = panelNotifications.length
    ? panelNotifications.slice(0, 6).map((notification) => `
      <article class="notification-item ${notification.read ? "" : "unread"}">
        ${notificationAvatar(notification)}
        <div>
          <strong>${notificationTitle(notification)}</strong>
          <small>ha ${timeLabel(notification.createdAt)}</small>
        </div>
      </article>
    `).join("")
    : `<div class="empty-state">Nada novo por enquanto.</div>`;
  renderProfilePanels();
}

function renderNotificationsPage() {
  const page = byId("notificationsPage");
  if (!page) return;
  const filter = state.notificationsPage?.filter || "all";
  const limit = state.notificationsPage?.limit || 8;
  const items = filteredNotifications();
  const visibleItems = items.slice(0, limit);

  document.querySelectorAll("[data-notification-filter]").forEach((button) => {
    const active = button.dataset.notificationFilter === filter;
    button.classList.toggle("active", active);
    const mark = button.querySelector("span");
    if (mark) mark.textContent = active ? "✓" : "";
  });

  const list = byId("notificationsPageList");
  if (list) {
    list.innerHTML = visibleItems.length
      ? visibleItems.map((notification) => `
        <article class="notifications-page-item ${notification.read ? "" : "unread"}" data-notification-row="${notification.id}">
          <div class="notifications-page-type ${notificationTypeClass(notification.type)}">${notificationIcon(notification.type)}</div>
          ${notificationAvatar(notification)}
          <div class="notifications-page-copy">
            <strong>${notificationTitle(notification)}</strong>
            ${notification.entityName && !["store", "party"].includes(notification.type) ? `<span>${notification.entityName}</span>` : ""}
            <small>${timeLabel(notification.createdAt)} atras</small>
          </div>
          ${notificationPreview(notification)}
          ${notificationAction(notification)}
          <div class="notifications-menu-wrap">
            <button class="notifications-item-menu" type="button" data-notification-menu="${notification.id}" aria-label="Mais opcoes">...</button>
            <div class="notifications-context-menu" data-notification-menu-panel="${notification.id}" hidden>
              <button type="button" data-notification-read="${notification.id}" ${notification.read ? "disabled" : ""}>
                Marcar como lido
                ${notification.read ? `<span aria-hidden="true">✓</span>` : ""}
              </button>
              <button type="button" data-notification-delete="${notification.id}">Excluir notificacao</button>
            </div>
          </div>
        </article>
      `).join("")
      : `<div class="empty-state">Nenhuma notificacao nesta categoria.</div>`;
  }

  const loadMore = byId("notificationsLoadMoreBtn");
  if (loadMore) loadMore.hidden = visibleItems.length >= items.length;
}

function addNotification(notification) {
  if (!notification) return;
  state.notifications = [notification, ...state.notifications.filter((item) => item.id !== notification.id)].slice(0, 20);
  renderNotifications();
}

function updateFriendPresence(friendId, online) {
  const friend = state.friends.find((item) => item.id === friendId);
  if (!friend) return;
  friend.online = online;
  renderFriends();
  renderFriendsPage();
  renderConversations();
}

function applyPresenceSnapshot(snapshot = []) {
  snapshot.forEach(({ friendId, online }) => {
    const friend = state.friends.find((item) => item.id === friendId);
    if (friend) {
      friend.online = online;
    }
  });
  renderFriends();
  renderFriendsPage();
  renderConversations();
}

function connectRealtime() {
  if (!state.token || typeof io === "undefined") return;
  state.socket?.disconnect();
  state.socket = io(API_URL || window.location.origin, {
    auth: { token: state.token },
    transports: ["websocket", "polling"]
  });
  state.socket.on("connect", () => {
    showToast("Chat em tempo real conectado.");
  });
  state.socket.on("message:new", ({ friendId, message, incoming, fromUser }) => {
    console.log("message:new", friendId, message, incoming);
    addRealtimeMessage(friendId, message, Boolean(incoming), fromUser);
  });
  state.socket.on("message:group-created", ({ group, conversationId, fromUser }) => {
    if (!group || !conversationId) return;
    if (!(state.privateGroups || []).some((item) => item.id === conversationId)) state.privateGroups.push(group);
    if (fromUser) {
      const savedGroup = state.privateGroups.find((item) => item.id === conversationId);
      if (savedGroup) {
        savedGroup.members ||= [];
        if (!savedGroup.members.some((member) => String(member.id) === String(fromUser.id))) savedGroup.members.push(fromUser);
      }
    }
    state.conversations[conversationId] ||= [];
    renderConversations();
    showToast(`Você foi adicionado ao grupo ${group.name}.`);
  });
  state.socket.on("message:typing", ({ friendId, typing }) => {
    state.typingByFriend[friendId] = Boolean(typing);
    if (!typing) {
      delete state.typingByFriend[friendId];
    }
    renderConversations();
  });
  state.socket.on("message:read", ({ friendId, readAt }) => {
    const messages = state.conversations[friendId] || [];
    messages.forEach((message) => {
      if (message.from === "me") {
        message.readAt ||= readAt;
      }
    });
    renderConversations();
  });
  state.socket.on("message:pinned", ({ friendId, messageId, pinned }) => {
    const message = (state.conversations[friendId] || []).find((item) => String(item.id) === String(messageId));
    if (message) {
      message.pinned = Boolean(pinned);
      renderConversations();
    }
  });
  state.socket.on("message:reaction", ({ friendId, messageId, reactions }) => {
    const message = (state.conversations[friendId] || []).find((item) => String(item.id) === String(messageId));
    if (message) {
      message.reactions = reactions || {};
      renderConversations();
    }
  });
  state.socket.on("message:edited", ({ friendId, messageId, text, editedAt }) => {
    const message = (state.conversations[friendId] || []).find((item) => String(item.id) === String(messageId));
    if (message) {
      message.text = text;
      message.editedAt = editedAt;
      renderConversations();
    }
  });
  state.socket.on("notification:new", (notification) => {
    addNotification(notification);
  });
  state.socket.on("presence:update", ({ friendId, online }) => {
    updateFriendPresence(friendId, online);
    renderFriendsPage();
  });
  state.socket.on("presence:snapshot", (snapshot) => {
    applyPresenceSnapshot(snapshot);
  });
  state.socket.on("communities:refresh", async () => {
    await loadCommunities();
  });
  state.socket.on("user:lobbypoints-updated", ({ lobbyPoints, user }) => {
    state.user = {
      ...state.user,
      ...(user || {}),
      lobbyPoints: Number(lobbyPoints ?? user?.lobbyPoints ?? state.user?.lobbyPoints ?? 0)
    };
    persistCurrentSessionUser();
    renderProfile();
    renderStore();
    renderSidebarMenu();
    showToast(`Saldo de LP atualizado: ${lp(state.user.lobbyPoints)} LP.`);
  });
  state.socket.on("session:blocked", ({ reason }) => {
    clearSession();
    renderAll();
    showToast(reason ? `Conta suspensa: ${reason}` : "Sua conta foi suspensa.");
    setRoute("home");
  });
}

function renderAll() {
  renderSidebarMenu();
  renderProfile();
  renderPlatforms();
  renderStats();
  renderFeed();
  renderProfilePosts();
  renderFriends();
  renderFriendsPage();
  renderFriendDiscovery();
  renderCommunities();
  renderNotifications();
  renderConversations();
  renderStore();
  renderAdmin();
  renderSettings();
  syncRenderedAvatarFrames();
}

function deviceIcon(type = "desktop") {
  if (type === "mobile") {
    return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Zm0 3v14h8V5H8Zm3 15h2v1h-2v-1Z"/></svg>`;
  }
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-6v2h3v2H7v-2h3v-2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm0 2v8h16V7H4Z"/></svg>`;
}

function renderSettings() {
  if (!byId("settingsPage")) return;
  const providers = state.user?.authProviders || {};
  const hasPassword = Boolean(state.user?.hasPassword);
  setText("settingsAccountEmail", state.user?.email || "sem email");
  setText("settingsAccountPassword", hasPassword ? "**************" : "Senha nao criada");
  const googleToggle = byId("settingsGoogleToggle");
  const discordToggle = byId("settingsDiscordToggle");
  if (googleToggle) googleToggle.checked = Boolean(providers.google);
  if (discordToggle) discordToggle.checked = Boolean(providers.discord);
  setText("settingsGoogleStatus", providers.google ? "Conectado" : "Desconectado");
  setText("settingsDiscordStatus", providers.discord ? "Conectado" : "Desconectado");

  const list = byId("settingsDeviceList");
  if (list) {
    const sessions = state.settingsSessions?.length
      ? state.settingsSessions
      : [{ id: "current", name: "Este navegador", location: "Sessao atual", lastSeen: "Agora", current: true, type: "desktop" }];
    list.innerHTML = sessions.map((session) => `
      <article class="settings-device-row">
        <span class="settings-device-icon">${deviceIcon(session.type)}</span>
        <div>
          <strong>${session.name || "Dispositivo"}${session.current ? `<span class="settings-device-current">Este dispositivo</span>` : ""}</strong>
          <small>${session.location || "Local desconhecido"} - ${session.lastSeen || "Agora"}</small>
        </div>
        <span class="settings-device-more" aria-hidden="true">...</span>
      </article>
    `).join("");
  }
}

async function loadSettingsSessions() {
  if (!state.token) return;
  try {
    const data = await api("/api/me/sessions");
    state.settingsSessions = data.sessions || [];
    renderSettings();
  } catch {
    state.settingsSessions = [];
    renderSettings();
  }
}

function renderSavedAccounts() {
  const container = byId("savedAccounts");
  if (!container) return;
  const accounts = getSavedAccounts();
  container.innerHTML = accounts.length
    ? accounts
      .map((account) => `
        <button class="saved-account-button" type="button" data-saved-account="${account.user.id}">
          ${account.user.name}
          <span>Entrar</span>
        </button>
      `)
      .join("")
    : "";
}

const STORE_CATEGORY_META = {
  banners: { title: "Banners", subtitle: "Escolha um topo exclusivo para o seu perfil.", icon: "▤" },
  emojis: { title: "Emojis", subtitle: "Expresse-se com emojis incríveis.", icon: ":)" },
  badges: { title: "Badges", subtitle: "Mostre suas conquistas para todos.", icon: "◇" },
  packs: { title: "Pacotes", subtitle: "Mais itens, mais economia.", icon: "▦" }
};
const STORE_SECTION_PREVIEW_LIMIT = 4;

function lp(value) {
  return Number(value || 0).toLocaleString("pt-BR");
}

const PROFILE_FRAME_ITEMS = {};
const PROFILE_BANNER_ITEMS = {
  "banner-world-cup-2026": {
    id: "banner-world-cup-2026",
    name: "World Cup Stadium",
    image: "/assets/banner-world-cup-2026.jpeg"
  }
};
const PROFILE_BANNER_SLOTS_PER_PAGE = 6;

function ownedChatEmojis() {
  const owned = new Set(state.user?.ownedStoreItems || []);
  return (state.store.items || [])
    .filter((item) => item.category === "emojis" && item.image && owned.has(item.id));
}

function chatEmojiImage(emoji) {
  if (!emoji) return "";
  return (state.store.items || []).find((item) => item.id === emoji.id)?.image || emoji.image || "";
}

function renderChatEmojiMenu() {
  const grid = byId("chatEmojiGrid");
  if (!grid) return;
  const emojis = ownedChatEmojis();
  grid.innerHTML = emojis.length
    ? emojis.map((emoji) => `
      <button class="chat-emoji-option" type="button" data-chat-emoji="${escapeAttr(emoji.id)}" title="${escapeAttr(emoji.name)}">
        <img src="${escapeAttr(emoji.image)}" alt="${escapeAttr(emoji.name)}">
      </button>
    `).join("")
    : `<div class="chat-emoji-empty">Compre emojis na loja para usar aqui.</div>`;
}

function toggleChatEmojiMenu(forceOpen = null) {
  const menu = byId("chatEmojiMenu");
  if (!menu) return;
  const open = forceOpen === null ? menu.hidden : Boolean(forceOpen);
  if (open) renderChatEmojiMenu();
  menu.hidden = !open;
}

function profileFrameUrl(frameId) {
  return "";
}

function profileBannerUrl(bannerId) {
  return PROFILE_BANNER_ITEMS[bannerId]?.image || "";
}

function applyAvatarFrame(target, frameId) {
  if (!target) return;
  const frameUrl = profileFrameUrl(frameId);
  target.classList.toggle("has-avatar-frame", Boolean(frameUrl));
  target.dataset.avatarFrameId = frameUrl ? frameId : "";
  let frameLayer = target.querySelector(":scope > .avatar-frame-art");
  if (frameUrl) {
    target.style.setProperty("--profile-avatar-frame", `url("${frameUrl}")`);
    if (!frameLayer) {
      frameLayer = document.createElement("span");
      frameLayer.className = "avatar-frame-art";
      frameLayer.setAttribute("aria-hidden", "true");
      target.appendChild(frameLayer);
    }
    frameLayer.style.backgroundImage = `url("${frameUrl}")`;
  } else {
    target.style.removeProperty("--profile-avatar-frame");
    frameLayer?.remove();
  }
}

function syncRenderedAvatarFrames() {
  applyAvatarFrame(document.querySelector("#profilePage .profile-hero-avatar"), "");
  applyAvatarFrame(document.querySelector("#profileEditorModal .profile-photo-preview"), "");
  applyAvatarFrame(document.querySelector("#publicProfilePage .profile-hero-avatar"), "");
}

function ownedProfileFrames() {
  const owned = new Set(state.user?.ownedStoreItems || []);
  return Object.values(PROFILE_FRAME_ITEMS).filter((frame) => owned.has(frame.id));
}

function setProfileFrameSelection(frameId = "") {
  const owned = new Set(ownedProfileFrames().map((frame) => frame.id));
  const nextFrameId = frameId && owned.has(frameId) ? frameId : "";
  const input = byId("profileFrameInput");
  if (input) input.value = nextFrameId;
  applyAvatarFrame(document.querySelector("#profileEditorModal .profile-photo-preview"), nextFrameId);
  renderProfileFrameOptions();
  renderProfileFramePicker();
}

function renderProfileFrameOptions() {
  const container = byId("profileFrameOptions");
  const input = byId("profileFrameInput");
  if (!container || !input) return;
  const ownedFrames = ownedProfileFrames();
  const currentFrameId = input ? input.value : state.user?.equippedFrameId || "";
  const selectedFrameId = profileFrameUrl(currentFrameId) ? currentFrameId : "";
  input.value = selectedFrameId;
  const selectedFrame = PROFILE_FRAME_ITEMS[selectedFrameId] || null;
  container.innerHTML = `
    <button class="profile-frame-current ${selectedFrame ? "has-frame" : ""}" type="button" data-open-profile-frame-picker>
      ${selectedFrame
        ? `<span class="profile-frame-preview" style="--profile-avatar-frame: url('${escapeAttr(selectedFrame.image)}')"></span>`
        : `<span class="profile-frame-none">Sem moldura</span>`}
      <strong>${escapeAttr(selectedFrame?.name || "Nenhuma")}</strong>
      <small>${ownedFrames.length ? "Clique para trocar" : "Clique para abrir inventario"}</small>
    </button>
  `;
  const empty = byId("profileFrameEmpty");
  if (empty) empty.hidden = Boolean(ownedFrames.length);
}

function renderProfileFramePicker() {
  const grid = byId("profileFramePickerGrid");
  if (!grid) return;
  const ownedFrames = ownedProfileFrames();
  const pageCount = Math.max(1, Math.ceil(ownedFrames.length / PROFILE_FRAME_SLOTS_PER_PAGE));
  state.profileFramePage = Math.min(Math.max(0, state.profileFramePage || 0), pageCount - 1);
  const start = state.profileFramePage * PROFILE_FRAME_SLOTS_PER_PAGE;
  const visibleFrames = ownedFrames.slice(start, start + PROFILE_FRAME_SLOTS_PER_PAGE);
  const slots = Array.from({ length: PROFILE_FRAME_SLOTS_PER_PAGE }, (_, index) => visibleFrames[index] || null);
  const frameInput = byId("profileFrameInput");
  const selectedFrameId = frameInput ? frameInput.value : state.user?.equippedFrameId || "";
  grid.innerHTML = slots.map((frame, index) => frame
    ? `
      <button class="profile-frame-slot filled ${selectedFrameId === frame.id ? "active" : ""}" type="button" data-profile-frame-pick="${escapeAttr(frame.id)}">
        <span class="profile-frame-slot-preview" style="--profile-avatar-frame: url('${escapeAttr(frame.image)}')"></span>
        <strong>${escapeAttr(frame.name)}</strong>
      </button>
    `
    : `<div class="profile-frame-slot empty" aria-label="Slot vazio ${start + index + 1}"></div>`
  ).join("");
  setText("profileFramePickerPage", `${state.profileFramePage + 1} / ${pageCount}`);
  const prev = byId("profileFramePrevPageBtn");
  const next = byId("profileFrameNextPageBtn");
  if (prev) prev.disabled = state.profileFramePage <= 0;
  if (next) next.disabled = state.profileFramePage >= pageCount - 1;
}

function openProfileFramePicker() {
  const modal = byId("profileFramePickerModal");
  if (!modal) return;
  renderProfileFramePicker();
  modal.hidden = false;
}

function closeProfileFramePicker() {
  const modal = byId("profileFramePickerModal");
  if (modal) modal.hidden = true;
}

function ownedProfileBanners() {
  const owned = new Set(state.user?.ownedStoreItems || []);
  return Object.values(PROFILE_BANNER_ITEMS).filter((banner) => owned.has(banner.id));
}

function setProfileBannerSelection(bannerId = "") {
  const owned = new Set(ownedProfileBanners().map((banner) => banner.id));
  const nextBannerId = bannerId && owned.has(bannerId) ? bannerId : "";
  const input = byId("profileBannerInput");
  if (input) input.value = nextBannerId;
  renderProfileBannerPreview();
  renderProfileBannerPicker();
}

function renderProfileBannerPreview() {
  const input = byId("profileBannerInput");
  const preview = byId("profileBannerPreview");
  if (!input || !preview) return;
  const selectedId = profileBannerUrl(input.value) ? input.value : "";
  input.value = selectedId;
  const selectedBanner = PROFILE_BANNER_ITEMS[selectedId] || null;
  const image = selectedBanner?.image || "";
  preview.style.setProperty("--profile-editor-banner", image ? `url("${image}")` : "linear-gradient(135deg, #2a124f, #101a4f 46%, #071025)");
  preview.classList.toggle("has-image", Boolean(image));
  const button = byId("changeProfileBannerBtn");
  if (button) {
    button.innerHTML = `
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v14H4V5Zm2 2v8.6l3.6-3.5 2.8 2.7 3.5-4.2L18 13.3V7H6Z"/></svg>
      ${selectedBanner ? escapeAttr(selectedBanner.name) : "Escolher banner"}
    `;
  }
}

function renderProfileBannerPicker() {
  const grid = byId("profileBannerPickerGrid");
  if (!grid) return;
  const ownedBanners = ownedProfileBanners();
  const pageCount = Math.max(1, Math.ceil(ownedBanners.length / PROFILE_BANNER_SLOTS_PER_PAGE));
  state.profileBannerPage = Math.min(Math.max(0, state.profileBannerPage || 0), pageCount - 1);
  const start = state.profileBannerPage * PROFILE_BANNER_SLOTS_PER_PAGE;
  const visibleBanners = ownedBanners.slice(start, start + PROFILE_BANNER_SLOTS_PER_PAGE);
  const slots = Array.from({ length: PROFILE_BANNER_SLOTS_PER_PAGE }, (_, index) => visibleBanners[index] || null);
  const selectedBannerId = byId("profileBannerInput")?.value || state.user?.equippedBannerId || "";
  grid.innerHTML = slots.map((banner, index) => banner
    ? `
      <button class="profile-banner-slot filled ${selectedBannerId === banner.id ? "active" : ""}" type="button" data-profile-banner-pick="${escapeAttr(banner.id)}">
        <span class="profile-banner-slot-preview" style="--profile-banner-slot-image: url('${escapeAttr(banner.image)}')"></span>
        <strong>${escapeAttr(banner.name)}</strong>
      </button>
    `
    : `<div class="profile-banner-slot empty" aria-label="Slot vazio ${start + index + 1}"></div>`
  ).join("");
  setText("profileBannerPickerPage", `${state.profileBannerPage + 1} / ${pageCount}`);
  const prev = byId("profileBannerPrevPageBtn");
  const next = byId("profileBannerNextPageBtn");
  if (prev) prev.disabled = state.profileBannerPage <= 0;
  if (next) next.disabled = state.profileBannerPage >= pageCount - 1;
}

function openProfileBannerPicker() {
  const modal = byId("profileBannerPickerModal");
  if (!modal) return;
  renderProfileBannerPicker();
  modal.hidden = false;
}

function closeProfileBannerPicker() {
  const modal = byId("profileBannerPickerModal");
  if (modal) modal.hidden = true;
}

function storeItemArt(item) {
  if (item.image) {
    const compactEmoji = ["emoji-lobby-ghost-sparkle", "emoji-lobby-ghost-heart", "emoji-lobby-ghost-laugh", "emoji-lobby-ghost-cry"].includes(item.id);
    return `<img src="${escapeAttr(item.image + (compactEmoji ? "?v=20261008-hd" : ""))}" alt=""${compactEmoji ? ' class="store-emoji-contained"' : ""}>`;
  }
  const label = escapeAttr(item.visual || item.name || "LP");
  return `<span>${label}</span>`;
}

function storeFilteredItems() {
  const query = state.store.q.trim().toLowerCase();
  return (state.store.items || []).filter((item) => {
    const categoryMatch = state.store.category === "all" || item.category === state.store.category;
    const queryMatch = !query
      || String(item.name || "").toLowerCase().includes(query)
      || String(item.type || "").toLowerCase().includes(query)
      || String(item.description || "").toLowerCase().includes(query);
    return categoryMatch && queryMatch;
  });
}

function renderStoreItem(item, options = {}) {
  const owned = Boolean(item.owned);
  const inCart = state.store.cart.includes(item.id);
  const compact = Boolean(options.compact);
  return `
    <article class="store-item-card ${owned ? "owned" : ""} ${compact ? "compact" : ""}" data-store-preview="${escapeAttr(item.id)}">
      <div class="store-item-art store-item-${escapeAttr(item.category)}">${storeItemArt(item)}</div>
      <div class="store-item-info">
        <strong>${escapeAttr(item.name)}</strong>
        <span>${escapeAttr(item.type || "")}</span>
      </div>
      <div class="store-item-bottom">
        <div class="store-price-row">
          <span class="store-price"><i class="lp-coin" aria-hidden="true"></i>${lp(item.price)} LP</span>
        </div>
        <div class="store-action-row">
          <button type="button" data-store-add="${escapeAttr(item.id)}" ${owned || item.available === false ? "disabled" : ""}>
            ${owned ? "Comprado" : item.available === false ? "Indisponível" : inCart ? "No carrinho" : "Adicionar"}
          </button>
        </div>
      </div>
    </article>
  `;
}

function renderStoreSections() {
  const container = byId("storeSections");
  if (!container) return;
  const items = storeFilteredItems();
  const isOverview = state.store.category === "all";
  const categories = state.store.category === "all"
    ? ["banners", "emojis", "badges", "packs"]
    : [state.store.category];
  const html = categories.map((category) => {
    const meta = STORE_CATEGORY_META[category];
    if (!meta) return "";
    const categoryItems = items.filter((item) => item.category === category);
    const visibleItems = isOverview ? categoryItems.slice(0, STORE_SECTION_PREVIEW_LIMIT) : categoryItems;
    if (!categoryItems.length) return "";
    return `
      <section class="panel store-category-section">
        <header class="store-category-head">
          <div>
            <span aria-hidden="true">${meta.icon}</span>
            <div>
              <h2>${meta.title}</h2>
              <p>${meta.subtitle}</p>
            </div>
          </div>
          ${isOverview && categoryItems.length > STORE_SECTION_PREVIEW_LIMIT
            ? `<button type="button" data-store-category-link="${category}">Ver todas</button>`
            : ""}
        </header>
        <div class="store-items-grid">
          ${visibleItems.map((item) => renderStoreItem(item)).join("")}
        </div>
      </section>
    `;
  }).join("");
  container.innerHTML = html || `<section class="panel store-empty">Nenhum item encontrado na loja.</section>`;
}

function renderStoreCart() {
  const cartItems = state.store.cart
    .map((id) => state.store.items.find((item) => item.id === id))
    .filter(Boolean);
  const cartList = byId("storeCartList");
  const total = cartItems.reduce((sum, item) => sum + Number(item.price || 0), 0);
  if (byId("storeCartCount")) byId("storeCartCount").textContent = String(cartItems.length);
  if (byId("storeCartTotal")) byId("storeCartTotal").textContent = lp(total);
  if (cartList) {
    cartList.innerHTML = cartItems.length
      ? cartItems.map((item) => `
        <article class="store-cart-item">
          <div class="store-cart-art store-item-${escapeAttr(item.category)}">${storeItemArt(item)}</div>
          <div>
            <strong>${escapeAttr(item.name)}</strong>
            <span>${lp(item.price)} LP</span>
          </div>
          <button type="button" data-store-remove="${escapeAttr(item.id)}" aria-label="Remover ${escapeAttr(item.name)}">x</button>
        </article>
      `).join("")
      : `<div class="store-cart-empty">Seu carrinho está vazio.</div>`;
  }
  const checkoutButton = byId("storeCheckoutButton");
  if (checkoutButton) checkoutButton.disabled = !cartItems.length;
}

function renderStorePopular() {
  const container = byId("storePopularList");
  if (!container) return;
  const items = (state.store.popular || []).slice(0, 5);
  container.innerHTML = items.map((item, index) => `
    <article class="store-popular-item">
      <span>${index + 1}</span>
      <div class="store-popular-art store-item-${escapeAttr(item.category)}">${storeItemArt(item)}</div>
      <div>
        <strong>${escapeAttr(item.name)}</strong>
        <small>${escapeAttr(item.type || "")}</small>
      </div>
      <em>${lp(item.price)} LP</em>
    </article>
  `).join("");
}

function openStoreItemModal(itemId) {
  const item = state.store.items.find((entry) => entry.id === itemId);
  if (!item?.image) return;
  const modal = byId("storeItemModal");
  const image = byId("storeItemModalImage");
  if (!modal || !image) return;
  image.src = item.image;
  image.alt = item.name || "Imagem do item";
  setText("storeItemModalTitle", item.name || "Item da loja");
  setText("storeItemModalType", item.type || "");
  setText("storeItemModalPrice", `${lp(item.price)} LP`);
  modal.hidden = false;
}

function closeStoreItemModal() {
  const modal = byId("storeItemModal");
  const image = byId("storeItemModalImage");
  if (modal) modal.hidden = true;
  if (image) image.removeAttribute("src");
}

function openContactModal() {
  const modal = byId("contactModal");
  if (!modal) return;
  modal.hidden = false;
  document.body.classList.add("modal-open");
}

function closeContactModal() {
  const modal = byId("contactModal");
  if (modal) modal.hidden = true;
  document.body.classList.remove("modal-open");
}

function renderStore() {
  if (byId("storePointsBalance")) {
    byId("storePointsBalance").textContent = lp(state.user?.lobbyPoints || 0);
  }
  document.querySelectorAll("[data-store-category]").forEach((button) => {
    button.classList.toggle("active", button.dataset.storeCategory === state.store.category);
  });
  const searchInput = byId("storeSearchInput");
  if (searchInput && searchInput.value !== state.store.q) searchInput.value = state.store.q;
  renderStoreSections();
  renderStorePopular();
  renderStoreCart();
}

async function loadStore() {
  if (!state.token) return;
  try {
    const me = await api("/api/me");
    state.user = me.user || state.user;
    const data = await api("/api/store");
    state.store.items = data.items || [];
    state.store.popular = data.popular || [];
    state.user = { ...state.user, lobbyPoints: data.balance ?? state.user.lobbyPoints ?? 0 };
    persistCurrentSessionUser();
    renderStore();
  } catch (error) {
    showToast(error.message);
  }
}

function renderSteamResult() {
  const params = new URLSearchParams(window.location.search);
  const success = params.get("status") === "success";
  byId("steamResultTitle").textContent = success ? "Steam vinculada" : "N?o foi poss?vel vincular";
  byId("steamResultText").textContent = success
    ? "Sua conta Steam foi conectada com sucesso. Voc? pode fechar esta aba."
    : "A Steam n?o confirmou o v?nculo. Feche esta aba e tente novamente pelo seu perfil.";

  if (success) {
    localStorage.setItem(STEAM_SYNC_KEY, String(Date.now()));
  }
}

function applyCommunityPayload(data) {
  state.communities = data.communities || [];
  state.suggestedCommunities = data.suggested || [];
  state.joinedCommunities = data.joined || [];
  state.communityFeed = data.feed || state.communityFeed || [];
  renderCommunities();
}

async function loadCommunities() {
  if (!state.token) return;
  try {
    const data = await api("/api/communities");
    applyCommunityPayload(data);
    state.socket?.emit("communities:join-rooms");
  } catch (error) {
    showToast(error.message);
  }
}

async function loadAppData() {
  syncAuthLayout();

  if (!state.token) {
    renderAll();
    return false;
  }

  try {
    const [me, platforms, stats, friends, requests, suggestions, blockedUsers, posts, profilePosts, profileInteractions, messages, communities, notifications] = await Promise.all([
      api("/api/me"),
      api("/api/platforms"),
      api("/api/stats"),
      api("/api/friends"),
      api("/api/friend-requests"),
      api("/api/users/suggestions"),
      api("/api/me/blocked-users").catch(() => ({ users: [] })),
      api("/api/posts"),
      api("/api/me/posts"),
      api("/api/me/interactions"),
      api("/api/messages"),
      api("/api/communities"),
      api("/api/notifications?limit=60")
    ]);

    state.user = me.user;
    syncAuthLayout();
    state.platforms = platforms.platforms;
    state.stats = stats.stats;
    state.friends = friends.friends;
    state.friendRequests = requests;
    state.friendSuggestions = suggestions.users || [];
    state.blockedUsers = blockedUsers.users || [];
    state.posts = posts.posts;
    state.feedViewPosts = posts.posts;
    state.feedSearch = { q: "" };
    state.feedSearchResults = { users: [], communities: [], hashtags: [] };
    state.profilePosts = profilePosts.posts || [];
    applyProfileInteractionsPayload(profileInteractions);
    state.conversations = messages.conversations;
    state.privateGroups = messages.groups || [];
    state.communities = communities.communities;
    state.suggestedCommunities = communities.suggested;
    state.joinedCommunities = communities.joined;
    state.communityFeed = communities.feed;
    state.communitySearch = { q: "" };
    state.notifications = notifications.notifications;
    state.store.cart = [];
    try {
      const store = await api("/api/store");
      state.store.items = store.items || [];
      state.store.popular = store.popular || [];
      state.user = { ...state.user, lobbyPoints: store.balance ?? state.user.lobbyPoints ?? 0 };
    } catch {
      state.store.items = [];
      state.store.popular = [];
      state.user = { ...state.user, lobbyPoints: state.user.lobbyPoints ?? 1000 };
    }
    if (state.user.isAdmin) {
      const [dashboard, adminUsers, adminBeta, adminAds] = await Promise.all([
        api(`/api/admin/dashboard?range=${encodeURIComponent(state.adminDashboardRange)}`),
        api("/api/admin/users"),
        api("/api/admin/badges/beta"),
        api("/api/admin/ads")
      ]);
      state.adminDashboard = dashboard;
      state.adminUsers = adminUsers.users || [];
      state.adminBeta = adminBeta;
      state.adminAds = adminAds.ads || [];
    }
    renderAll();
    connectRealtime();
    if (state.user.onboardingCompleted === false) openOnboarding();
    return true;
  } catch (error) {
    clearSession();
    renderAll();
    showToast(error.message);
    setRoute("home");
    return false;
  }
}

async function loadPublicProfile(slug) {
  try {
    const data = await api(`/api/public/users/${encodeURIComponent(slug)}`);
    renderPublicProfile(data);
    setRoute("public");
  } catch (error) {
    showToast(error.message);
    setRoute("home");
  }
}

async function openOwnProfile() {
  if (!requireLogin()) return;
  const slug = state.user?.slug || slugifyText(state.user?.name || "player");
  history.pushState(null, "", publicProfilePath({ slug }));
  await loadPublicProfile(slug);
}

async function refreshCommunityProfile(communityId) {
  const data=await api(`/api/public/communities/${encodeURIComponent(communityId)}`);
  const targets=[document.scrollingElement,document.documentElement,document.body,document.querySelector('.content'),byId('communityProfilePage')].filter(Boolean);
  const positions=targets.map(element=>({element,top:element.scrollTop,left:element.scrollLeft}));
  const activeTab=document.querySelector('[data-community-profile-tab].active')?.dataset.communityProfileTab||'overview';
  renderCommunityProfile(data);
  setCommunityProfileTab(activeTab);
  const restore=()=>positions.forEach(({element,top,left})=>{element.scrollTop=top;element.scrollLeft=left;});
  restore();requestAnimationFrame(restore);
}

async function loadCommunityProfile(communityId) {
  try {
    const data = await api(`/api/public/communities/${encodeURIComponent(communityId)}`);
    renderCommunityProfile(data);
    setRoute("community-profile");
  } catch (error) {
    showToast(error.message);
    setRoute("communities");
  }
}

function bindNavigation() {
  document.addEventListener("click", async (event) => {
    const userProfileLink = event.target.closest('a[href^="/u/"]');
    if (userProfileLink) {
      event.preventDefault();
      const slug = decodeURIComponent(userProfileLink.getAttribute("href").replace(/^\/u\//, ""));
      history.pushState(null, "", `/u/${encodeURIComponent(slug)}`);
      await loadPublicProfile(slug);
      return;
    }

    const communityProfileLink = event.target.closest('a[href^="/c/"]');
    if (communityProfileLink) {
      event.preventDefault();
      const communityId = decodeURIComponent(communityProfileLink.getAttribute("href").replace(/^\/c\//, ""));
      history.pushState(null, "", communityPath(communityId));
      await loadCommunityProfile(communityId);
      return;
    }

    const link = event.target.closest("[data-route]");
    if (!link) return;
    event.preventDefault();
    const targetRoute = link.dataset.route === "home" && state.token ? "feed" : link.dataset.route;
    const protectedRoutes = ["profile", "feed", "messages", "friends", "notifications", "communities", "admin", "settings"];
    if (protectedRoutes.includes(targetRoute) && !requireLogin()) return;
    if (targetRoute === "admin" && !state.user?.isAdmin) {
      showToast("Acesso restrito ao admin master.");
      return;
    }
    if (targetRoute === "profile") {
      await openOwnProfile();
      return;
    }
    setRoute(targetRoute);
  });

  window.addEventListener("popstate", async () => {
    const publicMatch = window.location.pathname.match(/^\/u\/([^/]+)$/);
    if (publicMatch) {
      await loadPublicProfile(decodeURIComponent(publicMatch[1]));
      return;
    }

    const communityMatch = window.location.pathname.match(/^\/c\/([^/]+)$/);
    if (communityMatch) {
      await loadCommunityProfile(decodeURIComponent(communityMatch[1]));
      return;
    }

    setRoute(window.location.hash.replace("#", "") || "home");
  });

  window.addEventListener("hashchange", () => {
    if (window.location.pathname === "/") {
      setRoute(window.location.hash.replace("#", ""));
    }
  });
}

async function handleGoogleCredential(response) {
  try {
    const data = await api("/api/auth/google", {
      method: "POST",
      body: JSON.stringify({ credential: response.credential })
    });

    if (data.needsSignup) {
      setGoogleSignup({ signupToken: data.signupToken, profile: data.profile });
      activateAuthTab("signup", { keepGoogleSignup: true });
      showToast("Complete sua conta para entrar com Google.");
      return;
    }

    await finishAuth(data, "Login com Google concluido.", true);
  } catch (error) {
    showToast(error.message);
  }
}

async function linkGoogleToCurrentAccount(input = null) {
  try {
    const config = await api("/api/auth/google/config");
    if (!config.enabled || !config.clientId) {
      throw new Error("Google indisponivel.");
    }
    const googleIdentity = await waitForGoogleIdentity();
    googleIdentity.initialize({
      client_id: config.clientId,
      callback: async (response) => {
        try {
          const data = await api("/api/me/auth/google", {
            method: "POST",
            body: JSON.stringify({ credential: response.credential })
          });
          saveSession(data.token, data.user, false);
          renderAll();
          showToast("Google vinculado a esta conta.");
        } catch (error) {
          if (input) input.checked = false;
          showToast(error.message);
          renderSettings();
        } finally {
          window.setTimeout(() => initGoogleLogin(), 0);
        }
      }
    });
    googleIdentity.prompt((notification) => {
      if (notification?.isNotDisplayed?.() || notification?.isSkippedMoment?.()) {
        if (input) input.checked = false;
        showToast("Nao foi possivel abrir o vinculo Google agora.");
      }
    });
  } catch (error) {
    if (input) input.checked = false;
    showToast(error.message);
    renderSettings();
  }
}

function renderGoogleLoginState(mount, message, options = {}) {
  if (!mount) return;
  const disabled = options.disabled !== false;
  mount.innerHTML = `<button class="social-button google" type="button" ${disabled ? "disabled" : ""}>${message}</button>`;
}

function waitForGoogleIdentity(timeoutMs = 8000) {
  if (window.google?.accounts?.id) {
    return Promise.resolve(window.google.accounts.id);
  }

  return new Promise((resolve, reject) => {
    const script = document.querySelector('script[src="https://accounts.google.com/gsi/client"]');
    const startedAt = Date.now();
    let pollTimer = 0;
    let timeoutTimer = 0;

    const cleanup = () => {
      if (pollTimer) window.clearInterval(pollTimer);
      if (timeoutTimer) window.clearTimeout(timeoutTimer);
      script?.removeEventListener("load", handleReady);
      script?.removeEventListener("error", handleError);
    };

    const resolveIfReady = () => {
      if (!window.google?.accounts?.id) return false;
      cleanup();
      resolve(window.google.accounts.id);
      return true;
    };

    const handleReady = () => {
      if (!resolveIfReady()) {
        handleError(new Error("Google Identity nao carregou corretamente."));
      }
    };

    const handleError = (error) => {
      cleanup();
      reject(error instanceof Error ? error : new Error("Google Identity indisponivel."));
    };

    if (resolveIfReady()) return;

    script?.addEventListener("load", handleReady);
    script?.addEventListener("error", handleError);

    pollTimer = window.setInterval(() => {
      if (resolveIfReady()) return;
      if (Date.now() - startedAt >= timeoutMs) {
        handleError(new Error("Tempo limite ao carregar Google Identity."));
      }
    }, 120);

    timeoutTimer = window.setTimeout(() => {
      handleError(new Error("Tempo limite ao carregar Google Identity."));
    }, timeoutMs + 50);
  });
}

async function initGoogleLogin() {
  const mount = byId("googleLoginButton");
  if (!mount) return;
  renderGoogleLoginState(mount, "Carregando Google...");

  try {
    const config = await api("/api/auth/google/config");
    if (!config.enabled || !config.clientId) {
      renderGoogleLoginState(mount, "Google indisponivel");
      return;
    }

    const googleIdentity = await waitForGoogleIdentity();

    googleIdentity.initialize({
      client_id: config.clientId,
      callback: handleGoogleCredential
    });
    mount.innerHTML = "";
    googleIdentity.renderButton(mount, {
      type: "standard",
      theme: "outline",
      size: "large",
      text: "continue_with",
      shape: "rectangular",
      logo_alignment: "left",
      width: 190
    });
  } catch (error) {
    renderGoogleLoginState(mount, "Google indisponivel");
  }
}

async function initDiscordLogin() {
  const button = byId("discordLoginButton");
  if (!button) return;

  try {
    const config = await api("/api/auth/discord/config");
    if (!config.enabled) {
      button.disabled = true;
      button.querySelector("span").textContent = "Discord indisponivel";
      return;
    }
    button.addEventListener("click", () => {
      window.location.href = `${API_URL}/api/auth/discord/login`;
    });
  } catch (error) {
    button.disabled = true;
    button.querySelector("span").textContent = "Discord indisponivel";
  }
}

function openPasswordResetModal(mode = "request", token = "") {
  const modal = mode === "confirm"
    ? byId("passwordResetNewPasswordModal")
    : mode === "code"
      ? byId("passwordResetCodeModal")
      : byId("passwordResetEmailModal");
  if (!modal) return;
  const isCode = mode === "code";
  const isConfirm = mode === "confirm";
  closePasswordResetModal();
  byId("passwordResetRequestForm").hidden = mode !== "request";
  byId("passwordResetCodeForm").hidden = !isCode;
  byId("passwordResetConfirmForm").hidden = !isConfirm;
  if (isConfirm) byId("passwordResetToken").value = token || "";
  if (mode === "request") {
    byId("passwordResetEmail").value = byId("loginEmail")?.value.trim() || "";
  }
  if (isCode) {
    byId("passwordResetCode").value = "";
  }
  if (isConfirm) {
    byId("passwordResetNewPassword").value = "";
    byId("passwordResetConfirmPassword").value = "";
  }
  modal.hidden = false;
  document.body.classList.add("modal-open");
  window.setTimeout(() => {
    (isConfirm
      ? byId("passwordResetNewPassword")
      : isCode
        ? byId("passwordResetCode")
        : byId("passwordResetEmail"))?.focus();
  }, 0);
}

function closePasswordResetModal() {
  ["passwordResetEmailModal", "passwordResetCodeModal", "passwordResetNewPasswordModal"].forEach((id) => {
    const modal = byId(id);
    if (modal) modal.hidden = true;
  });
  document.body.classList.remove("modal-open");
}

function passwordResetTokenFromHash() {
  const hash = window.location.hash || "";
  if (!hash.startsWith("#reset-password")) return "";
  const query = hash.includes("?") ? hash.slice(hash.indexOf("?") + 1) : "";
  return new URLSearchParams(query).get("token") || "";
}

function handlePasswordResetHash() {
  const token = passwordResetTokenFromHash();
  if (!token) return false;
  setRoute("home");
  activateAuthTab("login");
  openPasswordResetModal("confirm", token);
  return true;
}

function bindAuth() {
  fillSignupBirthDateFields();

  document.querySelectorAll("[data-auth-tab]").forEach((button) => {
    button.addEventListener("click", () => {
      setGoogleSignup(null);
      activateAuthTab(button.dataset.authTab);
      if (button.closest(".login-landing")) {
        byId("loginPanel")?.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    });
  });

  document.querySelectorAll("[data-password-toggle]").forEach((button) => {
    button.addEventListener("click", () => {
      const input = byId(button.dataset.passwordToggle);
      if (!input) return;
      const shouldShow = input.type === "password";
      input.type = shouldShow ? "text" : "password";
      button.setAttribute("aria-pressed", String(shouldShow));
      button.setAttribute("aria-label", shouldShow ? "Ocultar senha" : "Mostrar senha");
      input.focus();
    });
  });

  byId("forgotPasswordBtn")?.addEventListener("click", () => {
    openPasswordResetModal("request");
  });

  document.querySelectorAll("[data-password-reset-close]").forEach((button) => {
    button.addEventListener("click", closePasswordResetModal);
  });

  byId("passwordResetRequestForm")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const submit = byId("passwordResetRequestSubmit");
    if (submit?.disabled) return;
    const email = byId("passwordResetEmail").value.trim();
    if (submit) submit.disabled = true;
    try {
      const data = await api("/api/auth/forgot-password", {
        method: "POST",
        body: JSON.stringify({ email })
      });
      byId("passwordResetVerifiedEmail").value = email;
      openPasswordResetModal("code");
      showToast(data.message || "Se o email existir, enviaremos um codigo.");
    } catch (error) {
      showToast(error.message);
    } finally {
      if (submit) submit.disabled = false;
    }
  });

  byId("passwordResetCodeForm")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const submit = byId("passwordResetCodeSubmit");
    if (submit?.disabled) return;
    if (submit) submit.disabled = true;
    try {
      const data = await api("/api/auth/verify-reset-code", {
        method: "POST",
        body: JSON.stringify({
          email: byId("passwordResetVerifiedEmail").value.trim(),
          code: byId("passwordResetCode").value.trim()
        })
      });
      openPasswordResetModal("confirm", data.resetToken);
      showToast(data.message || "Codigo confirmado.");
    } catch (error) {
      showToast(error.message);
    } finally {
      if (submit) submit.disabled = false;
    }
  });

  byId("passwordResetConfirmForm")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const submit = byId("passwordResetConfirmSubmit");
    if (submit?.disabled) return;
    const password = byId("passwordResetNewPassword").value;
    const confirmPassword = byId("passwordResetConfirmPassword").value;
    if (password !== confirmPassword) {
      showToast("As senhas nao conferem.");
      return;
    }
    if (submit) submit.disabled = true;
    try {
      const data = await api("/api/auth/reset-password", {
        method: "POST",
        body: JSON.stringify({
          token: byId("passwordResetToken").value,
          password
        })
      });
      closePasswordResetModal();
      window.history.replaceState(null, "", "#home");
      activateAuthTab("login");
      byId("loginPassword").value = "";
      showToast(data.message || "Senha atualizada.");
    } catch (error) {
      showToast(error.message);
    } finally {
      if (submit) submit.disabled = false;
    }
  });

  byId("loginForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      const data = await api("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({
          email: byId("loginEmail").value.trim(),
          password: byId("loginPassword").value
        })
      });
      await finishAuth(data, "Login concluido.", byId("rememberLoginInput").checked);
    } catch (error) {
      if (action === "add-points") {
        button.disabled = false;
        button.textContent = "Adicionar LP";
      }
      showToast(error.message);
    }
  });

  byId("signupForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      const birthDate = signupBirthDateValue();
      if (!birthDate) {
        showToast("Informe sua data de nascimento.");
        return;
      }
      if (!state.googleSignup && byId("signupPassword").value !== byId("signupConfirmPassword").value) {
        showToast("As senhas nao conferem.");
        return;
      }
      const data = state.googleSignup
        ? await api("/api/auth/google/register", {
          method: "POST",
          body: JSON.stringify({
            signupToken: state.googleSignup.signupToken,
            name: byId("signupName").value.trim(),
            birthDate
          })
        })
        : await api("/api/auth/register", {
          method: "POST",
          body: JSON.stringify({
            name: byId("signupName").value.trim(),
            email: byId("signupEmail").value.trim(),
            password: byId("signupPassword").value,
            confirmPassword: byId("signupConfirmPassword").value,
            birthDate
          })
        });
      await finishAuth(data, "Conta criada e salva no banco.", true);
    } catch (error) {
      showToast(error.message);
    }
  });

  byId("savedAccounts").addEventListener("click", async (event) => {
    const button = event.target.closest("[data-saved-account]");
    if (!button) return;
    const account = getSavedAccounts().find((item) => String(item.user.id) === button.dataset.savedAccount);
    if (!account) return;
    if (button.disabled) return;
    button.disabled = true;
    saveSession(account.token, account.user, false);
    const loaded = await loadAppData();
    if (loaded) {
      showToast(`Entrou como ${account.user.name}.`);
      setRoute("feed");
    } else {
      showToast("Não foi possível abrir esta conta salva. Entre com email e senha para renovar a sessão.");
    }
    button.disabled = false;
  });

  renderSavedAccounts();
}

function bindSidebarMenu() {
  byId("closeContactModalBtn")?.addEventListener("click", closeContactModal);
  byId("contactChatOnlineBtn")?.addEventListener("click", () => {
    closeContactModal();
    setRoute("messages");
  });

  document.addEventListener("click", (event) => {
    const bugReportButton = event.target.closest("#openBugReportBtn");
    const toggleButton = event.target.closest("[data-sidebar-menu-toggle]");
    const actionButton = event.target.closest("[data-sidebar-menu-action]");

    if (bugReportButton) {
      event.preventDefault();
      event.stopPropagation();
      openBugReportModal();
      return;
    }

    if (toggleButton) {
      event.preventDefault();
      event.stopPropagation();
      if (!requireLogin()) return;
      state.sidebarMenuOpen = !state.sidebarMenuOpen;
      renderSidebarMenu();
      return;
    }

    if (actionButton) {
      event.preventDefault();
      event.stopPropagation();
      const action = actionButton.dataset.sidebarMenuAction;
      closeSidebarMenu();
      if (action === "settings") {
        setRoute("settings");
        return;
      }
      if (action === "admin") {
        if (!state.user?.isAdmin) {
          showToast("Acesso restrito ao admin master.");
          return;
        }
        setRoute("admin");
        return;
      }
      if (action === "contact") {
        openContactModal();
        return;
      }
      if (action === "switch-account") {
        clearSession();
        showToast("Volte quando quiser.");
        setRoute("home");
      }
      return;
    }

    if (!event.target.closest("#sidebarUserMenuWrap") && state.sidebarMenuOpen) {
      closeSidebarMenu();
    }
  });
}

function bindProfile() {
  byId("openProfileEditorBtn")?.addEventListener("click", () => openProfileEditor());
  byId("closeProfileEditorBtn")?.addEventListener("click", closeProfileEditor);
  byId("profileEditorModal")?.addEventListener("click", (event) => {
    if (event.target === byId("profileEditorModal")) {
      closeProfileEditor();
    }
  });

  byId("cancelProfileEditBtn")?.addEventListener("click", closeProfileEditor);
  byId("changeProfilePhotoBtn")?.addEventListener("click", () => byId("avatarFileInput")?.click());
  byId("changeProfilePhotoIconBtn")?.addEventListener("click", () => byId("avatarFileInput")?.click());
  byId("changeProfileBannerBtn")?.addEventListener("click", openProfileBannerPicker);
  byId("profileFrameOptions")?.addEventListener("click", (event) => {
    if (event.target.closest("[data-open-profile-frame-picker]")) {
      openProfileFramePicker();
    }
  });
  byId("closeProfileFramePickerBtn")?.addEventListener("click", closeProfileFramePicker);
  byId("profileFramePickerModal")?.addEventListener("click", (event) => {
    if (event.target === byId("profileFramePickerModal")) {
      closeProfileFramePicker();
      return;
    }
    const pickButton = event.target.closest("[data-profile-frame-pick]");
    if (pickButton) {
      setProfileFrameSelection(pickButton.dataset.profileFramePick || "");
      closeProfileFramePicker();
      return;
    }
    if (event.target.closest("#profileFrameClearBtn")) {
      setProfileFrameSelection("");
      closeProfileFramePicker();
      return;
    }
    if (event.target.closest("#profileFramePrevPageBtn")) {
      state.profileFramePage = Math.max(0, (state.profileFramePage || 0) - 1);
      renderProfileFramePicker();
      return;
    }
    if (event.target.closest("#profileFrameNextPageBtn")) {
      state.profileFramePage = (state.profileFramePage || 0) + 1;
      renderProfileFramePicker();
    }
  });
  byId("closeProfileBannerPickerBtn")?.addEventListener("click", closeProfileBannerPicker);
  byId("profileBannerPickerModal")?.addEventListener("click", (event) => {
    const pickButton = event.target.closest("[data-profile-banner-pick]");
    if (pickButton) {
      setProfileBannerSelection(pickButton.dataset.profileBannerPick || "");
      closeProfileBannerPicker();
      return;
    }
    if (event.target.closest("#profileBannerClearBtn")) {
      setProfileBannerSelection("");
      closeProfileBannerPicker();
      return;
    }
    if (event.target.closest("#profileBannerPrevPageBtn")) {
      state.profileBannerPage = Math.max(0, (state.profileBannerPage || 0) - 1);
      renderProfileBannerPicker();
      return;
    }
    if (event.target.closest("#profileBannerNextPageBtn")) {
      state.profileBannerPage = (state.profileBannerPage || 0) + 1;
      renderProfileBannerPicker();
    }
  });
  byId("nameInput")?.addEventListener("input", syncProfileEditorMeta);
  ["steamLinkInput", "psnLinkInput", "xboxLinkInput", "discordLinkInput", "githubLinkInput"].forEach((id) => {
    const input = byId(id);
    input?.addEventListener("input", renderProfileEditorLinks);
    input?.addEventListener("keydown", async (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      try {
        await saveProfileEditor({ keepEditorOpen: true });
      } catch (error) {
        showToast(error.message);
      }
    });
  });
  byId("bioInput")?.addEventListener("input", () => {
    const input = byId("bioInput");
    if (input.value.length > 160) input.value = input.value.slice(0, 160);
    syncProfileEditorMeta();
  });

  byId("profileGamesSearch")?.addEventListener("input", renderProfileGameOptions);

  byId("profileGamesOptions")?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-profile-game-option]");
    if (!button || button.disabled) return;
    const game = button.dataset.profileGameOption;
    const selected = profileEditorGames();
    if (selected.includes(game)) setProfileEditorGames(selected.filter((item) => item !== game));
    else if (selected.length < 5) setProfileEditorGames([...selected, game]);
    else showToast("Você pode selecionar até 5 jogos favoritos.");
  });

  byId("profileGameChips")?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-profile-game-remove]");
    if (!button) return;
    setProfileEditorGames(profileEditorGames().filter((game) => game !== button.dataset.profileGameRemove));
  });

  byId("avatarFileInput").addEventListener("change", async (event) => {
    if (!requireLogin()) return;
    const file = event.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      showToast("Escolha um arquivo de imagem.");
      event.target.value = "";
      return;
    }

    try {
      const formData = new FormData();
      formData.append("avatar", file);
      const response = await fetch(`${API_URL}/api/me/avatar`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${state.token}`
        },
        body: formData
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.message || "Nao foi possivel enviar a foto.");
      }
      await applySavedProfile(data.user);
      showToast("Foto de perfil atualizada.");
    } catch (error) {
      showToast(error.message);
    }
  });

  byId("profileForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      await saveProfileEditor();
    } catch (error) {
      showToast(error.message);
    }
  });

  byId("profileRecentPosts").addEventListener("click", async (event) => {
    const badgerCategoryButton = event.target.closest("[data-profile-badger-category]");
    const badgerPageButton = event.target.closest("[data-profile-badger-page]");
    const badgerButton = event.target.closest("[data-profile-badger-id]");
    const mediaButton = event.target.closest("[data-media-src]");
    const likeButton = event.target.closest("[data-like]");
    const privacyButton = event.target.closest("[data-profile-post-privacy]");
    const deleteButton = event.target.closest("[data-profile-post-delete]");
    const commentButton = event.target.closest("[data-profile-post-comments]");
    const shareButton = event.target.closest("[data-profile-post-share]");

    if (badgerCategoryButton) {
      state.profileBadgerCategory = badgerCategoryButton.dataset.profileBadgerCategory || "Todos";
      state.profileBadgerPage = 0;
      state.selectedProfileBadgerId = null;
      renderProfilePosts();
      return;
    }

    if (badgerPageButton) {
      const direction = badgerPageButton.dataset.profileBadgerPage === "next" ? 1 : -1;
      state.profileBadgerPage = Math.max(0, (Number(state.profileBadgerPage) || 0) + direction);
      renderProfilePosts();
      return;
    }

    if (badgerButton) {
      state.selectedProfileBadgerId = badgerButton.dataset.profileBadgerId;
      renderProfilePosts();
      return;
    }

    if (mediaButton) {
      openMediaModal({
        src: mediaButton.dataset.mediaSrc || "",
        alt: mediaButton.dataset.mediaAlt || "Midia do perfil",
        type: mediaButton.dataset.mediaType || "image"
      });
      return;
    }

    if ((!likeButton && !privacyButton && !deleteButton && !commentButton && !shareButton) || !requireLogin()) return;

    if (shareButton) {
      try {
        const data = await api(`/api/posts/${shareButton.dataset.profilePostShare}/repost`, { method: "POST" });
        syncFeedPostsFromResponse(data.posts || []);
        applyProfileInteractionsPayload(data);
        state.profilePosts = (await api("/api/me/posts")).posts || [];
        renderFeed();
        renderProfilePosts();
        showToast(data.reposted ? "Post repostado." : "Repost removido.");
      } catch (error) {
        showToast(error.message);
      }
      return;
    }

    if (commentButton) {
      showToast("Abra este post no feed para comentar.");
      return;
    }

    let previousLikeState = null;
    try {
      if (likeButton) {
        const postId = likeButton.dataset.like;
        previousLikeState = optimisticallyTogglePostLike(postId);
        const data = await api(`/api/posts/${likeButton.dataset.like}/like`, { method: "POST" });
        syncFeedPostsFromResponse(data.posts || state.posts);
        syncPostPayloadAcrossViews(data.post);
        applyProfileInteractionsPayload(data);
        if (data.post) updateFeedPostLike(data.post.id, data.post);
        state.profilePosts = (await api("/api/me/posts")).posts || [];
        renderProfilePosts();
        return;
      }

      const postId = privacyButton?.dataset.profilePostPrivacy || deleteButton?.dataset.profilePostDelete;
      const data = privacyButton
        ? await api(`/api/posts/${postId}/privacy`, { method: "PATCH" })
        : await api(`/api/posts/${postId}`, { method: "DELETE" });

      state.posts = data.posts || state.posts;
      state.profilePosts = data.ownPosts || [];
      await refreshFeedSearch();
      renderProfilePosts();
      showToast(privacyButton ? "Privacidade do post atualizada." : "Post excluido.");
    } catch (error) {
      if (likeButton && previousLikeState) {
        syncPostPayloadAcrossViews(previousLikeState);
        updateFeedPostLike(likeButton.dataset.like, previousLikeState);
        renderProfilePosts();
      }
      showToast(error.message);
    }
  });

  document.querySelectorAll("[data-public-profile-tab]").forEach((button) => {
    button.addEventListener("click", async () => {
      const nextTab = button.dataset.publicProfileTab || "posts";
      if (nextTab === "saved") {
        if (!state.publicProfile?.isSelf || !requireLogin()) return;
        try {
          const data = await api("/api/me/saved-posts");
          state.publicProfileSavedPosts = data.posts || [];
        } catch (error) {
          showToast(error.message);
          return;
        }
      }
      state.publicProfileTab = nextTab;
      renderPublicProfilePosts(state.publicProfile || {}, state.publicProfilePosts || []);
    });
  });

  byId("publicRecentPosts")?.addEventListener("click", async (event) => {
    const container = event.currentTarget;
    const badgerCategoryButton = event.target.closest("[data-public-profile-badger-category]");
    const badgerPageButton = event.target.closest("[data-public-profile-badger-page]");
    const badgerButton = event.target.closest("[data-public-profile-badger-id]");
    const mediaButton = event.target.closest("[data-media-src]");
    const saveButton = event.target.closest("[data-post-save]");
    const communitySaveButton = event.target.closest("[data-community-post-save]");
    const likeButton = event.target.closest("[data-like]");
    const commentButton = event.target.closest("[data-focus-comment]");
    const reportButton = event.target.closest("[data-report]");
    const commentLikeButton = event.target.closest("[data-comment-like]");
    const commentReportButton = event.target.closest("[data-comment-report]");
    const repostButton = event.target.closest("[data-repost]");
    const showAllCommentsButton = event.target.closest("[data-show-all-comments]");

    if (badgerCategoryButton) {
      state.publicProfileBadgerCategory = badgerCategoryButton.dataset.publicProfileBadgerCategory || "Todos";
      state.publicProfileBadgerPage = 0;
      state.selectedPublicProfileBadgerId = null;
      renderPublicProfilePosts(state.publicProfile || {}, state.publicProfilePosts || []);
      return;
    }

    if (badgerPageButton) {
      const direction = badgerPageButton.dataset.publicProfileBadgerPage === "next" ? 1 : -1;
      state.publicProfileBadgerPage = Math.max(0, (Number(state.publicProfileBadgerPage) || 0) + direction);
      renderPublicProfilePosts(state.publicProfile || {}, state.publicProfilePosts || []);
      return;
    }

    if (badgerButton) {
      state.selectedPublicProfileBadgerId = badgerButton.dataset.publicProfileBadgerId;
      renderPublicProfilePosts(state.publicProfile || {}, state.publicProfilePosts || []);
      return;
    }

    if (mediaButton) {
      openMediaModal({
        src: mediaButton.dataset.mediaSrc || "",
        alt: mediaButton.dataset.mediaAlt || "Midia do perfil",
        type: mediaButton.dataset.mediaType || "image"
      });
      return;
    }

    if (saveButton || communitySaveButton) {
      if (!requireLogin()) return;
      try {
        const data = saveButton
          ? await api(`/api/posts/${encodeURIComponent(saveButton.dataset.postSave)}/save`, { method: "POST" })
          : await api(`/api/communities/${encodeURIComponent(communitySaveButton.dataset.communityId)}/posts/${encodeURIComponent(communitySaveButton.dataset.communityPostSave)}/save`, { method: "POST" });
        if (data.post) syncPostPayloadAcrossViews(data.post);
        if (communitySaveButton) syncCommunitySavedPost(data.post);
        const savedPosts = await refreshSavedPostCollections();
        state.publicProfileSavedPosts = savedPosts;
        renderPublicProfilePosts(state.publicProfile || {}, state.publicProfilePosts || []);
        showToast(data.saved ? "Post adicionado aos salvos." : "Post removido dos salvos.");
      } catch (error) { showToast(error.message); }
      return;
    }

    if (showAllCommentsButton) {
      state.publicProfileExpandedComments[showAllCommentsButton.dataset.showAllComments] = true;
      renderPublicProfilePosts(state.publicProfile || {}, state.publicProfilePosts || []);
      return;
    }

    if (!likeButton && !commentButton && !reportButton && !commentLikeButton && !commentReportButton && !repostButton) return;
    if (!requireLogin()) return;

    if (commentLikeButton) {
      try {
        const data = await api(`/api/posts/${commentLikeButton.dataset.commentPost}/comments/${commentLikeButton.dataset.commentLike}/like`, { method: "POST" });
        syncFeedPostsFromResponse(data.posts || []);
        syncPublicProfilePostFromFeed(commentLikeButton.dataset.commentPost, data.posts || []);
        renderProfilePosts();
      } catch (error) {
        showToast(error.message);
      }
      return;
    }

    if (commentReportButton) {
      openReportModal(commentReportButton.dataset.commentPost, "feed", null, commentReportButton.dataset.commentReport);
      return;
    }

    if (likeButton) {
      let previousLikeState = null;
      try {
        previousLikeState = optimisticallyTogglePostLike(likeButton.dataset.like);
        const data = await api(`/api/posts/${likeButton.dataset.like}/like`, { method: "POST" });
        syncFeedPostsFromResponse(data.posts || []);
        syncPostPayloadAcrossViews(data.post);
        applyProfileInteractionsPayload(data);
        if (data.post) syncPublicProfilePostFromFeed(data.post.id, [data.post]);
        renderProfilePosts();
      } catch (error) {
        if (previousLikeState) {
          syncPostPayloadAcrossViews(previousLikeState);
          updateFeedPostLike(likeButton.dataset.like, previousLikeState);
          renderPublicProfilePosts(state.publicProfile || {}, state.publicProfilePosts || []);
        }
        showToast(error.message);
      }
      return;
    }

    if (repostButton) {
      try {
        const data = await api(`/api/posts/${repostButton.dataset.repost}/repost`, { method: "POST" });
        syncFeedPostsFromResponse(data.posts || []);
        applyProfileInteractionsPayload(data);
        syncPublicProfilePostFromFeed(repostButton.dataset.repost, data.posts || []);
        state.profilePosts = (await api("/api/me/posts")).posts || [];
        renderFeed();
        renderProfilePosts();
        showToast(data.reposted ? "Post repostado." : "Repost removido.");
      } catch (error) {
        showToast(error.message);
      }
      return;
    }

    if (reportButton) {
      openReportModal(reportButton.dataset.report);
      return;
    }

    if (commentButton) {
      const postCard = container.querySelector(`[data-post="${commentButton.dataset.focusComment}"]`);
      postCard?.querySelector(".comment-form input")?.focus();
    }
  });

  byId("publicRecentPosts")?.addEventListener("submit", async (event) => {
    const form = event.target.closest("[data-comment-form]");
    if (!form) return;
    event.preventDefault();
    if (!requireLogin()) return;
    const input = form.querySelector("input");
    const text = input.value.trim();
    if (!text) return;

    try {
      const data = await api(`/api/posts/${form.dataset.commentForm}/comments`, {
        method: "POST",
        body: JSON.stringify({ text })
      });
      syncFeedPostsFromResponse(data.posts || []);
      syncPublicProfilePostFromFeed(form.dataset.commentForm, data.posts || []);
      renderProfilePosts();
    } catch (error) {
      showToast(error.message);
    }
  });

  byId("platformGrid")?.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-platform]");
    if (!button || !requireLogin()) return;

    if (button.dataset.platform === "steam" && !state.platforms.find((item) => item.id === "steam")?.connected) {
      button.textContent = "Abrindo Steam...";
      window.open(`${API_URL}/api/steam/login?token=${encodeURIComponent(state.token)}`, "_blank", "noopener,noreferrer");
      window.setTimeout(() => renderPlatforms(), 1400);
      return;
    }

    try {
      if (button.dataset.platform === "steam") {
        await api("/api/steam", { method: "DELETE" });
      } else {
        await api(`/api/platforms/${button.dataset.platform}`, { method: "PATCH" });
      }
      const data = await api("/api/platforms");
      state.platforms = data.platforms;
      renderPlatforms();
      showToast("Plataforma atualizada.");
    } catch (error) {
      showToast(error.message);
    }
  });

  byId("copyPublicUrlBtn")?.addEventListener("click", async () => {
    const url = publicProfileUrl();
    try {
      await navigator.clipboard.writeText(url);
      showToast("Link publico copiado.");
    } catch {
      showToast(url);
    }
  });

  window.addEventListener("storage", async (event) => {
    if (event.key === STEAM_SYNC_KEY && state.token) {
      const data = await api("/api/platforms");
      state.platforms = data.platforms;
      renderPlatforms();
      showToast("Steam vinculada ao perfil.");
    }
  });

  const profileLinkInputMap = {
    steam: "steamLinkInput",
    playstation: "psnLinkInput",
    xbox: "xboxLinkInput",
    discord: "discordLinkInput",
    github: "githubLinkInput"
  };

  function setProfileLinksMenu(open) {
    const wrap = byId("profileLinksMenuWrap");
    const menu = byId("profileLinksMenu");
    const button = byId("openProfileLinksMenuBtn");
    if (!wrap || !menu || !button) return;
    wrap.classList.toggle("open", Boolean(open));
    menu.hidden = !open;
    button.setAttribute("aria-expanded", open ? "true" : "false");
  }

  document.addEventListener("click", (event) => {
    const toggleButton = event.target.closest("#openProfileLinksMenuBtn");
    const platformButton = event.target.closest("[data-profile-link-platform]");

    if (toggleButton) {
      event.preventDefault();
      event.stopPropagation();
      const menu = byId("profileLinksMenu");
      setProfileLinksMenu(Boolean(menu?.hidden));
      return;
    }

    if (platformButton) {
      event.preventDefault();
      event.stopPropagation();
      const inputId = profileLinkInputMap[platformButton.dataset.profileLinkPlatform || ""];
      setProfileLinksMenu(false);
      openProfileEditor(inputId);
      return;
    }

    if (!event.target.closest("#profileLinksMenuWrap")) {
      setProfileLinksMenu(false);
    }
  });

  const editorLinkInputMap = {
    steam: "steamLinkInput",
    playstation: "psnLinkInput",
    xbox: "xboxLinkInput",
    discord: "discordLinkInput",
    github: "githubLinkInput"
  };

  function setProfileEditorLinksMenu(open) {
    const wrap = byId("profileEditorLinksMenuWrap");
    const menu = byId("profileEditorLinksMenu");
    const button = byId("openProfileEditorLinksMenuBtn");
    if (!wrap || !menu || !button) return;
    wrap.classList.toggle("open", Boolean(open));
    menu.hidden = !open;
    button.setAttribute("aria-expanded", open ? "true" : "false");
  }

  document.addEventListener("click", (event) => {
    const toggleButton = event.target.closest("#openProfileEditorLinksMenuBtn");
    const platformButton = event.target.closest("[data-editor-link-platform]");

    if (toggleButton) {
      event.preventDefault();
      event.stopPropagation();
      const menu = byId("profileEditorLinksMenu");
      setProfileEditorLinksMenu(Boolean(menu?.hidden));
      return;
    }

    if (platformButton) {
      event.preventDefault();
      event.stopPropagation();
      const platform = platformButton.dataset.editorLinkPlatform || "";
      const inputId = editorLinkInputMap[platform];
      if (inputId) {
        state.profileEditorVisibleLinks = Array.from(new Set([...(state.profileEditorVisibleLinks || []), platform]));
        renderProfileEditorLinks();
        window.setTimeout(() => byId(inputId)?.focus(), 20);
      }
      setProfileEditorLinksMenu(false);
      return;
    }

    if (!event.target.closest("#profileEditorLinksMenuWrap")) {
      setProfileEditorLinksMenu(false);
    }
  });
}

function bindPublicProfile() {
  byId("publicEditProfileBtn")?.addEventListener("click", () => {
    if (!requireLogin()) return;
    openProfileEditor();
  });

  function setPublicProfileMoreMenu(open) {
    const wrap = byId("publicProfileMoreWrap");
    const menu = byId("publicProfileMoreMenu");
    const button = byId("publicProfileMoreBtn");
    if (!wrap || !menu || !button || state.publicProfile?.isSelf) return;
    wrap.hidden = false;
    if (open) {
      // Keep the floating menu outside the clipped profile hero/panel stacking contexts.
      if (menu.parentElement !== document.body) document.body.appendChild(menu);
      const rect = button.getBoundingClientRect();
      const menuWidth = 288;
      const gap = 8;
      const left = Math.max(12, Math.min(window.innerWidth - menuWidth - 12, rect.right - menuWidth));
      const menuHeight = menu.scrollHeight || 190;
      let top = rect.bottom + gap;
      if (top + menuHeight > window.innerHeight - 12) top = Math.max(12, rect.top - menuHeight - gap);
      menu.style.setProperty("--public-profile-menu-left", `${left}px`);
      menu.style.setProperty("--public-profile-menu-top", `${top}px`);
    }
    wrap.classList.toggle("open", Boolean(open));
    menu.hidden = !open;
    button.setAttribute("aria-expanded", open ? "true" : "false");
  }

  document.addEventListener("click", (event) => {
    const toggle = event.target.closest("#publicProfileMoreBtn");
    if (toggle) {
      event.preventDefault();
      event.stopPropagation();
      if (!requireLogin() || !state.publicProfile?.id || state.publicProfile?.isSelf) return;
      const wrap = byId("publicProfileMoreWrap");
      if (wrap) wrap.hidden = false;
      setPublicProfileMoreMenu(Boolean(byId("publicProfileMoreMenu")?.hidden));
      return;
    }
    if (event.target.closest("#publicProfileMoreMenu")) return;
    if (!event.target.closest("#publicProfileMoreWrap")) setPublicProfileMoreMenu(false);
  }, true);

  byId("publicProfileMoreMenu")?.addEventListener("click", async (event) => {
    const actionButton = event.target.closest("[data-public-profile-action]");
    if (!actionButton || !requireLogin()) return;
    event.preventDefault();
    event.stopPropagation();
    const action = actionButton.dataset.publicProfileAction;
    const target = state.publicProfile;
    if (!target?.id || target.isSelf) return;
    setPublicProfileMoreMenu(false);

    if (action === "friend") {
      try {
        await api("/api/friend-requests", {
          method: "POST",
          body: JSON.stringify({ toUserId: Number(target.id) })
        });
        state.friendRequests = await api("/api/friend-requests");
        showToast("Solicitacao de amizade enviada.");
      } catch (error) {
        showToast(error.message);
      }
      return;
    }

    if (action === "block") {
      try {
        const isBlocked = (state.blockedUsers || []).some((item) => Number(item.id) === Number(target.id));
        await api(`/api/users/${encodeURIComponent(target.id)}/block`, { method: isBlocked ? "DELETE" : "POST" });
        state.blockedUsers = (await api("/api/me/blocked-users")).users || [];
        if (!isBlocked) {
          const friends = await api("/api/friends");
          state.friends = friends.friends || [];
          renderFriends();
          renderFriendsPage();
        }
        const blockItem = byId("publicProfileMoreMenu")?.querySelector('[data-public-profile-action="block"]');
        if (blockItem) blockItem.textContent = isBlocked ? "Bloquear" : "Desbloquear";
        showToast(isBlocked ? "Usuario desbloqueado." : `${target.name || "Usuario"} bloqueado.`);
      } catch (error) { showToast(error.message); }
      return;
    }

    if (action === "report") {
      const dialog = byId("publicProfileReportDialog");
      const form = byId("publicProfileReportForm");
      if (!dialog || !form) return;
      form.dataset.userId = String(target.id);
      form.reset();
      setText("publicProfileReportUser", target.name || "esta conta");
      dialog.showModal();
    }
  });

  byId("publicProfileReportForm")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    try {
      const result = await api(`/api/users/${encodeURIComponent(form.dataset.userId)}/report`, {
        method: "POST",
        body: JSON.stringify({
          reason: byId("publicProfileReportReason")?.value || "",
          details: byId("publicProfileReportDetails")?.value || ""
        })
      });
      byId("publicProfileReportDialog")?.close();
      showToast(result.message || "Denuncia enviada para analise.");
    } catch (error) { showToast(error.message); }
  });

  byId("publicFollowBtn")?.addEventListener("click", async () => {
    if (!requireLogin()) return;
    if (!state.publicProfile?.id) return;

    try {
      const data = await api(`/api/users/${state.publicProfile.id}/follow`, { method: "POST" });
      state.publicProfile.followerCount = data.followerCount;
      state.publicProfile.isFollowing = data.isFollowing;
      setText("publicFollowerCount", data.followerCount);
      const followButton = byId("publicFollowBtn");
      if (followButton) {
        followButton.textContent = data.isFollowing ? "Seguindo" : "Seguir";
        followButton.classList.toggle("following", data.isFollowing);
      }
      showToast(data.isFollowing ? "Voce esta seguindo este perfil." : "Voce deixou de seguir este perfil.");
    } catch (error) {
      showToast(error.message);
    }
  });
}

function bindCommunityProfile() {
  const communityPostInput = byId("communityProfilePostInput");
  const communityPostButton = byId("communityProfilePostButton");
  const communityPostHint = byId("communityProfileComposerHint");
  const communityPostImageInput = byId("communityPostImageInput");
  const communityPostImagePreview = byId("communityPostImagePreview");
  const communityPostImagePreviewImg = byId("communityPostImagePreviewImg");
  const removeCommunityPostImageBtn = byId("removeCommunityPostImageBtn");
  let communityPostImageData = "";
  let communityForumMediaData = "";

  function syncCommunityComposerHint() {
    if (communityPostHint && communityPostInput) {
      communityPostHint.textContent = `${communityPostInput.value.length}/220`;
    }
  }

  function clearCommunityPostImage() {
    communityPostImageData = "";
    if (communityPostImageInput) communityPostImageInput.value = "";
    if (communityPostImagePreview) communityPostImagePreview.hidden = true;
    if (communityPostImagePreviewImg) communityPostImagePreviewImg.removeAttribute("src");
  }

  function readCommunityPostImage(file) {
    return new Promise((resolve, reject) => {
      if (!file) {
        resolve("");
        return;
      }
      if (!file.type.startsWith("image/")) {
        reject(new Error("Envie apenas imagens."));
        return;
      }
      if (file.size > 4 * 1024 * 1024) {
        reject(new Error("A imagem precisa ter no maximo 4 MB."));
        return;
      }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("Nao foi possivel carregar a imagem."));
      reader.onload = () => {
        const image = new Image();
        image.onerror = () => reject(new Error("Imagem invalida."));
        image.onload = () => {
          const scale = Math.min(1, 1280 / image.width, 720 / image.height);
          const width = Math.max(1, Math.round(image.width * scale));
          const height = Math.max(1, Math.round(image.height * scale));
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          canvas.getContext("2d").drawImage(image, 0, 0, width, height);
          resolve(canvas.toDataURL("image/jpeg", 0.82));
        };
        image.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function clearCommunityForumMedia() {
    communityForumMediaData = "";
    const input = byId("communityForumMediaInput");
    const preview = byId("communityForumMediaPreview");
    const image = byId("communityForumMediaPreviewImg");
    const video = byId("communityForumMediaPreviewVideo");
    if (input) input.value = "";
    if (preview) preview.hidden = true;
    if (image) {
      image.hidden = true;
      image.removeAttribute("src");
    }
    if (video) {
      video.hidden = true;
      video.removeAttribute("src");
    }
  }

  function readCommunityForumMedia(file) {
    return new Promise((resolve, reject) => {
      if (!file) {
        resolve("");
        return;
      }
      if (!file.type.startsWith("image/") && !file.type.startsWith("video/")) {
        reject(new Error("Envie apenas imagem ou video."));
        return;
      }
      if (file.size > 5.5 * 1024 * 1024) {
        reject(new Error("O anexo precisa ter no maximo 5.5 MB."));
        return;
      }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("Nao foi possivel carregar o anexo."));
      reader.onload = () => resolve(String(reader.result || ""));
      reader.readAsDataURL(file);
    });
  }

  document.querySelectorAll("[data-community-profile-tab]").forEach((button) => {
    button.addEventListener("click", () => setCommunityProfileTab(button.dataset.communityProfileTab));
  });

  document.querySelectorAll("[data-profile-tab]").forEach((button) => {
    button.addEventListener("click", () => {
      state.profileTab = button.dataset.profileTab || "posts";
      document.querySelectorAll("[data-profile-tab]").forEach((item) => {
        item.classList.toggle("active", item === button);
      });
      renderProfilePosts();
    });
  });

  document.querySelectorAll("[data-community-profile-tab-link]").forEach((button) => {
    button.addEventListener("click", () => setCommunityProfileTab(button.dataset.communityProfileTabLink));
  });

  byId("communityProfileShareBtn")?.addEventListener("click", async () => {
    const url = window.location.href;
    try {
      await navigator.clipboard.writeText(url);
      showToast("Link da comunidade copiado.");
    } catch {
      showToast(url);
    }
  });

  byId("copyPublicUrlInlineBtn")?.addEventListener("click", async () => {
    const url = byId("profileEditorPublicUrl")?.textContent || publicProfileUrl();
    try {
      await navigator.clipboard.writeText(url);
      showToast("Link publico copiado.");
    } catch {
      showToast(url);
    }
  });

  byId("copyProfileUrlBtn")?.addEventListener("click", async () => {
    const url = publicProfileUrl();
    try {
      await navigator.clipboard.writeText(url);
      showToast("Link do perfil copiado.");
    } catch {
      showToast(url);
    }
  });

  byId("communityProfileMoreBtn")?.addEventListener("click", () => {
    if (state.publicCommunity?.canModerate || state.publicCommunity?.role === "owner") {
      setCommunityProfileTab("roles");
    } else {
      showToast("Mais opcoes em breve.");
    }
  });

  byId("communityForumNewTopicBtn")?.addEventListener("click", () => {
    if (!requireLogin() || !state.publicCommunity?.joined) {
      showToast("Entre na comunidade para criar topicos.");
      return;
    }
    byId("communityForumComposeForm").hidden = false;
    byId("communityForumTitleInput")?.focus();
  });

  byId("communityForumCancelTopicBtn")?.addEventListener("click", () => {
    byId("communityForumComposeForm").hidden = true;
    byId("communityForumTitleInput").value = "";
    byId("communityForumBodyInput").value = "";
    clearCommunityForumMedia();
  });

  byId("communityForumAttachMediaBtn")?.addEventListener("click", () => {
    byId("communityForumMediaInput")?.click();
  });

  byId("communityForumRemoveMediaBtn")?.addEventListener("click", clearCommunityForumMedia);

  byId("communityForumMediaInput")?.addEventListener("change", async () => {
    const input = byId("communityForumMediaInput");
    const file = input?.files?.[0];
    try {
      communityForumMediaData = await readCommunityForumMedia(file);
      const preview = byId("communityForumMediaPreview");
      const image = byId("communityForumMediaPreviewImg");
      const video = byId("communityForumMediaPreviewVideo");
      if (preview) preview.hidden = !communityForumMediaData;
      if (image && video) {
        const isVideo = file?.type.startsWith("video/");
        image.hidden = isVideo;
        video.hidden = !isVideo;
        if (isVideo) video.src = communityForumMediaData;
        else image.src = communityForumMediaData;
      }
    } catch (error) {
      clearCommunityForumMedia();
      showToast(error.message);
    }
  });

  byId("communityForumComposeForm")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!requireLogin() || !state.publicCommunity?.id) return;
    try {
      const data = await api(`/api/communities/${state.publicCommunity.id}/forum/topics`, {
        method: "POST",
        body: JSON.stringify({
          title: byId("communityForumTitleInput").value.trim(),
          body: byId("communityForumBodyInput").value.trim(),
          tag: byId("communityForumTagSelect").value,
          media: communityForumMediaData
        })
      });
      byId("communityForumComposeForm").hidden = true;
      byId("communityForumTitleInput").value = "";
      byId("communityForumBodyInput").value = "";
      byId("communityForumTagSelect").value = "Ajuda";
      clearCommunityForumMedia();
      state.communityForumTopicId = data.forumTopics?.[0]?.id || null;
      renderCommunityProfile(data);
      setCommunityProfileTab("forum");
      await loadCommunities();
      showToast("Topico criado no forum.");
    } catch (error) {
      showToast(error.message);
    }
  });

  byId("communityForumList")?.addEventListener("click", (event) => {
    if(event.target.closest("[data-forum-up]"))return;
    const topicCard = event.target.closest("[data-community-forum-topic]");
    if (!topicCard) return;
    state.communityForumTopicId = topicCard.dataset.communityForumTopic;
    renderCommunityForum(state.publicCommunity || {});
  });

  byId("communityForumTopicDetail")?.addEventListener("click", (event) => {
    if(event.target.closest("[data-forum-up]"))return;
    const likeButton = event.target.closest("[data-community-forum-comment-like]");
    if (likeButton) {
      event.preventDefault();
      if (!requireLogin() || !state.publicCommunity?.id) return;
      api(`/api/communities/${state.publicCommunity.id}/forum/topics/${likeButton.dataset.communityForumTopicLike}/comments/${likeButton.dataset.communityForumCommentLike}/like`, {
        method: "POST"
      }).then((data) => {
        renderCommunityProfile(data);
        setCommunityProfileTab("forum");
      }).catch((error) => showToast(error.message));
      return;
    }
    if (!event.target.closest("[data-community-forum-back]")) return;
    state.communityForumTopicId = null;
    renderCommunityForum(state.publicCommunity || {});
  });

  byId("communityForumTopicDetail")?.addEventListener("submit", async (event) => {
    const form = event.target.closest("[data-community-forum-comment]");
    if (!form) return;
    event.preventDefault();
    if (!requireLogin() || !state.publicCommunity?.id) return;
    const input = form.querySelector("input");
    try {
      const data = await api(`/api/communities/${state.publicCommunity.id}/forum/topics/${form.dataset.communityForumComment}/comments`, {
        method: "POST",
        body: JSON.stringify({ text: input.value.trim(),parentCommentId:form.dataset.parentCommentId||null })
      });
      input.value = "";
      renderCommunityProfile(data);
      setCommunityProfileTab("forum");
    } catch (error) {
      showToast(error.message);
    }
  });

  communityPostInput?.addEventListener("input", () => {
    if (communityPostInput.value.length > 220) {
      communityPostInput.value = communityPostInput.value.slice(0, 220);
    }
    syncCommunityComposerHint();
  });

  byId("chooseCommunityPostImageBtn")?.addEventListener("click", () => {
    communityPostImageInput?.click();
  });

  byId("chooseCommunityPostVideoBtn")?.addEventListener("click", () => {
    showToast("Video em posts da comunidade chega em breve.");
  });

  byId("communityCallPostBtn")?.addEventListener("click", () => {
    showToast("Calls da comunidade chegam em breve.");
  });

  communityPostImageInput?.addEventListener("change", async () => {
    try {
      communityPostImageData = await readCommunityPostImage(communityPostImageInput.files?.[0]);
      if (communityPostImagePreviewImg) communityPostImagePreviewImg.src = communityPostImageData;
      if (communityPostImagePreview) communityPostImagePreview.hidden = !communityPostImageData;
    } catch (error) {
      clearCommunityPostImage();
      showToast(error.message);
    }
  });

  removeCommunityPostImageBtn?.addEventListener("click", clearCommunityPostImage);

  communityPostButton?.addEventListener("click", async () => {
    if (!requireLogin() || !state.publicCommunity?.id) return;
    const text = communityPostInput?.value.trim() || "";
    if (!text && !communityPostImageData) {
      showToast("Escreva algo ou selecione uma imagem.");
      return;
    }
    try {
      await api(`/api/communities/${state.publicCommunity.id}/posts`, {
        method: "POST",
        body: JSON.stringify({ text, image: communityPostImageData })
      });
      communityPostInput.value = "";
      syncCommunityComposerHint();
      clearCommunityPostImage();
      await loadCommunityProfile(state.publicCommunity.id);
      await loadCommunities();
      showToast("Post publicado na comunidade.");
    } catch (error) {
      showToast(error.message);
    }
  });

  byId("communityProfileActionBtn").addEventListener("click", async () => {
    if (!requireLogin()) return;
    if (!state.publicCommunity?.id) return;

    const action = byId("communityProfileActionBtn").dataset.communityAction === "leave" ? "leave" : "join";
    try {
      await api(`/api/communities/${state.publicCommunity.id}/${action}`, { method: "POST" });
      await loadCommunityProfile(state.publicCommunity.id);
      await loadCommunities();
      showToast(action === "join"
        ? (state.publicCommunity.joinMode === "approval" ? "Pedido de entrada enviado." : "Voce entrou na comunidade.")
        : "Voce saiu da comunidade.");
    } catch (error) {
      showToast(error.message);
    }
  });

  byId("communityManageForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!requireLogin() || !state.publicCommunity?.id) return;
    try {
      const data = await api(`/api/communities/${state.publicCommunity.id}/settings`, {
        method: "PATCH",
        body: JSON.stringify({
          joinMode: byId("communityJoinModeSelect").value,
          postMode: byId("communityPostModeSelect").value,
          rules: byId("communityRulesInput").value
        })
      });
      renderCommunityProfile(data);
      await loadCommunities();
      showToast("Configuracoes da comunidade atualizadas.");
    } catch (error) {
      showToast(error.message);
    }
  });

  byId("communityProfilePosts").addEventListener("click", async (event) => {
    const likeButton = event.target.closest("[data-community-like]");
    const pinButton = event.target.closest("[data-community-pin]");
    const commentButton = event.target.closest("[data-community-focus-comment]");
    const shareButton = event.target.closest("[data-community-share-post]");
    const saveButton = event.target.closest("[data-community-post-save]");

    if (commentButton) {
      const postCard = document.querySelector(`[data-community-post="${commentButton.dataset.communityFocusComment}"]`);
      postCard?.querySelector(".comment-form input")?.focus();
      return;
    }

    if (shareButton) {
      const url = `${window.location.origin}${communityPath(state.publicCommunity?.id || "")}`;
      try {
        await navigator.clipboard.writeText(url);
        showToast("Link do post copiado.");
      } catch {
        showToast(url);
      }
      return;
    }

    if (saveButton) {
      if (!requireLogin()) return;
      try {
        const data = await api(`/api/communities/${encodeURIComponent(saveButton.dataset.communityId)}/posts/${encodeURIComponent(saveButton.dataset.communityPostSave)}/save`, { method: "POST" });
        syncCommunitySavedPost(data.post);
        await refreshCommunityProfile(saveButton.dataset.communityId);
        await loadCommunities();
        await refreshSavedPostCollections();
        showToast(data.saved ? "Post adicionado aos favoritos." : "Post removido dos favoritos.");
      } catch (error) { showToast(error.message); }
      return;
    }

    if (!likeButton && !pinButton) return;
    if (!requireLogin()) return;

    if (pinButton) {
      try {
        const data = await api(`/api/communities/${pinButton.dataset.communityId}/posts/${pinButton.dataset.communityPin}/pin`, {
          method: "PATCH"
        });
        renderCommunityProfile(data);
        await loadCommunities();
      } catch (error) {
        showToast(error.message);
      }
      return;
    }

    if (!likeButton) return;
    try {
      await api(`/api/communities/${likeButton.dataset.communityId}/posts/${likeButton.dataset.communityLike}/like`, { method: "POST" });
      await refreshCommunityProfile(likeButton.dataset.communityId);
    } catch (error) {
      showToast(error.message);
    }
  });

  byId("communityPendingList").addEventListener("click", async (event) => {
    const approveButton = event.target.closest("[data-community-approve]");
    const rejectButton = event.target.closest("[data-community-reject]");
    if (!approveButton && !rejectButton) return;
    if (!requireLogin() || !state.publicCommunity?.id) return;
    try {
      const targetUserId = approveButton?.dataset.communityApprove || rejectButton?.dataset.communityReject;
      const actionPath = approveButton ? "approve" : "reject";
      const data = await api(`/api/communities/${state.publicCommunity.id}/join-requests/${targetUserId}/${actionPath}`, { method: "POST" });
      renderCommunityProfile(data);
      await loadCommunities();
      showToast(approveButton ? "Pedido aprovado." : "Pedido recusado.");
    } catch (error) {
      showToast(error.message);
    }
  });

  byId("communityRolesList").addEventListener("change", async (event) => {
    const select = event.target.closest("[data-community-role-user]");
    if (!select || !requireLogin() || !state.publicCommunity?.id) return;
    try {
      const data = await api(`/api/communities/${state.publicCommunity.id}/members/${select.dataset.communityRoleUser}/role`, {
        method: "PATCH",
        body: JSON.stringify({ role: select.value })
      });
      renderCommunityProfile(data);
      await loadCommunities();
      showToast("Cargo atualizado.");
    } catch (error) {
      showToast(error.message);
    }
  });

  byId("communityRolesList").addEventListener("click", async (event) => {
    const muteButton = event.target.closest("[data-community-mute]");
    const kickButton = event.target.closest("[data-community-kick]");
    if (!muteButton && !kickButton) return;
    if (!requireLogin() || !state.publicCommunity?.id) return;
    try {
      if (muteButton) {
        const targetUserId = muteButton.dataset.communityMute;
        const isMuted = muteButton.dataset.communityMuted === "1";
        const data = await api(`/api/communities/${state.publicCommunity.id}/members/${targetUserId}/mute`, {
          method: "PATCH",
          body: JSON.stringify({ action: isMuted ? "unmute" : "mute", duration: "24h" })
        });
        renderCommunityProfile(data);
        await loadCommunities();
        showToast(isMuted ? "Membro desmutado." : "Membro silenciado por 24h.");
        return;
      }
      if (kickButton) {
        const targetUserId = kickButton.dataset.communityKick;
        const data = await api(`/api/communities/${state.publicCommunity.id}/members/${targetUserId}`, {
          method: "DELETE"
        });
        renderCommunityProfile(data);
        await loadCommunities();
        showToast("Membro expulso.");
      }
    } catch (error) {
      showToast(error.message);
    }
  });
}

function bindFeed() {
  const postInput = byId("postInput");
  const postImageInput = byId("postImageInput");
  const postVideoInput = byId("postVideoInput");
  const postImagePreview = byId("postImagePreview");
  const postImagePreviewImg = byId("postImagePreviewImg");
  const postVideoPreview = byId("postVideoPreview");
  const removePostImageBtn = byId("removePostImageBtn");
  const choosePostImageBtn = byId("choosePostImageBtn");
  const choosePostVideoBtn = byId("choosePostVideoBtn");
  const composerHint = byId("composerHint");
  const feedSearchForm = byId("feedSearchForm");
  const feedSearchInput = byId("feedSearchInput");
  const feedSearchResults = byId("feedSearchResults");
  const feedFilterTabs = document.querySelectorAll("[data-feed-filter]");
  const feedFilterBar = byId("feedFilterBar");
  const feedSortMenu = byId("feedSortMenu");
  const feedSortTrigger = byId("feedSortTrigger");
  const feedSortLabel = byId("feedSortLabel");
  const feedSortPopover = byId("feedSortPopover");
  const feedSortOptions = document.querySelectorAll("[data-feed-sort]");
  let postImagePreviewUrl = null;
  let selectedPostMedia=[];
  let selectedPostUrls=[];
  let feedSearchDebounce = null;
  const feedSortLabels = {
    recent: "Mais recentes",
    popular: "Mais curtidos",
    commented: "Mais comentados"
  };

  function closeFeedSortMenu() {
    if (feedSortPopover) feedSortPopover.hidden = true;
    if (feedSortTrigger) feedSortTrigger.setAttribute("aria-expanded", "false");
    feedSortMenu?.classList.remove("open");
  }

  function syncFeedFilterControls() {
    feedFilterTabs.forEach((button) => {
      button.classList.toggle("active", button.dataset.feedFilter === (state.feedFilter || "for-you"));
    });
    const currentSort = state.feedSort || "recent";
    if (feedSortLabel) feedSortLabel.textContent = feedSortLabels[currentSort] || feedSortLabels.recent;
    feedSortOptions.forEach((button) => {
      const active = button.dataset.feedSort === currentSort;
      button.classList.toggle("active", active);
      button.setAttribute("aria-checked", String(active));
    });
  }

  function syncFeedSearchControls() {
    feedSearchInput.value = state.feedSearch.q || "";
    const hasSearch = Boolean((state.feedSearch.q || "").trim());
    if (!hasSearch) {
      state.feedFilter = "for-you";
      state.feedSort = "recent";
      syncFeedFilterControls();
    }
    if (feedFilterBar) feedFilterBar.hidden = !hasSearch;
    if (!hasSearch) closeFeedSortMenu();
    renderGlobalSearchResults();
  }

  async function runFeedSearchFromControls() {
    state.feedSearch.q = feedSearchInput.value.trim();
    await refreshFeedSearch();
  }

  function clearPostImagePreview() {
    selectedPostMedia=[];selectedPostUrls.forEach(url=>URL.revokeObjectURL(url));selectedPostUrls=[];byId("postMediaSelection").replaceChildren();
    postImageInput.value = "";
    postVideoInput.value = "";
    postImagePreview.hidden = true;
    postImagePreview.classList.remove("is-image", "is-video");
    postImagePreviewImg.hidden = false;
    postImagePreviewImg.removeAttribute("src");
    postVideoPreview.hidden = true;
    postVideoPreview.removeAttribute("src");
    postVideoPreview.load();
    if (postImagePreviewUrl) {
      URL.revokeObjectURL(postImagePreviewUrl);
      postImagePreviewUrl = null;
    }
  }

  function setPostMediaPreview(file, type) {
    if (postImagePreviewUrl) {
      URL.revokeObjectURL(postImagePreviewUrl);
    }
    postImagePreviewUrl = URL.createObjectURL(file);
    if (type === "video") {
      postImagePreview.classList.remove("is-image");
      postImagePreview.classList.add("is-video");
      postImagePreviewImg.hidden = true;
      postImagePreviewImg.removeAttribute("src");
      postVideoPreview.hidden = false;
      postVideoPreview.src = postImagePreviewUrl;
    } else {
      postImagePreview.classList.remove("is-video");
      postImagePreview.classList.add("is-image");
      postVideoPreview.hidden = true;
      postVideoPreview.removeAttribute("src");
      postVideoPreview.load();
      postImagePreviewImg.hidden = false;
      postImagePreviewImg.src = postImagePreviewUrl;
    }
    postImagePreview.hidden = false;
  }

  postInput.addEventListener("input", () => {
    if (postInput.value.length > 220) {
      postInput.value = postInput.value.slice(0, 220);
    }
    composerHint.textContent = `${postInput.value.length}/220`;
  });

  function renderSelectedPostMedia(){
    selectedPostUrls.forEach(url=>URL.revokeObjectURL(url));selectedPostUrls=selectedPostMedia.map(file=>URL.createObjectURL(file));
    byId('postMediaSelection').innerHTML=selectedPostMedia.map((file,i)=>`<div class="composer-media-tile">${file.type.startsWith('video/')?`<video src="${selectedPostUrls[i]}" muted playsinline preload="metadata"></video>`:`<img src="${selectedPostUrls[i]}" alt="Prévia ${i+1}">`}<span>${i+1} · ${escapeAttr(file.name)}</span><button type="button" data-remove-selected-media="${i}" aria-label="Remover mídia ${i+1}">×</button><button type="button" data-move-selected-media="${i}" aria-label="Mover mídia ${i+1} para a esquerda" ${i===0?'disabled':''}>←</button></div>`).join('');
    postImagePreview.hidden=true;
  }
  function addPostMedia(input){const incoming=[...input.files];input.value='';const next=[...selectedPostMedia,...incoming];if(next.length>10){showToast('Selecione até 10 mídias.');return;}let total=0;for(const file of next){const image=['image/png','image/jpeg','image/webp','image/gif'].includes(file.type),video=['video/mp4','video/webm'].includes(file.type);if(!image&&!video){showToast('Use PNG, JPG, WebP, GIF, MP4 ou WebM.');return;}if(file.size>(image?6:30)*1024*1024){showToast('Limite: 6 MB por imagem e 30 MB por vídeo.');return;}total+=file.size;}if(total>100*1024*1024){showToast('O total deve ter até 100 MB.');return;}selectedPostMedia=next;renderSelectedPostMedia();}
  postImageInput.addEventListener('change',()=>addPostMedia(postImageInput));
  postVideoInput.addEventListener('change',()=>addPostMedia(postVideoInput));
  byId('postMediaSelection').addEventListener('click',event=>{const remove=event.target.closest('[data-remove-selected-media]'),move=event.target.closest('[data-move-selected-media]');if(remove)selectedPostMedia.splice(Number(remove.dataset.removeSelectedMedia),1);if(move){const i=Number(move.dataset.moveSelectedMedia);if(i>0)[selectedPostMedia[i-1],selectedPostMedia[i]]=[selectedPostMedia[i],selectedPostMedia[i-1]];}if(remove||move)renderSelectedPostMedia();});

  removePostImageBtn.addEventListener("click", clearPostImagePreview);

  choosePostImageBtn.addEventListener("click", () => {
    postImageInput.click();
  });

  choosePostVideoBtn.addEventListener("click", () => {
    postVideoInput.click();
  });

  byId("postButton").addEventListener("click", async () => {
    const text = postInput.value.trim();
    const image = selectedPostMedia.length>0;
    if (!requireLogin()) return;
    if (!text && !image) {
      showToast("Escreva algo ou adicione uma imagem.");
      return;
    }

    const publishButton=byId("postButton");if(publishButton.disabled)return;publishButton.disabled=true;
    try {
      const body = new FormData();
      body.append("text", text);
      selectedPostMedia.forEach(file=>body.append("media",file));
      const data = await api('/api/posts',{method:'POST',body});
      if(!Array.isArray(data.posts))throw new Error('O servidor não retornou o post. Reinicie o servidor para carregar o suporte a várias mídias.');
      state.posts = data.posts;
      state.profilePosts = (await api("/api/me/posts")).posts || [];
      postInput.value = "";
      clearPostImagePreview();
      composerHint.textContent = "0/220";
      await refreshFeedSearch();
      renderProfilePosts();
      showToast("Post salvo no feed.");
    } catch (error) {
      showToast(String(error.message).includes("Unexpected field") ? "O servidor ainda usa o envio antigo. Reinicie com Ctrl+C e npm start, depois atualize com Ctrl+F5." : error.message);
    } finally { publishButton.disabled=false; }
  });

  byId("feedList").addEventListener("click", async (event) => {
    const mediaButton = event.target.closest("[data-media-src]");
    const saveButton = event.target.closest("[data-post-save]");
    const communitySaveButton = event.target.closest("[data-community-post-save]");
    const communityLikeButton = event.target.closest("[data-community-like]");
    const communityCommentButton = event.target.closest("[data-community-focus-comment]");
    const communityReportButton = event.target.closest("[data-community-report]");
    const communityShareButton = event.target.closest("[data-community-share-post]");
    const likeButton = event.target.closest("[data-like]");
    const commentButton = event.target.closest("[data-focus-comment]");
    const reportButton = event.target.closest("[data-report]");
    const commentLikeButton = event.target.closest("[data-comment-like]");
    const commentReportButton = event.target.closest("[data-comment-report]");
    const repostButton = event.target.closest("[data-repost]");

    if (mediaButton) {
      openMediaModal({
        src: mediaButton.dataset.mediaSrc || "",
        alt: mediaButton.dataset.mediaAlt || "Midia do post",
        type: mediaButton.dataset.mediaType || "image"
      });
      return;
    }

    if (saveButton) {
      if (!requireLogin()) return;
      saveButton.disabled = true;
      try {
        const data = await api(`/api/posts/${encodeURIComponent(saveButton.dataset.postSave)}/save`, { method: "POST" });
        syncPostPayloadAcrossViews(data.post);
        const savedData = await api("/api/me/saved-posts");
        state.savedPosts = savedData.posts || [];
        renderFeed();
        showToast(data.saved ? "Post salvo." : "Post removido dos salvos.");
      } catch (error) {
        showToast(error.message);
      } finally {
        saveButton.disabled = false;
      }
      return;
    }

    if (communitySaveButton) {
      if (!requireLogin()) return;
      communitySaveButton.disabled = true;
      try {
        const data = await api(`/api/communities/${encodeURIComponent(communitySaveButton.dataset.communityId)}/posts/${encodeURIComponent(communitySaveButton.dataset.communityPostSave)}/save`, { method: "POST" });
        syncCommunitySavedPost(data.post);
        await reloadFeedAfterCommunityAction();
        await loadCommunities();
        await refreshSavedPostCollections();
        showToast(data.saved ? "Post adicionado aos favoritos." : "Post removido dos favoritos.");
      } catch (error) {
        showToast(error.message);
      } finally {
        communitySaveButton.disabled = false;
      }
      return;
    }

    if (communityLikeButton) {
      try {
        await api(`/api/communities/${communityLikeButton.dataset.communityId}/posts/${communityLikeButton.dataset.communityLike}/like`, { method: "POST" });
        await reloadFeedAfterCommunityAction();
      } catch (error) {
        showToast(error.message);
      }
      return;
    }

    if (communityReportButton) {
      openReportModal(communityReportButton.dataset.communityReport, "community", communityReportButton.dataset.communityId);
      return;
    }

    if (communityShareButton) {
      const url = `${window.location.origin}${communityPath(communityShareButton.dataset.communityId || "")}`;
      try {
        await navigator.clipboard.writeText(url);
        showToast("Link da comunidade copiado.");
      } catch {
        showToast(url);
      }
      return;
    }

    if (communityCommentButton) {
      const postCard = document.querySelector(`[data-community-post="${communityCommentButton.dataset.communityFocusComment}"]`);
      postCard?.querySelector(".comment-form input")?.focus();
      return;
    }

    if (commentLikeButton) {
      try {
        const data = await api(`/api/posts/${commentLikeButton.dataset.commentPost}/comments/${commentLikeButton.dataset.commentLike}/like`, { method: "POST" });
        syncFeedPostsFromResponse(data.posts || []);
        if (!updateFeedCommentLike(commentLikeButton.dataset.commentPost, commentLikeButton.dataset.commentLike)) {
          renderFeed();
        }
        renderProfilePosts();
      } catch (error) {
        showToast(error.message);
      }
      return;
    }

    if (commentReportButton) {
      openReportModal(commentReportButton.dataset.commentPost, "feed", null, commentReportButton.dataset.commentReport);
      return;
    }

    if (likeButton) {
      let previousLikeState = null;
      try {
        previousLikeState = optimisticallyTogglePostLike(likeButton.dataset.like);
        const data = await api(`/api/posts/${likeButton.dataset.like}/like`, { method: "POST" });
        syncFeedPostsFromResponse(data.posts || []);
        syncPostPayloadAcrossViews(data.post);
        applyProfileInteractionsPayload(data);
        if (!updateFeedPostLike(likeButton.dataset.like, data.post || null)) {
          renderFeed();
        }
        renderProfilePosts();
      } catch (error) {
        if (previousLikeState) {
          syncPostPayloadAcrossViews(previousLikeState);
          updateFeedPostLike(likeButton.dataset.like, previousLikeState);
          renderFeed();
          renderProfilePosts();
        }
        showToast(error.message);
      }
      return;
    }

    if (repostButton) {
      try {
        const data = await api(`/api/posts/${repostButton.dataset.repost}/repost`, { method: "POST" });
        syncFeedPostsFromResponse(data.posts || []);
        applyProfileInteractionsPayload(data);
        state.profilePosts = (await api("/api/me/posts")).posts || [];
        renderFeed();
        renderProfilePosts();
        showToast(data.reposted ? "Post repostado." : "Repost removido.");
      } catch (error) {
        showToast(error.message);
      }
      return;
    }

    if (reportButton) {
      openReportModal(reportButton.dataset.report);
      return;
    }

    if (commentButton) {
      const postCard = document.querySelector(`[data-post="${commentButton.dataset.focusComment}"]`);
      postCard?.querySelector(".comment-form input")?.focus();
    }
  });

  byId("feedList").addEventListener("submit", async (event) => {
    const communityForm = event.target.closest("[data-community-comment-form]");
    if (communityForm) {
      event.preventDefault();
      const input = communityForm.querySelector("input");
      const text = input.value.trim();
      if (!text) return;

      try {
        await api(`/api/communities/${communityForm.dataset.communityId}/posts/${communityForm.dataset.communityCommentForm}/comments`, {
          method: "POST",
          body: JSON.stringify({ text })
        });
        await reloadFeedAfterCommunityAction();
      } catch (error) {
        showToast(error.message);
      }
      return;
    }

    const form = event.target.closest("[data-comment-form]");
    if (!form) return;
    event.preventDefault();
    const input = form.querySelector("input");
    const text = input.value.trim();
    if (!text) return;

    try {
      const data = await api(`/api/posts/${form.dataset.commentForm}/comments`, {
        method: "POST",
        body: JSON.stringify({ text })
      });
      state.posts = data.posts;
      await refreshFeedSearch();
      renderProfilePosts();
    } catch (error) {
      showToast(error.message);
    }
  });

  byId("friendsList").addEventListener("click", (event) => {
    const button = event.target.closest("[data-message]");
    if (!button) return;
    openFriendMessage(button.dataset.message);
  });

  feedSearchForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!requireLogin()) return;
    try {
      await runFeedSearchFromControls();
    } catch (error) {
      showToast(error.message);
    }
  });

  feedSearchInput.addEventListener("input", () => {
    state.feedSearch.q = feedSearchInput.value.trim();
    syncFeedSearchControls();
    if (feedSearchDebounce) {
      clearTimeout(feedSearchDebounce);
    }
    feedSearchDebounce = setTimeout(async () => {
      if (!state.token) return;
      try {
        await runFeedSearchFromControls();
      } catch (error) {
        showToast(error.message);
      }
    }, 300);
  });

  feedSearchResults?.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-search-tag]");
    if (!button) return;
    state.feedSearch.q = button.dataset.searchTag || "";
    syncFeedSearchControls();
    try {
      await refreshFeedSearch();
    } catch (error) {
      showToast(error.message);
    }
  });

  byId("communityProfilePosts").addEventListener("submit", async (event) => {
    const form = event.target.closest("[data-community-comment-form]");
    if (!form) return;
    event.preventDefault();
    if (!requireLogin()) return;
    const input = form.querySelector("input");
    const text = input.value.trim();
    if (!text) return;

    try {
      const data = await api(`/api/communities/${form.dataset.communityId}/posts/${form.dataset.communityCommentForm}/comments`, {
        method: "POST",
        body: JSON.stringify({ text })
      });
      input.value="";
      await refreshCommunityProfile(form.dataset.communityId);
      await loadCommunities();
      showToast("Comentario publicado.");
    } catch (error) {
      showToast(error.message);
    }
  });

  feedFilterTabs.forEach((button) => {
    button.addEventListener("click", () => {
      state.feedFilter = button.dataset.feedFilter || "for-you";
      syncFeedFilterControls();
      renderFeed();
    });
  });

  feedSortTrigger?.addEventListener("click", () => {
    const nextOpen = Boolean(feedSortPopover?.hidden);
    if (feedSortPopover) feedSortPopover.hidden = !nextOpen;
    feedSortTrigger.setAttribute("aria-expanded", String(nextOpen));
    feedSortMenu?.classList.toggle("open", nextOpen);
  });

  feedSortOptions.forEach((button) => {
    button.addEventListener("click", () => {
      state.feedSort = button.dataset.feedSort || "recent";
      syncFeedFilterControls();
      closeFeedSortMenu();
      renderFeed();
    });
  });

  document.addEventListener("click", (event) => {
    if (!feedSortMenu?.contains(event.target)) closeFeedSortMenu();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeFeedSortMenu();
  });

  feedSortPopover?.addEventListener("click", (event) => {
    event.stopPropagation();
  });

  feedSortTrigger?.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowDown" && event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    if (feedSortPopover) feedSortPopover.hidden = false;
    feedSortTrigger.setAttribute("aria-expanded", "true");
    feedSortMenu?.classList.add("open");
    feedSortOptions[0]?.focus();
  });

  feedSortOptions.forEach((button, index) => {
    button.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        closeFeedSortMenu();
        feedSortTrigger?.focus();
        return;
      }
      if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
      event.preventDefault();
      const direction = event.key === "ArrowDown" ? 1 : -1;
      const next = (index + direction + feedSortOptions.length) % feedSortOptions.length;
      feedSortOptions[next]?.focus();
    });
  });

  syncFeedFilterControls();
  syncFeedSearchControls();
}

function openReportModal(postId, type = "feed", communityId = null, commentId = null) {
  state.reportingMode = "content";
  setReportSubmitting(false);
  state.reportingPostId = postId;
  state.reportingPostType = type;
  state.reportingCommunityId = communityId;
  state.reportingCommentId = commentId;
  configureReportModal("content");
  byId("reportReason").value = "";
  byId("reportDetails").value = "";
  byId("reportModal").hidden = false;
}

function setReportSubmitting(isSubmitting) {
  state.reportSubmitting = Boolean(isSubmitting);
  const submitButton = byId("reportSubmitBtn") || byId("reportForm")?.querySelector('button[type="submit"]');
  if (!submitButton) return;
  submitButton.disabled = state.reportSubmitting;
  submitButton.textContent = state.reportSubmitting ? "Enviando..." : "Enviar report";
}

function configureReportModal(mode = "content") {
  const isBug = mode === "bug";
  const title = byId("reportModalTitle");
  const subtitle = byId("reportModalSubtitle");
  const reasonLabel = byId("reportReasonLabel");
  const reason = byId("reportReason");
  const details = byId("reportDetails");
  const priority = byId("bugReportPriority");
  const attachment = byId("bugReportAttachment");
  const attachmentName = byId("bugReportAttachmentName");

  if (title) title.textContent = isBug ? "Reportar bug" : "Reportar publicacao";
  if (subtitle) subtitle.textContent = isBug
    ? "Descreva o problema e anexe uma imagem ou video se ajudar."
    : "Conte o que ha de errado com este post.";
  if (reasonLabel) reasonLabel.textContent = isBug ? "Tipo de problema" : "Motivo";
  if (reason) {
    reason.innerHTML = isBug
      ? `
        <option value="">Selecione</option>
        <option value="visual">Erro visual ou layout quebrado</option>
        <option value="navigation">Navegacao ou botao sem resposta</option>
        <option value="media">Imagem, video ou upload com falha</option>
        <option value="login">Login, conta ou perfil</option>
        <option value="messages">Mensagens ou notificacoes</option>
        <option value="other">Outro</option>
      `
      : `
        <option value="">Selecione</option>
        <option value="spam">Spam</option>
        <option value="abuse">Abuso ou assedio</option>
        <option value="hate">Discurso de odio</option>
        <option value="scam">Golpe ou fraude</option>
        <option value="other">Outro</option>
      `;
    reason.value = "";
  }
  if (details) {
    details.value = "";
    details.placeholder = isBug ? "O que aconteceu? Em qual tela? O que voce esperava?" : "Opcional";
  }
  if (priority) priority.value = "normal";
  if (attachment) attachment.value = "";
  if (attachmentName) attachmentName.textContent = "PNG, JPG, GIF, MP4 ou WebM ate 50 MB.";
  document.querySelectorAll(".bug-report-field").forEach((field) => {
    field.hidden = !isBug;
  });
}

function openBugReportModal() {
  if (!requireLogin()) return;
  state.reportingMode = "bug";
  setReportSubmitting(false);
  state.reportingPostId = null;
  state.reportingPostType = "bug";
  state.reportingCommunityId = null;
  state.reportingCommentId = null;
  configureReportModal("bug");
  closeSidebarMenu();
  byId("reportModal").hidden = false;
}

function closeReportModal() {
  setReportSubmitting(false);
  state.reportingPostId = null;
  state.reportingPostType = "feed";
  state.reportingCommunityId = null;
  state.reportingCommentId = null;
  state.reportingMode = "content";
  byId("reportModal").hidden = true;
}

function closeChatMediaModal() {
  const modal = byId("chatMediaModal");
  const image = byId("chatMediaModalImage");
  const video = byId("chatMediaModalVideo");
  if (modal) modal.hidden = true;
  if (image) image.removeAttribute("src");
  if (video) {
    video.pause();
    video.removeAttribute("src");
    video.load();
    video.hidden = true;
  }
  if (image) image.hidden = false;
}

function openMediaModal({ src, alt = "Midia", type = "image" }) {
  const modal = byId("chatMediaModal");
  const image = byId("chatMediaModalImage");
  const video = byId("chatMediaModalVideo");
  if (!modal || !image || !video || !src) return;

  const isVideo = type === "video";
  image.hidden = true;
  image.removeAttribute("src");
  image.alt = "";
  video.pause();
  video.hidden = true;
  video.removeAttribute("src");
  video.load();

  image.hidden = isVideo;
  video.hidden = !isVideo;

  if (isVideo) {
    video.src = src;
    video.load();
  } else {
    image.src = src;
    image.alt = alt;
  }

  modal.hidden = false;
}

function adminReportDetailField(label,value,wide=false){const safe=String(value??'').trim()||'—';return `<div class="admin-report-detail-field ${wide?'wide':''}"><strong>${escapeAttr(label)}</strong><p>${escapeAttr(safe).replace(/\r?\n/g,'<br>')}</p></div>`;}
function openAdminReportDetails(kind,id){
 const dialog=byId('adminReportDetailDialog'),body=byId('adminReportDetailBody'),form=byId('adminReportReplyForm');if(!dialog||!body||!form)return;
 const report=kind==='bug'?(state.adminDashboard?.bugReports||[]).find(item=>String(item.id)===String(id)):(state.adminDashboard?.reports||[]).find(item=>String(item.id)===String(id));if(!report)return;
 const stamp=report.createdAt?new Date(report.createdAt).toLocaleString('pt-BR'):'—';let fields=[];
 if(kind==='bug'){
   const labels={visual:'Erro visual',navigation:'Navegação',media:'Mídia ou upload',login:'Login ou perfil',messages:'Mensagens',other:'Outro'};
   const priorities={normal:'Normal',high:'Alta',critical:'Crítica'};
   fields=[adminReportDetailField('Tipo','Report de bug'),adminReportDetailField('ID',report.id),adminReportDetailField('Usuário',`${report.user?.name||'Desconhecido'}${report.user?.slug?` (@${report.user.slug})`:''}`),adminReportDetailField('Data',stamp),adminReportDetailField('Categoria',labels[report.category]||report.category||'Outro'),adminReportDetailField('Prioridade',priorities[report.priority]||'Normal'),adminReportDetailField('Página',report.page||'Não informada'),adminReportDetailField('Navegador',report.userAgent||'Não informado',true),adminReportDetailField('Descrição',report.details||'Sem detalhes informados.',true)];
   const url=String(report.attachment?.url||'');if(url&&(url.startsWith('/')&&!url.startsWith('//')||/^https?:\/\//i.test(url))){const isVideo=String(report.attachment?.mimeType||'').startsWith('video/');fields.push(`<div class="admin-report-detail-field wide"><strong>Anexo</strong><p><a href="${escapeAttr(url)}" target="_blank" rel="noreferrer">Abrir anexo</a></p>${isVideo?`<video class="admin-report-detail-media" src="${escapeAttr(url)}" controls preload="metadata"></video>`:`<img class="admin-report-detail-media" src="${escapeAttr(url)}" alt="Anexo enviado no report">`}</div>`);}
 }else{
   const type=report.type==='user'?'Denúncia de conta':report.type==='comment'?'Denúncia de comentário':'Denúncia de publicação';
   fields=[adminReportDetailField('Tipo',type),adminReportDetailField('ID',report.id),adminReportDetailField('Reportado por',`${report.reporter?.name||'Desconhecido'}${report.reporter?.slug?` (@${report.reporter.slug})`:''}`),adminReportDetailField('Data',stamp),adminReportDetailField('Motivo',report.reason||'Sem motivo'),adminReportDetailField('Escopo',report.scope==='community'?`Comunidade: ${report.communityName||'—'}`:report.scope==='account'?'Conta':'Feed'),adminReportDetailField('Autor do conteúdo',`${report.author?.name||'Desconhecido'}${report.author?.slug?` (@${report.author.slug})`:''}`,true),adminReportDetailField(report.type==='user'?'Conta denunciada':'Conteúdo reportado',report.type==='user'?`Perfil de ${report.author?.name||'usuário'}`:report.text||'Conteúdo vazio',true)];
   if(report.parentText)fields.push(adminReportDetailField('Publicação original',report.parentText,true));if(report.details)fields.push(adminReportDetailField('Detalhes fornecidos',report.details,true));
   const url=String(report.image?.url||'');if(url&&(url.startsWith('/')&&!url.startsWith('//')||/^https?:\/\//i.test(url)))fields.push(`<div class="admin-report-detail-field wide"><strong>Mídia da publicação</strong><p><a href="${escapeAttr(url)}" target="_blank" rel="noreferrer">Abrir mídia</a></p><img class="admin-report-detail-media" src="${escapeAttr(url)}" alt="Mídia do conteúdo reportado"></div>`);
 }
 body.innerHTML=`<div class="admin-report-detail-grid">${fields.join('')}</div>`;dialog.dataset.reportKind=kind;dialog.dataset.reportId=String(id);form.dataset.reportKind=kind;form.dataset.reportId=String(id);form.reset();byId('adminReportReplyStatus').textContent='';form.querySelector('[type="submit"]').disabled=!(kind==='bug'?report.user?.id:report.reporter?.id);dialog.showModal();
}

function renderAdmin() {
  const stats = state.adminDashboard?.stats || {};
  const period = state.adminDashboard?.period || {};
  const server = state.adminDashboard?.server || {};
  const site = state.adminDashboard?.site || {};
  const roles = state.adminDashboard?.roles || [];
  const statGrid = byId("adminStatsGrid");
  const adminDateRange = byId("adminDateRange");
  const reportsList = byId("adminReportsList");
  const reportsFullList = byId("adminReportsFullList");
  const recentUsers = byId("adminRecentUsers");
  const manageUsersList = byId("adminUsersManageList");
  const bannedUsersList = byId("adminBannedUsersList");
  const bansFullList = byId("adminBansFullList");
  const betaStatus = byId("adminBetaStatus");
  const betaEndAt = byId("adminBetaEndAt");
  const betaCount = byId("adminBetaCount");
  const betaEnabledInput = byId("adminBetaEnabled");
  const betaEndDateInput = byId("adminBetaEndDate");
  const adsList = byId("adminAdsList");
  const logDateRange = byId("adminLogDateRange");
  if (!statGrid || !reportsList || !recentUsers || !manageUsersList) return;
  ["adminSidebarName", "adminTopName"].forEach((id) => setText(id, state.user?.name || "Admin"));
  if (adminDateRange) adminDateRange.value = state.adminDashboardRange || "30d";
  if (logDateRange) logDateRange.value = state.adminLogRange || "30d";
  ["adminSidebarAvatar", "adminTopAvatar"].forEach((id) => {
    const target = byId(id);
    if (!target) return;
    target.innerHTML = state.user?.avatar ? `<img src="${state.user.avatar}" alt="">` : initials(state.user?.name || "Admin");
  });

  const numberLabel = (value) => Number(value || 0).toLocaleString("pt-BR");
  const uptimeLabel = (seconds = 0) => {
    const total = Math.max(0, Number(seconds) || 0);
    const days = Math.floor(total / 86400);
    const hours = Math.floor((total % 86400) / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    return [days ? `${days}d` : "", hours ? `${hours}h` : "", `${minutes}min`].filter(Boolean).join(" ");
  };

  const items = [
    ["Usuarios registrados", period.users ?? stats.users ?? 0, "USR", "blue"],
    ["Online agora", stats.onlineUsers || 0, "ON", "green"],
    ["Posts criados", period.posts ?? stats.posts ?? 0, "PST", "purple"],
    ["Reports pendentes", period.reports ?? stats.reports ?? 0, "REP", "orange"],
    ["Suspensoes ativas", period.bans ?? stats.activeBans ?? 0, "BAN", "red"],
    ["Cargos em uso", stats.roles || 0, "ROL", "cyan"]
  ];

  statGrid.innerHTML = items.map(([label, value, icon, tone]) => `
    <article class="admin-metric-card ${tone}">
      <span class="admin-metric-icon">${icon}</span>
      <div>
        <span>${label}</span>
        <strong>${Number(value || 0).toLocaleString("pt-BR")}</strong>
      </div>
    </article>
  `).join("");

  recentUsers.innerHTML = (state.adminDashboard.recentUsers || []).length
    ? state.adminDashboard.recentUsers.map((user) => `
      <article class="admin-compact-user">
        ${avatarMarkup(user, "friend-avatar")}
        <div>
          <strong>${profileLink(user.slug, user.name)}</strong>
          <span>${user.email || `@${user.slug}`}</span>
        </div>
        <small class="${user.online ? "admin-online" : ""}">${user.online ? "Online" : "Membro"}</small>
      </article>
    `).join("")
    : `<div class="empty-state">Nenhum usuario recente.</div>`;

  const manageUsersMarkup = (state.adminUsers || []).length
    ? state.adminUsers.map((user) => `
      <article class="admin-user-row admin-user-manage-row" data-admin-user-id="${user.id}">
        <div class="admin-user-main">
          ${avatarMarkup(user, "friend-avatar")}
          <div>
            <strong>${profileLink(user.slug, user.name)}</strong>
            <span>@${escapeAttr(user.slug || "usuario")}</span>
          </div>
        </div>
        <div class="admin-user-points">
          <span>${lp(user.lobbyPoints || 0)} LP</span>
          <input type="number" min="1" step="1" value="100" aria-label="LobbyPoints para ${escapeAttr(user.name)}" data-admin-lp-amount="${user.id}">
          <button class="secondary-button" type="button" data-admin-user-action="add-points">Adicionar LP</button>
        </div>
        <div class="admin-user-actions">
          <button
            class="${user.suspendedAt ? "secondary-button" : "danger-button"}"
            type="button"
            data-admin-user-action="${user.suspendedAt ? "reactivate" : "suspend"}"
            ${user.isAdmin ? "disabled" : ""}
          >
            ${user.suspendedAt ? "Reativar" : "Suspender"}
          </button>
          <button
            class="danger-button"
            type="button"
            data-admin-user-action="ban"
            ${user.isAdmin || (user.suspendedAt && !user.suspendedUntil) ? "disabled" : ""}
          >
            Banir
          </button>
        </div>
      </article>
    `).join("")
    : `<div class="empty-state">Nenhum usuario encontrado para este filtro.</div>`;
  manageUsersList.innerHTML = manageUsersMarkup;

  const reportsMarkup = (state.adminDashboard.reports || []).length
    ? state.adminDashboard.reports.map((report) => `
      <article class="admin-report" tabindex="0" aria-label="Abrir detalhes da denúncia: ${escapeAttr(report.reason || report.type)}" data-admin-report="${escapeAttr(report.id)}">
        <div class="admin-report-top">
          <div>
            <strong>${report.type === "user" ? "Conta denunciada" : report.type === "comment" ? "Comentario denunciado" : "Post denunciado"}</strong>
            <span>${report.type === "user" ? "Conta" : report.scope === "community" ? report.communityName : "Feed"} - ha ${timeLabel(report.createdAt)}</span>
          </div>
          <span class="admin-report-reason">${report.reason || "Sem motivo"}</span>
        </div>
        <p>${report.type === "user" ? `Perfil de ${report.author?.name || "usuario"}` : report.text || "Conteudo vazio"}</p>
        ${report.parentText ? `<small>Post original: ${report.parentText}</small>` : ""}
        <div class="admin-report-meta">
          <span>Autor: ${report.author?.slug ? profileLink(report.author.slug, report.author.name) : (report.author?.name || "Desconhecido")}</span>
          <span>Reportado por: ${report.reporter?.slug ? profileLink(report.reporter.slug, report.reporter.name) : (report.reporter?.name || "Desconhecido")}</span>
        </div>
        ${report.details ? `<div class="admin-report-details">${report.details}</div>` : ""}
        <div class="admin-report-actions">
          <button class="secondary-button" type="button" data-admin-report-action="dismiss">Ignorar</button>
          ${report.type === "user" ? ""
            : report.type === "comment"
             ? `<button class="danger-button" type="button" data-admin-report-action="delete-comment">Excluir comentario</button>`
            : `<button class="danger-button" type="button" data-admin-report-action="delete-post">Excluir post</button>`}
        </div>
      </article>
    `).join("")
    : `<div class="empty-state">Nenhuma denuncia pendente.</div>`;
  reportsList.innerHTML = reportsMarkup;
  if (reportsFullList) reportsFullList.innerHTML = reportsMarkup;

  const bugCategoryLabels = {
    visual: "Erro visual",
    navigation: "Navegacao",
    media: "Midia ou upload",
    login: "Login ou perfil",
    messages: "Mensagens",
    other: "Outro"
  };
  const bugPriorityLabels = {
    normal: "Normal",
    high: "Alta",
    critical: "Critica"
  };
  const bugReports = state.adminDashboard.bugReports || [];
  const bugReportsMarkup = bugReports.length
    ? bugReports.map((report) => `
      <article class="admin-report admin-bug-report" tabindex="0" aria-label="Abrir detalhes do bug reportado" data-admin-bug-report="${escapeAttr(report.id)}">
        <div class="admin-report-top">
          <div>
            <strong>${bugCategoryLabels[report.category] || "Bug reportado"}</strong>
            <span>${report.page || "Pagina nao informada"} - ha ${timeLabel(report.createdAt)}</span>
          </div>
          <span class="admin-report-reason ${report.status === "resolved" ? "admin-bug-report-status" : ""}">
            ${report.status === "resolved" ? "Resolvido" : (bugPriorityLabels[report.priority] || "Normal")}
          </span>
        </div>
        <p>${report.details || "Sem detalhes informados."}</p>
        <div class="admin-report-meta">
          <span>Reportado por: ${report.user?.slug ? profileLink(report.user.slug, report.user.name) : (report.user?.name || "Desconhecido")}</span>
          <span>Categoria: ${bugCategoryLabels[report.category] || report.category || "Outro"}</span>
        </div>
        ${report.attachment?.url ? `<a class="admin-bug-report-media" href="${escapeAttr(report.attachment.url)}" target="_blank" rel="noreferrer">Abrir anexo</a>` : ""}
      </article>
    `).join("")
    : `<div class="empty-state">Nenhum bug reportado.</div>`;
  const bugReportsList = byId("adminBugReportsList");
  if (bugReportsList) bugReportsList.innerHTML = bugReportsMarkup;
  setText("adminReportsTabCount", state.adminDashboard.reports?.length || 0);
  setText("adminBugsTabCount", bugReports.length);
  document.querySelectorAll("[data-admin-report-tab]").forEach((button) => {
    button.classList.toggle("active", button.dataset.adminReportTab === state.adminReportsTab);
  });
  document.querySelectorAll("[data-admin-report-panel]").forEach((panel) => {
    panel.classList.toggle("active", panel.dataset.adminReportPanel === state.adminReportsTab);
  });

  const bannedUsers = (state.adminUsers || []).filter((user) => user.suspendedAt);
  const bannedMarkup = bannedUsers.length
    ? bannedUsers.map((user) => `
      <article class="admin-ban-row" data-admin-user-id="${user.id}">
        ${avatarMarkup(user, "friend-avatar")}
        <div><strong>${profileLink(user.slug, user.name)}</strong><span>${user.suspensionReason || "Sem motivo informado"}</span></div>
        <small>${user.suspendedUntil ? new Date(user.suspendedUntil).toLocaleDateString("pt-BR") : "Permanente"}</small>
        <button class="secondary-button" type="button" data-admin-user-action="reactivate">Reativar</button>
      </article>
    `).join("")
    : `<div class="empty-state">Nenhum usuario banido recentemente.</div>`;
  if (bannedUsersList) bannedUsersList.innerHTML = bannedMarkup;
  if (bansFullList) bansFullList.innerHTML = bannedMarkup;

  const rangeStartTime = (range) => {
    const now = new Date();
    if (range === "all") return 0;
    if (range === "today") {
      now.setHours(0, 0, 0, 0);
      return now.getTime();
    }
    const days = { "7d": 7, "30d": 30, "180d": 180, "365d": 365 }[range] || 30;
    return Date.now() - days * 24 * 60 * 60 * 1000;
  };
  const activityItems = state.adminDashboard.activity || [];
  const activityMarkupFor = (items) => items.map((item) => `<article class="admin-activity-item"><span>LOG</span><p>${item.text || "Atividade registrada"}</p><small>${item.createdAt ? new Date(item.createdAt).toLocaleString("pt-BR") : "Agora"}</small></article>`).join("") || `<div class="empty-state">Nenhuma atividade recente.</div>`;
  const dashboardActivityTarget = byId("adminActivityList");
  if (dashboardActivityTarget) dashboardActivityTarget.innerHTML = activityMarkupFor(activityItems.slice(0, 6));
  const logSince = rangeStartTime(state.adminLogRange || "30d");
  const filteredActivityItems = activityItems.filter((item) => {
    if (!logSince) return true;
    const time = new Date(item.createdAt || 0).getTime();
    return Number.isFinite(time) && time >= logSince;
  });
  const fullActivityTarget = byId("adminActivityFullList");
  if (fullActivityTarget) fullActivityTarget.innerHTML = activityMarkupFor(filteredActivityItems);

  const serverMarkup = [
    ["Memoria do Node", server.heapPercent || 0, `${numberLabel(server.nodeMemoryMb)} MB RSS`],
    ["Conexoes ativas", Math.min(100, Number(server.onlineConnections || 0) * 10), numberLabel(server.onlineConnections)],
    ["Usuarios online", Math.min(100, Number(stats.onlineUsers || 0) * 10), numberLabel(stats.onlineUsers)],
    ["Uptime", Math.min(100, Math.round((Number(server.uptimeSeconds || 0) / 86400) * 100)), uptimeLabel(server.uptimeSeconds)]
  ].map(([label, value, extra]) => `<div class="admin-server-row"><span>${label}</span><strong>${extra || `${value}%`}</strong><i><b style="width:${Math.max(0, Math.min(100, Number(value) || 0))}%"></b></i></div>`).join("") + `<p class="admin-server-online">Status: ${server.status || "Online"}</p>`;
  ["adminServerStatus", "adminServerStatusFull"].forEach((id) => {
    const target = byId(id);
    if (target) target.innerHTML = serverMarkup;
  });

  const siteInfoMarkup = [
    ["Nome do Site", "LobbyChat"],
    ["URL", location.origin],
    ["Usuarios", numberLabel(site.users ?? stats.users)],
    ["Comunidades", numberLabel(site.communities ?? stats.communities)],
    ["Posts", numberLabel(site.posts ?? stats.posts)],
    ["Reports pendentes", numberLabel(site.reports ?? stats.reports)],
    ["Anuncios ativos", numberLabel(site.activeAds ?? stats.activeAds)],
    ["Banco de Dados", site.dataMode || server.dataMode || "JSON local"]
  ].map(([label, value]) => `<div><span>${label}</span><strong>${value}</strong></div>`).join("");
  ["adminSiteInfo", "adminSiteInfoFull"].forEach((id) => {
    const target = byId(id);
    if (target) target.innerHTML = siteInfoMarkup;
  });

  const chart = byId("adminActivityChart");
  if (chart) {
    const chartRows = state.adminDashboard.chart || [];
    const maxValue = Math.max(1, ...chartRows.map((row) => Number(row.users || 0) + Number(row.posts || 0) + Number(row.reports || 0)));
    const points = chartRows.map((row, index) => {
      const x = 20 + (index * (680 / Math.max(1, chartRows.length - 1)));
      const y = 220 - (((Number(row.users || 0) + Number(row.posts || 0) + Number(row.reports || 0)) / maxValue) * 160);
      return `${Math.round(x)} ${Math.round(y)}`;
    }).join(" L");
    chart.innerHTML = chartRows.length
      ? `<svg viewBox="0 0 720 250" role="img" aria-label="Atividade dos usuarios">
          <defs><linearGradient id="adminChartFill" x1="0" x2="0" y1="0" y2="1"><stop stop-color="#2f82ff" stop-opacity=".35"/><stop offset="1" stop-color="#2f82ff" stop-opacity="0"/></linearGradient></defs>
          <path d="M${points}" fill="none" stroke="#2f82ff" stroke-width="4"/>
          <path d="M${points} L700 240 L20 240 Z" fill="url(#adminChartFill)"/>
        </svg>`
      : `<div class="empty-state">Sem atividade suficiente para gerar o grafico.</div>`;
  }
  const roleChart = byId("adminRoleChart");
  if (roleChart) {
    const users = Math.max(1, stats.users || 1);
    roleChart.innerHTML = `
      <div class="admin-donut"><strong>${users.toLocaleString("pt-BR")}</strong><span>Total</span></div>
      <div class="admin-role-legend">
        ${roles.length ? roles.map((role) => `<span><i></i>${role.label}<strong>${numberLabel(role.value)}</strong></span>`).join("") : `<span><i></i>Membros<strong>${numberLabel(users)}</strong></span>`}
      </div>`;
  }

  const betaSettings = state.adminBeta?.settings || {};
  const betaCounters = state.adminBeta?.counters || {};
  const betaEnabled = betaSettings.enabled !== false;
  if (betaStatus) betaStatus.textContent = betaEnabled ? "Ativo" : "Encerrado";
  if (betaEndAt) betaEndAt.textContent = formatBadgeDate(betaSettings.endAt);
  if (betaCount) betaCount.textContent = String(betaCounters.usersWithBadge || 0);
  if (betaEnabledInput) betaEnabledInput.value = betaEnabled ? "true" : "false";
  if (betaEndDateInput) betaEndDateInput.value = formatDateTimeLocalValue(betaSettings.endAt);

  if (adsList) {
    adsList.innerHTML = (state.adminAds || []).length
      ? state.adminAds.map((ad) => {
        const statusLabel = {
          draft: "Rascunho",
          pending: "Aguardando",
          active: "Ativo",
          paused: "Pausado",
          ended: "Encerrado"
        }[ad.status] || ad.status;
        const paymentLabel = ad.paymentStatus === "paid" ? "Pix pago" : ad.paymentStatus === "refunded" ? "Reembolsado" : "Pix pendente";
        const targets = [...(ad.targetGames || []), ...(ad.targetCommunities || [])].filter(Boolean);
        return `
          <article class="admin-ad-card" data-admin-ad="${ad.id}">
            <div class="admin-ad-preview">
              ${ad.image?.url
            ? String(ad.image.mimeType || "").startsWith("video/")
              ? `<video src="${ad.image.url}" muted playsinline preload="metadata"></video>`
              : `<img src="${ad.image.url}" alt="">`
            : `<span>AD</span>`}
            </div>
            <div class="admin-ad-main">
              <div class="admin-ad-title-row">
                <strong>${ad.title || "Anuncio sem titulo"}</strong>
                <span class="admin-ad-status ${ad.status === "active" ? "active" : ""}">${statusLabel}</span>
              </div>
              <p>${ad.text || "Sem texto definido."}</p>
              <small>${ad.brandName || "Patrocinador"} - ${formatCurrency(ad.amountCents)} - ${paymentLabel}</small>
              <small>Pix: ${ad.pixKey || "-"} - Ref: ${ad.pixReference || "-"}</small>
              <small>Periodo: ${formatBadgeDate(ad.startsAt)} ate ${formatBadgeDate(ad.endsAt)}</small>
              <div class="admin-ad-tags">
                ${targets.length ? targets.map((target) => `<span>${target}</span>`).join("") : `<span>Todos os publicos</span>`}
              </div>
            </div>
            <div class="admin-ad-actions">
              <button class="secondary-button" type="button" data-admin-ad-action="paid" ${ad.paymentStatus === "paid" ? "disabled" : ""}>Marcar pago</button>
              <button class="secondary-button" type="button" data-admin-ad-action="${ad.status === "active" ? "pause" : "activate"}">
                ${ad.status === "active" ? "Pausar" : "Ativar"}
              </button>
              <button class="danger-button" type="button" data-admin-ad-action="delete">Excluir</button>
            </div>
          </article>
        `;
      }).join("")
      : `<div class="empty-state">Nenhum anuncio patrocinado cadastrado.</div>`;
  }
}

function bindReportModal() {
  byId("openBugReportBtn")?.addEventListener("click", openBugReportModal);
  byId("bugReportAttachment")?.addEventListener("change", () => {
    const file = byId("bugReportAttachment")?.files?.[0];
    const attachmentName = byId("bugReportAttachmentName");
    if (attachmentName) {
      attachmentName.textContent = file ? `${file.name} (${Math.ceil(file.size / 1024 / 1024) || 1} MB)` : "PNG, JPG, GIF, MP4 ou WebM ate 50 MB.";
    }
  });
  byId("cancelReportBtn").addEventListener("click", closeReportModal);
  byId("reportModal").addEventListener("click", (event) => {
    if (event.target.id === "reportModal") {
      closeReportModal();
    }
  });
  byId("reportForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (state.reportSubmitting) return;
    if (state.reportingMode !== "bug" && !state.reportingPostId) return;
    setReportSubmitting(true);

    try {
      if (state.reportingMode === "bug") {
        const formData = new FormData();
        formData.append("category", byId("reportReason").value);
        formData.append("priority", byId("bugReportPriority")?.value || "normal");
        formData.append("details", byId("reportDetails").value.trim());
        formData.append("page", window.location.hash || window.location.pathname || "/");
        formData.append("userAgent", navigator.userAgent || "");
        const attachment = byId("bugReportAttachment")?.files?.[0];
        if (attachment) formData.append("attachment", attachment);
        await api("/api/bug-reports", {
          method: "POST",
          body: formData
        });
        closeReportModal();
        showToast("Bug reportado. Obrigado pelo aviso.");
        return;
      }

      const reportPath = state.reportingCommentId
         ? state.reportingPostType === "community" ? `/api/communities/${state.reportingCommunityId}/posts/${state.reportingPostId}/comments/${state.reportingCommentId}/report` : `/api/posts/${state.reportingPostId}/comments/${state.reportingCommentId}/report`
        : state.reportingPostType === "community"
           ? `/api/communities/${state.reportingCommunityId}/posts/${state.reportingPostId}/report`
          : `/api/posts/${state.reportingPostId}/report`;
      await api(reportPath, {
        method: "POST",
        body: JSON.stringify({
          reason: byId("reportReason").value,
          details: byId("reportDetails").value.trim()
        })
      });
      closeReportModal();
      showToast("Publicacao reportada.");
    } catch (error) {
      setReportSubmitting(false);
      showToast(error.message);
    }
  });
}

function bindFriendDiscovery() {
  const searchForm = byId("playerSearchForm");
  const searchResults = byId("playerSearchResults");
  const requestList = byId("friendRequestsList");

  searchForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!requireLogin()) return;

    const query = byId("playerSearchInput").value.trim();
    if (query.length < 2) {
      showToast("Digite pelo menos 2 caracteres.");
      return;
    }

    try {
      const data = await api(`/api/users/search?q=${encodeURIComponent(query)}`);
      state.searchResults = data.users;
      renderFriendDiscovery();
    } catch (error) {
      showToast(error.message);
    }
  });

  searchResults.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-add-friend]");
    if (!button || button.disabled || !requireLogin()) return;

    try {
      await api("/api/friend-requests", {
        method: "POST",
        body: JSON.stringify({ toUserId: Number(button.dataset.addFriend) })
      });
      const [requests, users] = await Promise.all([
        api("/api/friend-requests"),
        api(`/api/users/search?q=${encodeURIComponent(byId("playerSearchInput").value.trim())}`)
      ]);
      state.friendRequests = requests;
      state.searchResults = users.users;
      renderFriendDiscovery();
      showToast("Solicitacao enviada.");
    } catch (error) {
      showToast(error.message);
    }
  });

  requestList.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-request-action]");
    if (!button || !requireLogin()) return;

    try {
      await api(`/api/friend-requests/${button.dataset.requestId}`, {
        method: "PATCH",
        body: JSON.stringify({ action: button.dataset.requestAction })
      });
      await loadAppData();
      showToast(button.dataset.requestAction === "accept" ? "Amizade aceita." : "Solicitacao recusada.");
    } catch (error) {
      showToast(error.message);
    }
  });
}

async function refreshFriendSuggestions() {
  const data = await api("/api/users/suggestions");
  state.friendSuggestions = data.users || [];
  renderFriendsPage();
}

async function handleFriendRequestAction(requestId, action) {
  await api(`/api/friend-requests/${requestId}`, {
    method: "PATCH",
    body: JSON.stringify({ action })
  });
  await loadAppData();
  showToast(action === "accept" ? "Amizade aceita." : "Solicitacao recusada.");
}

async function handleAddFriend(userId) {
  await api("/api/friend-requests", {
    method: "POST",
    body: JSON.stringify({ toUserId: Number(userId) })
  });
  const [requests, suggestions] = await Promise.all([
    api("/api/friend-requests"),
    api("/api/users/suggestions")
  ]);
  state.friendRequests = requests;
  state.friendSuggestions = suggestions.users || [];
  state.searchResults = state.searchResults.map((user) =>
    Number(user.id) === Number(userId) ? { ...user, status: "pending_sent" } : user
  );
  renderFriendDiscovery();
  renderFriendsPage();
  showToast("Solicitacao enviada.");
}

function openFriendMessage(friendId) {
  if (!friendId) return;
  state.conversations[friendId] ||= [];
  state.activeConversation = friendId;
  clearUnread(friendId);
  renderConversations();
  setRoute("messages");
}

function focusActivityElement(selector) {
  if (!selector) return;
  window.setTimeout(() => {
    const element = document.querySelector(selector);
    if (!element) return;
    element.scrollIntoView({ behavior: "smooth", block: "center" });
    element.classList.add("activity-target-highlight");
    window.setTimeout(() => element.classList.remove("activity-target-highlight"), 2800);
  }, 120);
}

function notificationCommunityId(notification) {
  if (notification.targetCommunityId) return notification.targetCommunityId;
  const match = String(notification.link || "").match(/^\/c\/([^/?#]+)/);
  return match ? decodeURIComponent(match[1]) : "";
}

async function openNotificationTarget(notification) {
  const route = notification.targetRoute || (notification.link?.startsWith("#") ? notification.link.slice(1) : "");

  if (route === "messages" || notification.type === "message") {
    if (String(notification.targetFriendId || "") === "lobbychat-official") {
      openFriendMessage("lobbychat-official");
      return;
    }
    const friend = (state.friends || []).find((item) =>
      String(item.id) === String(notification.targetFriendId)
      || String(item.userId) === String(notification.actorId)
    );
    if (friend) {
      openFriendMessage(friend.id);
    } else {
      setRoute("messages");
    }
    return;
  }

  if (route === "friends" || notification.type === "friend") {
    state.friendsPage.filter = state.friendsPage.filter || "all";
    state.friendsPage.tab = "requests";
    state.friendsPage.limit = 8;
    renderFriendsPage();
    setRoute("friends");
    return;
  }

  if (route === "community-profile" || String(notification.link || "").startsWith("/c/")) {
    const communityId = notificationCommunityId(notification);
    if (communityId) {
      await loadCommunityProfile(communityId);
      if (notification.targetPostId) {
        focusActivityElement(`[data-community-post="${notification.targetPostId}"]`);
      }
      return;
    }
  }

  if (String(notification.link || "").startsWith("/u/")) {
    const slug = decodeURIComponent(notification.link.replace(/^\/u\//, ""));
    await loadPublicProfile(slug);
    return;
  }

  if (route === "feed" || ["like", "comment", "mention", "repost"].includes(notification.type)) {
    const data = await api("/api/posts");
    syncFeedPostsFromResponse(data.posts || []);
    renderFeed();
    setRoute("feed");
    if (notification.targetPostId) {
      const selector = notification.targetCommunityId
         ? `[data-community-post="${notification.targetPostId}"]`
        : `[data-post="${notification.targetPostId}"]`;
      focusActivityElement(selector);
    }
    return;
  }

  if (notification.link?.startsWith("#")) {
    setRoute(notification.link.slice(1));
  } else if (notification.link) {
    window.location.href = notification.link;
  }
}

function bindFriendsPage() {
  byId("friendsPlayerSearchForm")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!requireLogin()) return;
    const input = byId("friendsPlayerSearchInput");
    const query = input?.value?.trim() || "";
    if (query.length < 2) {
      showToast("Digite pelo menos 2 caracteres.");
      return;
    }

    try {
      const data = await api(`/api/users/search?q=${encodeURIComponent(query)}`);
      state.friendsPlayerSearch = { q: query };
      state.searchResults = data.users || [];
      renderFriendsPage();
    } catch (error) {
      showToast(error.message);
    }
  });

  byId("friendsPageSearchForm")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!requireLogin()) return;
    const query = byId("friendsPageSearchInput").value.trim();
    state.friendsPage.q = query;
    state.friendsPage.limit = 6;
    if (query.length >= 2) {
      try {
        const data = await api(`/api/users/search?q=${encodeURIComponent(query)}`);
        state.searchResults = data.users || [];
        state.friendsPage.tab = "suggestions";
      } catch (error) {
        showToast(error.message);
      }
    }
    renderFriendsPage();
  });

  byId("friendsPageSearchInput")?.addEventListener("input", (event) => {
    state.friendsPage.q = event.target.value;
    if (!state.friendsPage.q.trim() && state.friendsPage.tab === "suggestions") {
      state.searchResults = [];
    }
    renderFriendsPage();
  });

  document.querySelectorAll("[data-friends-tab]").forEach((button) => {
    button.addEventListener("click", () => {
      state.friendsPage.tab = button.dataset.friendsTab || "all";
      state.friendsPage.limit = 6;
      renderFriendsPage();
    });
  });

  byId("friendsPageSortSelect")?.addEventListener("change", (event) => {
    state.friendsPage.sort = event.target.value || "name";
    renderFriendsPage();
  });

  byId("friendsPage")?.addEventListener("click", async (event) => {
    const requestButton = event.target.closest("[data-friends-request-action]");
    const addButton = event.target.closest("[data-friends-add]");
    const messageButton = event.target.closest("[data-friends-message]");
    const moreButton = event.target.closest("[data-friends-more]");
    const menuActionButton = event.target.closest("[data-friends-menu-action]");
    const loadMoreButton = event.target.closest("#friendsPageLoadMoreBtn");

    if (loadMoreButton) {
      state.friendsPage.openMenuId = null;
      state.friendsPage.limit = (state.friendsPage.limit || 6) + 6;
      renderFriendsPage();
      return;
    }

    if (messageButton) {
      state.friendsPage.openMenuId = null;
      openFriendMessage(messageButton.dataset.friendsMessage);
      return;
    }

    if (moreButton) {
      event.preventDefault();
      event.stopPropagation();
      const friendId = String(moreButton.dataset.friendsMore || "");
      state.friendsPage.openMenuId = String(state.friendsPage.openMenuId || "") === friendId ? null : friendId;
      renderFriendsPage();
      return;
    }

    if (menuActionButton && requireLogin()) {
      event.preventDefault();
      event.stopPropagation();
      const friendId = String(menuActionButton.dataset.friendId || "");
      const action = menuActionButton.dataset.friendsMenuAction;
      const friend = (state.friends || []).find((item) => String(item.id) === String(friendId));
      state.friendsPage.openMenuId = null;
      if (action === "mute") {
        showToast(`${friend?.name || "Amigo"} silenciado.`);
        renderFriendsPage();
        return;
      }
      if (action === "block") {
        try {
          await api(`/api/users/${encodeURIComponent(friendId)}/block`, { method: "POST" });
          state.blockedUsers = (await api("/api/me/blocked-users")).users || [];
          const friends = await api("/api/friends");
          state.friends = friends.friends || [];
          renderFriends();
          renderFriendsPage();
          showToast(`${friend?.name || "Usuario"} bloqueado.`);
        } catch (error) { showToast(error.message); }
        return;
      }
      if (action === "unblock") {
        try {
          await api(`/api/users/${encodeURIComponent(friendId)}/block`, { method: "DELETE" });
          state.blockedUsers = (await api("/api/me/blocked-users")).users || [];
          renderFriendsPage();
          showToast("Usuario desbloqueado.");
        } catch (error) { showToast(error.message); }
        return;
      }
      if (action === "unfriend") {
        try {
          await api(`/api/friends/${encodeURIComponent(friendId)}`, { method: "DELETE" });
          const friends = await api("/api/friends");
          state.friends = friends.friends || [];
          renderFriends();
          renderFriendsPage();
          showToast("Amizade desfeita.");
        } catch (error) {
          showToast(error.message);
        }
        return;
      }
    }

    if (!event.target.closest(".friends-more-wrap") && state.friendsPage.openMenuId) {
      state.friendsPage.openMenuId = null;
      renderFriendsPage();
      return;
    }

    if (requestButton && requireLogin()) {
      state.friendsPage.openMenuId = null;
      try {
        await handleFriendRequestAction(requestButton.dataset.requestId, requestButton.dataset.friendsRequestAction);
      } catch (error) {
        showToast(error.message);
      }
      return;
    }

    if (addButton && !addButton.disabled && requireLogin()) {
      state.friendsPage.openMenuId = null;
      try {
        addButton.disabled = true;
        addButton.textContent = "Enviando...";
        await handleAddFriend(addButton.dataset.friendsAdd);
      } catch (error) {
        addButton.disabled = false;
        addButton.textContent = "Adicionar";
        showToast(error.message);
      }
      return;
    }

    if (event.target.closest("#friendsPageRefreshSuggestionsBtn")) {
      state.friendsPage.openMenuId = null;
      try {
        await refreshFriendSuggestions();
        state.friendsPage.tab = "suggestions";
        renderFriendsPage();
      } catch (error) {
        showToast(error.message);
      }
      return;
    }

    if (event.target.closest("#friendsPageInviteBtn")) {
      state.friendsPage.openMenuId = null;
      showToast("Use a busca para encontrar e convidar novos amigos.");
    }
  });

  document.addEventListener("click", (event) => {
    if (!state.friendsPage.openMenuId) return;
    if (event.target.closest("#friendsPage")) return;
    state.friendsPage.openMenuId = null;
    renderFriendsPage();
  });
}

function bindNotifications() {
  byId("markNotificationsReadBtn").addEventListener("click", () => {
    setRoute("notifications");
  });

  byId("notificationsMarkAllBtn")?.addEventListener("click", async () => {
    if (!requireLogin()) return;
    try {
      const data = await api("/api/notifications/read", { method: "POST" });
      state.notifications = data.notifications || state.notifications.map((item) => ({ ...item, read: true }));
      renderNotifications();
      showToast("Notificacoes marcadas como lidas.");
    } catch (error) {
      showToast(error.message);
    }
  });

  document.querySelectorAll("[data-notification-filter]").forEach((button) => {
    button.addEventListener("click", () => {
      state.notificationsPage.filter = button.dataset.notificationFilter || "all";
      state.notificationsPage.limit = 8;
      renderNotificationsPage();
    });
  });

  byId("notificationsLoadMoreBtn")?.addEventListener("click", () => {
    state.notificationsPage.limit = (state.notificationsPage.limit || 8) + 8;
    renderNotificationsPage();
  });

  byId("notificationsPage")?.addEventListener("click", async (event) => {
    const deleteButton = event.target.closest("[data-notification-delete]");
    const readButton = event.target.closest("[data-notification-read]");
    const menuButton = event.target.closest("[data-notification-menu]");
    const followButton = event.target.closest("[data-notification-follow]");
    const openButton = event.target.closest("[data-notification-open]");
    const settingButton = event.target.closest("[data-notification-setting]");

    if (menuButton) {
      const targetPanel = document.querySelector(`[data-notification-menu-panel="${menuButton.dataset.notificationMenu}"]`);
      document.querySelectorAll("[data-notification-menu-panel]").forEach((panel) => {
        if (panel !== targetPanel) panel.hidden = true;
      });
      if (targetPanel) targetPanel.hidden = !targetPanel.hidden;
      return;
    }

    if (settingButton) {
      showToast("Configuracao salva para esta sessao.");
      return;
    }

    if (readButton && requireLogin()) {
      try {
        await api(`/api/notifications/${readButton.dataset.notificationRead}/read`, { method: "PATCH" });
        state.notifications = state.notifications.map((item) =>
          String(item.id) === String(readButton.dataset.notificationRead) ? { ...item, read: true } : item
        );
        renderNotifications();
        showToast("Notificacao marcada como lida.");
      } catch (error) {
        showToast(error.message);
      }
      return;
    }

    if (deleteButton && requireLogin()) {
      try {
        const data = await api(`/api/notifications/${deleteButton.dataset.notificationDelete}`, { method: "DELETE" });
        state.notifications = data.notifications || state.notifications.filter((item) => String(item.id) !== String(deleteButton.dataset.notificationDelete));
        renderNotifications();
        showToast("Notificacao removida.");
      } catch (error) {
        showToast(error.message);
      }
      return;
    }

    if (followButton && requireLogin()) {
      try {
        await api(`/api/users/${followButton.dataset.notificationFollow}/follow`, { method: "POST" });
        await api(`/api/notifications/${followButton.dataset.notificationId}/read`, { method: "PATCH" });
        state.notifications = state.notifications.map((item) =>
          String(item.id) === String(followButton.dataset.notificationId) ? { ...item, read: true } : item
        );
        renderNotifications();
        showToast("Voce seguiu o usuario de volta.");
      } catch (error) {
        showToast(error.message);
      }
      return;
    }

    if (openButton && requireLogin()) {
      const notification = state.notifications.find((item) => String(item.id) === String(openButton.dataset.notificationOpen));
      if (!notification) return;
      try {
        await api(`/api/notifications/${notification.id}/read`, { method: "PATCH" });
      } catch {}
      notification.read = true;
      renderNotifications();
      await openNotificationTarget(notification);
    }
  });

  document.addEventListener("click", (event) => {
    if (event.target.closest("[data-notification-menu], [data-notification-menu-panel]")) return;
    document.querySelectorAll("[data-notification-menu-panel]").forEach((panel) => {
      panel.hidden = true;
    });
  });
}

function bindAdmin() {
  const adminPage = byId("adminPage");
  const reportsList = byId("adminReportsList");
  const reportsFullList = byId("adminReportsFullList");
  const usersForm = byId("adminUsersSearchForm");
  const usersList = byId("adminUsersManageList");
  const bannedUsersList = byId("adminBannedUsersList");
  const bansFullList = byId("adminBansFullList");
  const globalSearch = byId("adminGlobalSearchInput");
  const adminDateRange = byId("adminDateRange");
  const adminLogDateRange = byId("adminLogDateRange");
  const menuToggle = adminPage?.querySelector(".admin-menu-toggle");
  const siteButton = adminPage?.querySelector(".admin-site-button");
  const betaSettingsForm = byId("adminBetaSettingsForm");
  const betaGrantForm = byId("adminBetaBadgeGrantForm");
  const betaRevokeBtn = byId("adminBetaRevokeBtn");
  const adForm = byId("adminAdForm");
  const adsList = byId("adminAdsList");
  if (!adminPage || !reportsList || !usersForm || !usersList) return;

  function setAdminSection(section = "dashboard") {
    const target = adminPage.querySelector(`[data-admin-section="${section}"]`) ? section : "dashboard";
    adminPage.querySelectorAll("[data-admin-section]").forEach((panel) => {
      panel.classList.toggle("active", panel.dataset.adminSection === target);
    });
    adminPage.querySelectorAll("[data-admin-section-link]").forEach((button) => {
      const shouldMarkActive = Boolean(button.closest(".admin-sidebar-panel, .admin-top-actions"));
      button.classList.toggle("active", shouldMarkActive && button.dataset.adminSectionLink === target);
    });
    adminPage.classList.remove("admin-sidebar-open");
    document.body.classList.toggle("admin-reports-section-active",target==="reports");
  }

  adminPage.addEventListener("click", (event) => {
    const reportTab = event.target.closest("[data-admin-report-tab]");
    if (reportTab) {
      event.preventDefault();
      state.adminReportsTab = reportTab.dataset.adminReportTab || "denuncias";
      renderAdmin();
      return;
    }

    const sectionLink = event.target.closest("[data-admin-section-link]");
    if (sectionLink) {
      event.preventDefault();
      setAdminSection(sectionLink.dataset.adminSectionLink);
      return;
    }

    const routeButton = event.target.closest("[data-route]");
    if (routeButton?.dataset.route) {
      setRoute(routeButton.dataset.route);
      return;
    }
  });

  menuToggle?.addEventListener("click", () => {
    adminPage.classList.toggle("admin-sidebar-open");
  });

  siteButton?.addEventListener("click", () => setRoute("feed"));

  adminDateRange?.addEventListener("change", async () => {
    if (!requireLogin()) return;
    state.adminDashboardRange = adminDateRange.value || "30d";
    try {
      state.adminDashboard = await api(`/api/admin/dashboard?range=${encodeURIComponent(state.adminDashboardRange)}`);
      renderAdmin();
    } catch (error) {
      showToast(error.message);
    }
  });

  adminLogDateRange?.addEventListener("change", () => {
    state.adminLogRange = adminLogDateRange.value || "30d";
    renderAdmin();
  });

  globalSearch?.addEventListener("keydown", async (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    const query = globalSearch.value.trim();
    if (!query || !requireLogin()) return;
    if (/report|den[uu]ncia|#\d+/i.test(query)) {
      setAdminSection("reports");
      return;
    }
    const input = byId("adminUsersSearchInput");
    if (input) input.value = query;
    setAdminSection("users");
    try {
      const data = await api(`/api/admin/users?q=${encodeURIComponent(query)}&status=all`);
      state.adminUsers = data.users || [];
      renderAdmin();
    } catch (error) {
      showToast(error.message);
    }
  });

  const bugReportsList=byId("adminBugReportsList"),reportDetailDialog=byId("adminReportDetailDialog"),reportReplyForm=byId("adminReportReplyForm");
  reportDetailDialog?.querySelectorAll("[data-report-detail-close]").forEach(button=>button.addEventListener("click",()=>reportDetailDialog.close()));
  reportDetailDialog?.addEventListener("click",event=>{if(event.target===reportDetailDialog)reportDetailDialog.close();});
  reportReplyForm?.addEventListener("submit",async event=>{
    event.preventDefault();if(!requireLogin())return;
    const textarea=byId("adminReportReplyText"),status=byId("adminReportReplyStatus"),submit=reportReplyForm.querySelector('[type="submit"]');
    const message=String(textarea?.value||"").trim();if(!message)return;
    submit.disabled=true;status.textContent="Enviando resposta…";
    try{await api("/api/admin/reports/reply",{method:"POST",body:JSON.stringify({kind:reportReplyForm.dataset.reportKind,reportId:reportReplyForm.dataset.reportId,message})});status.textContent="Resposta enviada pelo LobbyChat e adicionada às notificações do usuário.";textarea.value="";showToast("Resposta enviada ao usuário.");}
    catch(error){status.textContent=error.message;}
    finally{submit.disabled=false;}
  });
  const reportContainers=[reportsList,reportsFullList,bugReportsList].filter(Boolean);
  reportContainers.forEach(container=>{
    container.addEventListener("click",async event=>{
      const action=event.target.closest("[data-admin-report-action]"),reportCard=event.target.closest("[data-admin-report]"),bugCard=event.target.closest("[data-admin-bug-report]");
      if(action&&reportCard){if(!requireLogin())return;try{state.adminDashboard=await api(`/api/admin/reports/${encodeURIComponent(reportCard.dataset.adminReport)}`,{method:"PATCH",body:JSON.stringify({action:action.dataset.adminReportAction})});renderAdmin();showToast("Denúncia atualizada.");}catch(error){showToast(error.message);}return;}
      if(event.target.closest("a,button,input,textarea,select"))return;
      if(reportCard)openAdminReportDetails("report",reportCard.dataset.adminReport);
      else if(bugCard)openAdminReportDetails("bug",bugCard.dataset.adminBugReport);
    });
    container.addEventListener("keydown",event=>{if(event.key!=="Enter"&&event.key!==" ")return;const card=event.target.closest("[data-admin-report],[data-admin-bug-report]");if(!card||event.target!==card)return;event.preventDefault();if(card.hasAttribute("data-admin-report"))openAdminReportDetails("report",card.dataset.adminReport);else openAdminReportDetails("bug",card.dataset.adminBugReport);});
  });

  usersForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!requireLogin()) return;
    const query = byId("adminUsersSearchInput")?.value?.trim() || "";
    const status = byId("adminUsersStatusFilter")?.value || "all";
    try {
      const data = await api(`/api/admin/users?q=${encodeURIComponent(query)}&status=${encodeURIComponent(status)}`);
      state.adminUsers = data.users || [];
      renderAdmin();
    } catch (error) {
      showToast(error.message);
    }
  });

  [usersList, bannedUsersList, bansFullList].filter(Boolean).forEach((container) => {
    container.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-admin-user-action]");
    const row = event.target.closest("[data-admin-user-id]");
    if (!button || !row || button.disabled || !requireLogin()) return;

    const userId = row.dataset.adminUserId;
    const action = button.dataset.adminUserAction;

    try {
      if (action === "add-points") {
        const amountInput = row.querySelector("[data-admin-lp-amount]");
        const balanceLabel = row.querySelector(".admin-user-points span");
        const amount = Math.floor(Number(amountInput?.value || 0));
        if (!Number.isFinite(amount) || amount <= 0) {
          showToast("Informe uma quantidade valida de LobbyPoints.");
          return;
        }
        button.disabled = true;
        button.textContent = "Adicionando...";
        const data = await api(`/api/admin/users/${encodeURIComponent(userId)}/lobbypoints`, {
          method: "POST",
          body: JSON.stringify({ amount })
        });
        state.adminDashboard = data.dashboard || state.adminDashboard;
        if (data.user) {
          state.adminUsers = (state.adminUsers || []).map((user) => (
            String(user.id) === String(data.user.id) ? { ...user, ...data.user } : user
          ));
          if (balanceLabel) balanceLabel.textContent = `${lp(data.user.lobbyPoints || 0)} LP`;
        } else {
          state.adminUsers = (state.adminUsers || []).map((user) => (
            String(user.id) === String(userId)
              ? { ...user, lobbyPoints: Number(user.lobbyPoints || 0) + amount }
              : user
          ));
          if (balanceLabel) balanceLabel.textContent = `${lp(Number(balanceLabel.textContent.replace(/\D/g, "") || 0) + amount)} LP`;
        }
        if (amountInput) amountInput.value = "100";
        button.disabled = false;
        button.textContent = "Adicionar LP";
        renderAdmin();
        showToast(`Saldo atualizado: +${lp(amount)} LP.`);
        return;
      }

      const isBan = action === "ban";
      const statusAction = isBan ? "suspend" : action;
      const reason = byId("adminSuspensionReason")?.value?.trim()
        || (isBan ? "Conta banida pela administracao." : (statusAction === "suspend" ? "Acao administrativa de moderacao." : ""));
      const duration = isBan ? "permanent" : (byId("adminSuspensionDuration")?.value || "permanent");

      const data = await api(`/api/admin/users/${encodeURIComponent(userId)}/status`, {
        method: "PATCH",
        body: JSON.stringify({ action: statusAction, reason, duration })
      });
      state.adminDashboard = data.dashboard || state.adminDashboard;
      state.adminUsers = data.users || state.adminUsers;
      const reasonInput = byId("adminSuspensionReason");
      if (reasonInput) reasonInput.value = "";
      renderAdmin();
      showToast(isBan ? "Conta banida." : (statusAction === "suspend" ? "Conta suspensa." : "Conta reativada."));
    } catch (error) {
      showToast(error.message);
    }
  });
  });

  betaSettingsForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!requireLogin()) return;
    const enabled = byId("adminBetaEnabled")?.value === "true";
    const endDate = byId("adminBetaEndDate")?.value || "";
    try {
      state.adminBeta = await api("/api/admin/badges/beta", {
        method: "PATCH",
        body: JSON.stringify({
          enabled,
          endAt: endDate ? new Date(endDate).toISOString() : undefined
        })
      });
      renderAdmin();
      showToast("Configuracoes do beta atualizadas.");
    } catch (error) {
      showToast(error.message);
    }
  });

  betaGrantForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!requireLogin()) return;
    const targetInput = byId("adminBetaTargetUser");
    const userId = targetInput?.value?.trim() || "";
    if (!userId) {
      showToast("Informe ID, @slug ou email.");
      return;
    }
    try {
      const data = await api("/api/admin/badges/beta/grant", {
        method: "POST",
        body: JSON.stringify({ userId: userId.replace(/^@/, "") })
      });
      state.adminBeta = data.beta || state.adminBeta;
      state.adminUsers = data.users || state.adminUsers;
      targetInput.value = "";
      renderAdmin();
      showToast(data.message || "Badger concedido.");
    } catch (error) {
      showToast(error.message);
    }
  });

  betaRevokeBtn?.addEventListener("click", async () => {
    if (!requireLogin()) return;
    const targetInput = byId("adminBetaTargetUser");
    const userId = targetInput?.value?.trim() || "";
    if (!userId) {
      showToast("Informe ID, @slug ou email.");
      return;
    }
    try {
      const data = await api("/api/admin/badges/beta/revoke", {
        method: "POST",
        body: JSON.stringify({ userId: userId.replace(/^@/, "") })
      });
      state.adminBeta = data.beta || state.adminBeta;
      state.adminUsers = data.users || state.adminUsers;
      targetInput.value = "";
      renderAdmin();
      showToast(data.message || "Badger removido.");
    } catch (error) {
      showToast(error.message);
    }
  });

  adForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!requireLogin()) return;

    const body = new FormData();
    body.append("brandName", byId("adminAdBrand")?.value?.trim() || "");
    body.append("title", byId("adminAdTitle")?.value?.trim() || "");
    body.append("text", byId("adminAdText")?.value?.trim() || "");
    body.append("link", byId("adminAdLink")?.value?.trim() || "");
    body.append("pixKey", byId("adminAdPixKey")?.value?.trim() || "");
    body.append("pixReference", byId("adminAdPixReference")?.value?.trim() || "");
    body.append("amount", byId("adminAdAmount")?.value || "");
    body.append("startsAt", byId("adminAdStartsAt")?.value || "");
    body.append("endsAt", byId("adminAdEndsAt")?.value || "");
    body.append("targetGames", byId("adminAdTargetGames")?.value?.trim() || "");
    body.append("targetCommunities", byId("adminAdTargetCommunities")?.value?.trim() || "");
    const media = byId("adminAdMedia")?.files?.[0];
    if (media) body.append("media", media);

    try {
      const data = await api("/api/admin/ads", {
        method: "POST",
        body
      });
      state.adminAds = data.ads || [];
      adForm.reset();
      renderAdmin();
      showToast("Anuncio cadastrado. Marque o Pix como pago para ativar.");
    } catch (error) {
      showToast(error.message);
    }
  });

  adsList?.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-admin-ad-action]");
    const card = event.target.closest("[data-admin-ad]");
    if (!button || !card || button.disabled || !requireLogin()) return;

    const action = button.dataset.adminAdAction;
    try {
      let data;
      if (action === "delete") {
        data = await api(`/api/admin/ads/${encodeURIComponent(card.dataset.adminAd)}`, { method: "DELETE" });
        showToast("Anuncio excluido.");
      } else {
        const body = action === "paid"
          ? { paymentStatus: "paid" }
          : action === "pause"
            ? { status: "paused" }
            : { status: "active" };
        data = await api(`/api/admin/ads/${encodeURIComponent(card.dataset.adminAd)}`, {
          method: "PATCH",
          body: JSON.stringify(body)
        });
        showToast(action === "paid" ? "Pix marcado como pago." : "Anuncio atualizado.");
      }
      state.adminAds = data.ads || [];
      renderAdmin();
      const posts = await api("/api/posts");
      syncFeedPostsFromResponse(posts.posts || []);
      renderFeed();
    } catch (error) {
      showToast(error.message);
    }
  });

}

function bindCommunities() {
  const createForm = byId("communityCreateForm");
  const postForm = byId("communityPostForm");
  const searchForm = byId("communitySearchForm");
  const searchResults = byId("communitySearchResults");
  const suggested = byId("suggestedCommunities");
  const joined = byId("joinedCommunities");
  const feed = byId("communityFeed");
  const createPanel = byId("communityCreatePanel");
  const createToggle = byId("communityCreateToggleBtn");
  const createClose = byId("communityCreateCloseBtn");
  const categoryGrid = byId("communityCategoryGrid");
  const trending = byId("communityTrendingList");
  let communitySearchDebounce = null;
  const createWizard = {
    step: 1,
    avatar: "",
    banner: ""
  };

  function updateCommunityCreateCounters() {
    const nameInput = byId("communityNameInput");
    const descriptionInput = byId("communityDescriptionInput");
    const tagsInput = byId("communityTagsInput");
    if (byId("communityNameCounter")) {
      byId("communityNameCounter").textContent = `${nameInput?.value?.length || 0}/50`;
    }
    if (byId("communityDescriptionCounter")) {
      byId("communityDescriptionCounter").textContent = `${descriptionInput?.value?.length || 0}/300`;
    }
    if (byId("communityTagsCounter")) {
      byId("communityTagsCounter").textContent = `${tagsInput?.value?.length || 0}/20`;
    }
  }

  function closeCommunityCategoryMenu() {
    const button = byId("communityCategoryButton");
    const menu = document.querySelector("[data-community-category-select] .community-category-menu");
    if (!button || !menu) return;
    menu.hidden = true;
    button.setAttribute("aria-expanded", "false");
  }

  function setCommunityCategory(value = "") {
    const input = byId("communityCategoryInput");
    const button = byId("communityCategoryButton");
    const label = document.querySelector("[data-community-category-label]");
    const options = document.querySelectorAll("[data-community-category-option]");
    const category = String(value || "").trim();

    if (input) input.value = category;
    if (label) label.textContent = category || "Selecione uma categoria";
    button?.classList.toggle("has-value", Boolean(category));
    options.forEach((option) => {
      option.setAttribute("aria-selected", option.dataset.communityCategoryOption === category ? "true" : "false");
    });
  }

  function setCommunityCreateStep(step) {
    createWizard.step = Math.min(3, Math.max(1, Number(step) || 1));
    document.querySelectorAll("[data-community-create-step]").forEach((section) => {
      section.classList.toggle("active", Number(section.dataset.communityCreateStep) === createWizard.step);
    });
    document.querySelectorAll("[data-community-step-jump]").forEach((button) => {
      const buttonStep = Number(button.dataset.communityStepJump);
      button.classList.toggle("active", buttonStep === createWizard.step);
      button.classList.toggle("complete", buttonStep < createWizard.step);
    });
    const focusTarget = createWizard.step === 1
      ? byId("communityNameInput")
      : createWizard.step === 2
        ? byId("communityTagsInput")
        : byId("communityJoinModeInput");
    window.setTimeout(() => focusTarget?.focus(), 0);
  }

  function validateCommunityCreateStep(step = createWizard.step) {
    const name = byId("communityNameInput")?.value.trim() || "";
    const category = byId("communityCategoryInput")?.value.trim() || "";
    const description = byId("communityDescriptionInput")?.value.trim() || "";

    if (step >= 1) {
      if (!name) {
        showToast("Informe o nome da comunidade.");
        byId("communityNameInput")?.focus();
        return false;
      }
      if (!category) {
        showToast("Selecione uma categoria.");
        byId("communityCategoryButton")?.focus();
        return false;
      }
      if (!description) {
        showToast("Descreva o objetivo da comunidade.");
        byId("communityDescriptionInput")?.focus();
        return false;
      }
    }
    return true;
  }

  function resetCommunityCreateWizard() {
    createForm.reset();
    createWizard.avatar = "";
    createWizard.banner = "";
    setCommunityCategory("");
    updateCommunityUploadPreview("communityImagePreview", "");
    updateCommunityUploadPreview("communityBannerPreview", "");
    updateCommunityCreateCounters();
    setCommunityCreateStep(1);
  }

  function openCommunityCreateModal() {
    if (!createPanel || !requireLogin()) return;
    createPanel.hidden = false;
    setCommunityCreateStep(1);
    updateCommunityCreateCounters();
  }

  function closeCommunityCreateModal() {
    if (createPanel) createPanel.hidden = true;
  }

  function updateCommunityUploadPreview(previewId, src) {
    const preview = byId(previewId);
    if (!preview) return;
    if (!src) {
      preview.classList.remove("has-image");
      const isBanner = previewId === "communityBannerPreview";
      preview.innerHTML = `
        <svg viewBox="0 0 24 24"><path d="M4 5a2 2 0 0 1 2-2h9v2H6v14h12v-8h2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5Zm3 11 3.2-4 2.5 3 1.7-2.1L18 17H7v-1Zm11-13h2v3h3v2h-3v3h-2V8h-3V6h3V3Z"/></svg>
        <strong>${isBanner ? "Clique para adicionar um banner" : "Clique para adicionar uma imagem"}</strong>
        <small>${isBanner ? "Recomendado: 1920x480px (JPG ou PNG)" : "Recomendado: 800x800px (JPG ou PNG)"}</small>
      `;
      return;
    }
    preview.classList.add("has-image");
    preview.innerHTML = `<img src="${src}" alt="">`;
  }

  function imageFileToDataUrl(file, options = {}) {
    return new Promise((resolve, reject) => {
      if (!file) {
        resolve("");
        return;
      }
      if (!file.type.startsWith("image/")) {
        reject(new Error("Envie apenas imagens JPG ou PNG."));
        return;
      }
      if (file.size > 4 * 1024 * 1024) {
        reject(new Error("A imagem precisa ter no maximo 4 MB."));
        return;
      }

      const reader = new FileReader();
      reader.onerror = () => reject(new Error("Nao foi possivel carregar a imagem."));
      reader.onload = () => {
        const image = new Image();
        image.onerror = () => reject(new Error("Imagem invalida."));
        image.onload = () => {
          const maxWidth = options.maxWidth || 900;
          const maxHeight = options.maxHeight || 900;
          const scale = Math.min(1, maxWidth / image.width, maxHeight / image.height);
          const width = Math.max(1, Math.round(image.width * scale));
          const height = Math.max(1, Math.round(image.height * scale));
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const context = canvas.getContext("2d");
          context.drawImage(image, 0, 0, width, height);
          resolve(canvas.toDataURL("image/jpeg", options.quality || 0.82));
        };
        image.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  async function runCommunitySearch(query = byId("communitySearchInput").value.trim()) {
    state.communitySearch = { q: String(query || "").trim() };
    renderCommunities();
  }

  async function joinCommunity(communityId) {
    if (!requireLogin()) return;
    try {
      const data = await api(`/api/communities/${communityId}/join`, { method: "POST" });
      applyCommunityPayload(data);
      state.socket?.emit("communities:join-rooms");
      showToast(data.message || "Voce entrou na comunidade.");
    } catch (error) {
      showToast(error.message);
    }
  }

  async function leaveCommunity(communityId) {
    if (!requireLogin()) return;
    try {
      const data = await api(`/api/communities/${communityId}/leave`, { method: "POST" });
      applyCommunityPayload(data);
      state.socket?.emit("communities:join-rooms");
      showToast("Voce saiu da comunidade.");
    } catch (error) {
      showToast(error.message);
    }
  }

  createForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!requireLogin()) return;
    if (!validateCommunityCreateStep(3)) return;

    const category = byId("communityCategoryInput").value.trim();

    try {
      const data = await api("/api/communities", {
        method: "POST",
        body: JSON.stringify({
          name: byId("communityNameInput").value.trim(),
          game: category,
          category,
          joinMode: byId("communityJoinModeInput").value,
          postMode: byId("communityPostModeInput")?.value || "members",
          tags: byId("communityTagsInput").value.trim(),
          description: byId("communityDescriptionInput").value.trim(),
          rules: byId("communityRulesCreateInput").value.trim(),
          visibility: byId("communityVisibilityInput")?.value || "public",
          avatar: createWizard.avatar,
          banner: createWizard.banner
        })
      });
      resetCommunityCreateWizard();
      closeCommunityCreateModal();
      applyCommunityPayload(data);
      state.socket?.emit("communities:join-rooms");
      showToast("Comunidade criada.");
    } catch (error) {
      showToast(error.message);
    }
  });

  searchForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!requireLogin()) return;

    try {
      await runCommunitySearch();
    } catch (error) {
      showToast(error.message);
    }
  });

  byId("communitySearchInput").addEventListener("input", () => {
    if (communitySearchDebounce) clearTimeout(communitySearchDebounce);
    communitySearchDebounce = setTimeout(async () => {
      try {
        await runCommunitySearch();
      } catch (error) {
        showToast(error.message);
      }
    }, 250);
  });

  createToggle?.addEventListener("click", () => {
    openCommunityCreateModal();
  });

  createClose?.addEventListener("click", () => {
    closeCommunityCreateModal();
  });

  createForm.querySelectorAll("#communityNameInput, #communityDescriptionInput, #communityTagsInput").forEach((input) => {
    input.addEventListener("input", updateCommunityCreateCounters);
  });

  byId("communityCategoryButton")?.addEventListener("click", () => {
    const button = byId("communityCategoryButton");
    const menu = document.querySelector("[data-community-category-select] .community-category-menu");
    if (!button || !menu) return;
    const shouldOpen = menu.hidden;
    menu.hidden = !shouldOpen;
    button.setAttribute("aria-expanded", shouldOpen ? "true" : "false");
  });

  byId("communityCategoryButton")?.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    byId("communityCategoryButton")?.click();
  });

  document.querySelectorAll("[data-community-category-option]").forEach((option) => {
    const chooseCategory = () => {
      setCommunityCategory(option.dataset.communityCategoryOption);
      closeCommunityCategoryMenu();
      byId("communityCategoryButton")?.focus();
    };
    option.addEventListener("click", chooseCategory);
    option.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      chooseCategory();
    });
  });

  createForm.querySelectorAll("[data-community-next]").forEach((button) => {
    button.addEventListener("click", () => {
      if (!validateCommunityCreateStep(createWizard.step)) return;
      setCommunityCreateStep(createWizard.step + 1);
    });
  });

  createForm.querySelectorAll("[data-community-prev]").forEach((button) => {
    button.addEventListener("click", () => {
      setCommunityCreateStep(createWizard.step - 1);
    });
  });

  createForm.querySelectorAll("[data-community-step-jump]").forEach((button) => {
    button.addEventListener("click", () => {
      const nextStep = Number(button.dataset.communityStepJump);
      if (nextStep > createWizard.step && !validateCommunityCreateStep(createWizard.step)) return;
      setCommunityCreateStep(nextStep);
    });
  });

  createForm.querySelectorAll("[data-community-upload]").forEach((button) => {
    button.addEventListener("click", () => {
      byId(button.dataset.communityUpload)?.click();
    });
  });

  byId("communityImageInput")?.addEventListener("change", async (event) => {
    try {
      createWizard.avatar = await imageFileToDataUrl(event.target.files?.[0], { maxWidth: 800, maxHeight: 800 });
      updateCommunityUploadPreview("communityImagePreview", createWizard.avatar);
    } catch (error) {
      event.target.value = "";
      showToast(error.message);
    }
  });

  byId("communityBannerInput")?.addEventListener("change", async (event) => {
    try {
      createWizard.banner = await imageFileToDataUrl(event.target.files?.[0], { maxWidth: 1280, maxHeight: 360, quality: 0.78 });
      updateCommunityUploadPreview("communityBannerPreview", createWizard.banner);
    } catch (error) {
      event.target.value = "";
      showToast(error.message);
    }
  });

  createPanel?.addEventListener("click", (event) => {
    if (event.target === createPanel) {
      closeCommunityCreateModal();
    }
  });

  document.addEventListener("click", (event) => {
    if (!event.target.closest("[data-community-category-select]")) {
      closeCommunityCategoryMenu();
    }
  });

  document.querySelectorAll("[data-community-clear-search]").forEach((button) => {
    button.addEventListener("click", async () => {
      byId("communitySearchInput").value = "";
      try {
        await runCommunitySearch("");
      } catch (error) {
        showToast(error.message);
      }
    });
  });

  document.querySelectorAll("[data-community-scroll]").forEach((button) => {
    button.addEventListener("click", () => {
      const target = button.dataset.communityScroll === "mine"
        ? byId("communityMinePanel")
        : byId("communityFeaturedSection");
      target?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  });

  categoryGrid?.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-community-category]");
    if (!button) return;
    byId("communitySearchInput").value = button.dataset.communityCategory || "";
    try {
      await runCommunitySearch(button.dataset.communityCategory || "");
    } catch (error) {
      showToast(error.message);
    }
  });

  postForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!requireLogin()) return;

    const communityId = byId("communityPostSelect").value;
    const input = byId("communityPostInput");
    const text = input.value.trim();
    if (!communityId || !text) return;

    try {
      const data = await api(`/api/communities/${communityId}/posts`, {
        method: "POST",
        body: JSON.stringify({ text })
      });
      input.value = "";
      applyCommunityPayload(data);
    } catch (error) {
      showToast(error.message);
    }
  });

  [searchResults, suggested, joined, trending].filter(Boolean).forEach((container) => {
    container.addEventListener("click", (event) => {
      const button = event.target.closest("[data-join-community]");
      const leaveButton = event.target.closest("[data-leave-community]");
      if (button) {
        joinCommunity(button.dataset.joinCommunity);
      }
      if (leaveButton) {
        leaveCommunity(leaveButton.dataset.leaveCommunity);
      }
    });
  });

  feed.addEventListener("click", async (event) => {
    const likeButton = event.target.closest("[data-community-like]");
    const commentButton = event.target.closest("[data-community-focus-comment]");
    const reportButton = event.target.closest("[data-community-report]");
    const shareButton = event.target.closest("[data-community-share-post]");
    const saveButton = event.target.closest("[data-community-post-save]");

    if (saveButton) {
      if (!requireLogin()) return;
      saveButton.disabled = true;
      try {
        const data = await api(`/api/communities/${encodeURIComponent(saveButton.dataset.communityId)}/posts/${encodeURIComponent(saveButton.dataset.communityPostSave)}/save`, { method: "POST" });
        syncCommunitySavedPost(data.post);
        await loadCommunities();
        await refreshSavedPostCollections();
        const posts = await api("/api/posts");
        syncFeedPostsFromResponse(posts.posts || []);
        renderFeed();
        showToast(data.saved ? "Post adicionado aos favoritos." : "Post removido dos favoritos.");
      } catch (error) { showToast(error.message); }
      finally { saveButton.disabled = false; }
      return;
    }

    if (likeButton) {
      try {
        const data = await api(`/api/communities/${likeButton.dataset.communityId}/posts/${likeButton.dataset.communityLike}/like`, { method: "POST" });
        applyCommunityPayload(data);
      } catch (error) {
        showToast(error.message);
      }
      return;
    }

    if (reportButton) {
      openReportModal(reportButton.dataset.communityReport, "community", reportButton.dataset.communityId);
      return;
    }

    if (shareButton) {
      const url = `${window.location.origin}${communityPath(shareButton.dataset.communityId || "")}`;
      try {
        await navigator.clipboard.writeText(url);
        showToast("Link da comunidade copiado.");
      } catch {
        showToast(url);
      }
      return;
    }

    if (commentButton) {
      const postCard = document.querySelector(`[data-community-post="${commentButton.dataset.communityFocusComment}"]`);
      postCard?.querySelector(".comment-form input")?.focus();
    }
  });

  feed.addEventListener("submit", async (event) => {
    const form = event.target.closest("[data-community-comment-form]");
    if (!form) return;
    event.preventDefault();
    const input = form.querySelector("input");
    const text = input.value.trim();
    if (!text) return;

    try {
      const data = await api(`/api/communities/${form.dataset.communityId}/posts/${form.dataset.communityCommentForm}/comments`, {
        method: "POST",
        body: JSON.stringify({ text })
      });
      applyCommunityPayload(data);
    } catch (error) {
      showToast(error.message);
    }
  });
}

function bindStore() {
  const page = byId("storePage");
  if (!page) return;
  byId("closeStoreItemModalBtn")?.addEventListener("click", closeStoreItemModal);

  byId("storeSearchInput")?.addEventListener("input", (event) => {
    state.store.q = event.target.value || "";
    renderStore();
  });

  document.querySelectorAll("[data-store-category]").forEach((button) => {
    button.addEventListener("click", () => {
      state.store.category = button.dataset.storeCategory || "all";
      renderStore();
    });
  });

  page.addEventListener("click", async (event) => {
    const categoryLink = event.target.closest("[data-store-category-link]");
    if (categoryLink) {
      state.store.category = categoryLink.dataset.storeCategoryLink || "all";
      renderStore();
      byId("storeSections")?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }

    const addButton = event.target.closest("[data-store-add]");
    if (addButton) {
      const itemId = addButton.dataset.storeAdd;
      const item = state.store.items.find((entry) => entry.id === itemId);
      if (!item || item.owned) return;
      state.store.cart = state.store.cart.includes(itemId)
        ? state.store.cart.filter((id) => id !== itemId)
        : [...state.store.cart, itemId];
      renderStore();
      return;
    }

    const removeButton = event.target.closest("[data-store-remove]");
    if (removeButton) {
      state.store.cart = state.store.cart.filter((id) => id !== removeButton.dataset.storeRemove);
      renderStore();
      return;
    }

    if (event.target.closest("#storeClearCartButton")) {
      state.store.cart = [];
      renderStore();
      return;
    }

    if (event.target.closest("#storeCheckoutButton")) {
      if (!state.store.cart.length) return;
      try {
        const data = await api("/api/store/purchase", {
          method: "POST",
          body: JSON.stringify({ itemIds: state.store.cart })
        });
        state.user = data.user || state.user;
        state.store.items = data.items || state.store.items;
        state.store.popular = data.popular || state.store.popular;
        state.store.cart = [];
        renderAll();
        showToast("Compra concluída! Itens adicionados à sua conta.");
      } catch (error) {
        showToast(error.message);
      }
      return;
    }

    const previewCard = event.target.closest("[data-store-preview]");
    if (previewCard && !event.target.closest("button, a, input, select, textarea")) {
      openStoreItemModal(previewCard.dataset.storePreview || "");
      return;
    }

    if (event.target.closest("#storeHistoryButton")) {
      const total = state.user?.storePurchases?.length || 0;
      showToast(total ? `Você tem ${total} compra(s) no histórico.` : "Nenhuma compra registrada ainda.");
    }
  });
}

function bindMessages() {
  const messageInput = byId("messageInput");
  const chatImageInput = byId("chatImageInput");
  const chatAttachBtn = byId("chatAttachBtn");
  const chatEmojiButton = byId("chatEmojiButton");
  const chatEmojiMenu = byId("chatEmojiMenu");
  const chatImagePreview = byId("chatImagePreview");
  const chatImagePreviewImg = byId("chatImagePreviewImg");
  const removeChatImageBtn = byId("removeChatImageBtn");
  let chatImagePreviewUrl = null;
  let typingTimeout = null;
  let forwardSourceMessage = null;

  function setReplyTarget(friendId, message) {
    if (!message || friendId !== state.activeConversation) return;
    state.replyTargetMessage = { friendId, id: String(message.id) };
    byId("chatReplyAuthor").textContent = message.from === "me" ? "Você" : (message.from || conversationFriend(friendId)?.name || "Mensagem");
    byId("chatReplyText").textContent = message.text || (message.image?.url ? "[imagem]" : (message.emoji?.name || "[emoji]"));
    byId("chatReplyPreview").hidden = false;
    messageInput.focus();
  }
  function clearReplyTarget() {
    state.replyTargetMessage = null;
    if (byId("chatReplyPreview")) byId("chatReplyPreview").hidden = true;
  }
  async function applyMessageReaction(row, emoji) {
    const friendId = row?.dataset.friendId;
    const messageId = row?.dataset.messageId;
    const message = conversationMessages(friendId).find((item) => String(item.id) === String(messageId));
    if (!message || !emoji) return;
    try {
      const result = await api(`/api/messages/${encodeURIComponent(friendId)}/${encodeURIComponent(messageId)}/reaction`, {
        method: "POST",
        body: JSON.stringify({ emoji })
      });
      message.reactions = result.reactions || {};
      renderConversations();
    } catch (error) { showToast(error.message); }
  }

  const forwardDialog = document.createElement("dialog");
  forwardDialog.className = "message-forward-dialog";
  forwardDialog.setAttribute("aria-labelledby", "messageForwardTitle");
  forwardDialog.innerHTML = `<form id="messageForwardForm"><header><div><h2 id="messageForwardTitle">Encaminhar mensagem</h2><p>Escolha um amigo para enviar esta mensagem.</p></div><button type="button" data-forward-close aria-label="Fechar">×</button></header><label>Enviar para<select name="friendId" required></select></label><div class="message-forward-preview" id="messageForwardPreview"></div><p class="message-forward-status" role="status" aria-live="polite"></p><footer><button type="button" data-forward-close>Cancelar</button><button type="submit" class="primary-button">Encaminhar</button></footer></form>`;
  document.body.appendChild(forwardDialog);
  const forwardForm = forwardDialog.querySelector("#messageForwardForm");

  const editDialog = document.createElement("dialog");
  editDialog.className = "message-forward-dialog message-edit-dialog";
  editDialog.setAttribute("aria-labelledby", "messageEditTitle");
  editDialog.innerHTML = `<form id="messageEditForm"><header><div><h2 id="messageEditTitle">Editar mensagem</h2><p>Você pode editar esta mensagem por até cinco minutos após o envio.</p></div><button type="button" data-edit-close aria-label="Fechar">×</button></header><label for="messageEditText">Mensagem<textarea id="messageEditText" rows="4" maxlength="5000" required></textarea></label><p class="message-forward-status" id="messageEditStatus" role="status" aria-live="polite"></p><footer><button type="button" data-edit-close>Cancelar</button><button type="submit" class="primary-button">Salvar alterações</button></footer></form>`;
  document.body.appendChild(editDialog);
  const editForm = editDialog.querySelector("#messageEditForm");
  function openMessageEdit(friendId, messageId) {
    const message = conversationMessages(friendId).find((item) => String(item.id) === String(messageId));
    if (!canEditDirectMessage(message)) return showToast("O prazo para editar esta mensagem terminou.");
    editDialog.dataset.friendId = friendId;
    editDialog.dataset.messageId = messageId;
    editForm.querySelector("#messageEditText").value = message.text;
    editForm.querySelector("#messageEditStatus").textContent = "";
    editDialog.showModal();
    editForm.querySelector("#messageEditText").focus();
  }
  editDialog.querySelectorAll("[data-edit-close]").forEach((button) => button.addEventListener("click", () => editDialog.close()));
  editForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const friendId = editDialog.dataset.friendId;
    const messageId = editDialog.dataset.messageId;
    const message = conversationMessages(friendId).find((item) => String(item.id) === String(messageId));
    const text = editForm.querySelector("#messageEditText").value.trim();
    if (!text) return;
    try {
      const result = await api(`/api/messages/${encodeURIComponent(friendId)}/${encodeURIComponent(messageId)}/edit`, {
        method: "POST",
        body: JSON.stringify({ text })
      });
      if (message) { message.text = result.text; message.editedAt = result.editedAt; }
      editDialog.close();
      renderConversations();
      showToast("Mensagem editada.");
    } catch (error) {
      editForm.querySelector("#messageEditStatus").textContent = error.message;
    }
  });

  const newMessageDialog = document.createElement("dialog");
  newMessageDialog.className = "new-message-dialog";
  newMessageDialog.setAttribute("aria-labelledby", "newMessageTitle");
  newMessageDialog.innerHTML = `<form id="newMessageForm"><header><div><h2 id="newMessageTitle">Nova conversa em grupo</h2><p>Selecione pelo menos duas pessoas para criar um chat privado compartilhado.</p></div><button type="button" data-new-message-close aria-label="Fechar">×</button></header><label class="new-message-search">Para:<input id="newMessageSearch" type="search" placeholder="Pesquisar contatos..." autocomplete="off"></label><div class="new-message-contact-list" id="newMessageContactList" role="listbox" aria-label="Selecione participantes" aria-multiselectable="true"></div><label class="new-message-compose">Nome do grupo (opcional)<input id="newMessageGroupName" type="text" maxlength="60" placeholder="Ex.: Squad de sexta"></label><footer><span id="newMessageSelectedCount" role="status">Selecione pelo menos duas pessoas</span><button class="primary-button" id="newMessageSendButton" type="submit" disabled>Criar grupo</button></footer></form>`;
  document.body.appendChild(newMessageDialog);
  const newMessageForm = newMessageDialog.querySelector("#newMessageForm");
  const selectedRecipients = new Set();
  function renderNewMessageContacts() {
    const query = String(newMessageDialog.querySelector("#newMessageSearch").value || "").trim().toLowerCase();
    const contacts = (state.friends || []).filter((friend) => friend.userId && (
      !query || String(friend.name || "").toLowerCase().includes(query) || String(friend.slug || "").toLowerCase().includes(query)
    ));
    const list = newMessageDialog.querySelector("#newMessageContactList");
    list.innerHTML = contacts.length ? contacts.map((friend) => `
      <button type="button" role="option" aria-selected="${selectedRecipients.has(friend.id)}" class="new-message-contact ${selectedRecipients.has(friend.id) ? "is-selected" : ""}" data-new-message-contact="${escapeAttr(friend.id)}">
        ${avatarMarkup(friend, "new-message-avatar")}
        <span class="new-message-contact-meta"><strong>${escapeAttr(friend.name || "Contato")}</strong><small>${friend.slug ? `@${escapeAttr(friend.slug)}` : (friend.online ? "Online agora" : "Contato")}</small></span>
        <span class="new-message-check" aria-hidden="true">${selectedRecipients.has(friend.id) ? "✓" : ""}</span>
      </button>
    `).join("") : `<div class="new-message-empty">${query ? "Nenhum contato encontrado." : "Você ainda não tem contatos disponíveis para mensagem."}</div>`;
    const count = selectedRecipients.size;
    newMessageDialog.querySelector("#newMessageSelectedCount").textContent = count < 2 ? `Selecione pelo menos duas pessoas (${count}/2)` : `${count} participantes selecionados`;
    const sendButton = newMessageDialog.querySelector("#newMessageSendButton");
    sendButton.disabled = count < 2;
    sendButton.textContent = count >= 2 ? `Criar grupo (${count})` : "Criar grupo";
  }
  function openNewMessageDialog() {
    selectedRecipients.clear();
    newMessageDialog.querySelector("#newMessageSearch").value = "";
    newMessageDialog.querySelector("#newMessageGroupName").value = "";
    renderNewMessageContacts();
    newMessageDialog.showModal();
    newMessageDialog.querySelector("#newMessageSearch").focus();
  }
  byId("messagesPage")?.querySelector(".message-compose-button")?.addEventListener("click", openNewMessageDialog);
  newMessageDialog.querySelectorAll("[data-new-message-close]").forEach((button) => button.addEventListener("click", () => newMessageDialog.close()));
  newMessageDialog.querySelector("#newMessageSearch").addEventListener("input", renderNewMessageContacts);
  newMessageDialog.querySelector("#newMessageContactList").addEventListener("click", (event) => {
    const button = event.target.closest("[data-new-message-contact]");
    if (!button) return;
    const friendId = button.dataset.newMessageContact;
    if (selectedRecipients.has(friendId)) selectedRecipients.delete(friendId);
    else if (selectedRecipients.size < 50) selectedRecipients.add(friendId);
    else showToast("Você pode selecionar até 50 contatos por vez.");
    renderNewMessageContacts();
  });
  newMessageForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const friendIds = [...selectedRecipients];
    if (friendIds.length < 2) return;
    const button = newMessageDialog.querySelector("#newMessageSendButton");
    button.disabled = true;
    button.textContent = "Criando...";
    try {
      const result = await api("/api/message-groups", {
        method: "POST",
        body: JSON.stringify({ friendIds, name: newMessageDialog.querySelector("#newMessageGroupName").value.trim() })
      });
      state.privateGroups.unshift(result.group);
      state.conversations[result.conversationId] = [];
      state.activeConversation = result.conversationId;
      renderConversations();
      newMessageDialog.close();
      showToast("Conversa privada em grupo criada.");
    } catch (error) {
      showToast(error.message);
    } finally {
      renderNewMessageContacts();
      button.textContent = "Criar grupo";
    }
  });

  function openForwardDialog(friendId, messageId) {
    const message = conversationMessages(friendId).find((item) => String(item.id) === String(messageId));
    if (!message) return showToast("Mensagem não encontrada.");
    forwardSourceMessage = { friendId, messageId };
    const select = forwardForm.elements.friendId;
    select.innerHTML = (state.friends || []).map((friend) => `<option value="${escapeAttr(friend.id)}">${escapeAttr(friend.name)}</option>`).join("");
    const preview = message.text || (message.image?.url ? "Imagem" : (message.emoji?.name || "Emoji"));
    forwardDialog.querySelector("#messageForwardPreview").textContent = preview;
    forwardForm.querySelector(".message-forward-status").textContent = "";
    if (!select.options.length) return showToast("Adicione um amigo para encaminhar esta mensagem.");
    forwardDialog.showModal();
  }

  forwardDialog.querySelectorAll("[data-forward-close]").forEach((button) => button.addEventListener("click", () => forwardDialog.close()));
  forwardDialog.addEventListener("click", (event) => { if (event.target === forwardDialog) forwardDialog.close(); });
  forwardForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!forwardSourceMessage) return;
    const submit = forwardForm.querySelector('[type="submit"]');
    const status = forwardForm.querySelector(".message-forward-status");
    submit.disabled = true;
    try {
      const targetFriendId = forwardForm.elements.friendId.value;
      const result = await api(`/api/messages/${encodeURIComponent(targetFriendId)}/forward`, {
        method: "POST",
        body: JSON.stringify(forwardSourceMessage)
      });
      addRealtimeMessage(result.friendId, result.message, false);
      forwardDialog.close();
      showToast("Mensagem encaminhada.");
    } catch (error) {
      status.textContent = error.message;
    } finally { submit.disabled = false; }
  });

  function clearChatImagePreview() {
    chatImageInput.value = "";
    chatImagePreview.hidden = true;
    chatImagePreviewImg.removeAttribute("src");
    if (chatImagePreviewUrl) {
      URL.revokeObjectURL(chatImagePreviewUrl);
      chatImagePreviewUrl = null;
    }
  }

  async function markActiveConversationRead() {
    if (!state.activeConversation || !state.token) return;
    state.socket?.emit("message:read", { friendId: state.activeConversation });
    try {
      await api(`/api/messages/${state.activeConversation}/read`, { method: "POST" });
    } catch {}
  }

  byId("conversationList").addEventListener("click", (event) => {
    const button = event.target.closest("[data-conversation]");
    if (!button) return;
    if (state.activeConversation !== button.dataset.conversation) clearReplyTarget();
    state.activeConversation = button.dataset.conversation;
    clearUnread(state.activeConversation);
    renderConversations();
    markActiveConversationRead();
  });
  byId("messageSearchInput")?.addEventListener("input", renderConversations);
  byId("openChatDetailsBtn")?.addEventListener("click", () => {
    byId("chatDetailsPanel").hidden = false;
    byId("messagesPage")?.querySelector(".messages-layout")?.classList.add("details-open");
  });
  byId("closeChatDetailsBtn")?.addEventListener("click", () => {
    byId("chatDetailsPanel").hidden = true;
    byId("messagesPage")?.querySelector(".messages-layout")?.classList.remove("details-open");
  });
  byId("chatMediaGrid")?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-media-src]");
    if (!button) return;
    openMediaModal({
      src: button.dataset.mediaSrc || "",
      alt: button.dataset.mediaAlt || "Midia da conversa",
      type: button.dataset.mediaType || "image"
    });
  });
  byId("chatMessages")?.addEventListener("click", async (event) => {
    const quickReact = event.target.closest('[data-message-inline-action="react"]');
    if (quickReact) {
      const picker = quickReact.closest(".message-hover-actions")?.querySelector(".message-reaction-picker");
      const opening = picker?.hidden;
      byId("chatMessages").querySelectorAll(".message-reaction-picker").forEach((item) => { item.hidden = true; });
      byId("chatMessages").querySelectorAll('[data-message-inline-action="react"]').forEach((item) => item.setAttribute("aria-expanded", "false"));
      if (picker && opening) { picker.hidden = false; quickReact.setAttribute("aria-expanded", "true"); }
      event.stopPropagation();
      return;
    }
    const replyButton = event.target.closest('[data-message-inline-action="reply"]');
    if (replyButton) {
      const row = replyButton.closest(".chat-message-row");
      const message = conversationMessages(row?.dataset.friendId).find((item) => String(item.id) === String(row?.dataset.messageId));
      setReplyTarget(row?.dataset.friendId, message);
      return;
    }
    const moreReactions = event.target.closest("[data-reaction-more]");
    if (moreReactions) {
      const more = moreReactions.closest(".message-reaction-picker")?.querySelector(".message-reaction-more");
      if (more) more.hidden = !more.hidden;
      return;
    }
    const reactionButton = event.target.closest("[data-reaction-emoji]");
    if (reactionButton) {
      const row = reactionButton.closest(".chat-message-row");
      if (row) await applyMessageReaction(row, reactionButton.dataset.reactionEmoji);
      return;
    }
    const menuToggle = event.target.closest(".message-menu-toggle");
    if (menuToggle) {
      const menu = menuToggle.nextElementSibling;
      const opening = menu?.hidden;
      byId("chatMessages").querySelectorAll(".message-action-menu").forEach((item) => { item.hidden = true; });
      byId("chatMessages").querySelectorAll(".message-menu-toggle").forEach((item) => item.setAttribute("aria-expanded", "false"));
      if (menu && opening) {
        menu.hidden = false;
        menuToggle.setAttribute("aria-expanded", "true");
      }
      event.stopPropagation();
      return;
    }
    const actionButton = event.target.closest("[data-message-action]");
    if (actionButton) {
      const row = actionButton.closest(".chat-message-row");
      const friendId = row?.dataset.friendId;
      const messageId = row?.dataset.messageId;
      const message = conversationMessages(friendId).find((item) => String(item.id) === String(messageId));
      if (!message || actionButton.disabled) return;
      row.querySelector(".message-action-menu").hidden = true;
      row.querySelector(".message-menu-toggle").setAttribute("aria-expanded", "false");
      const action = actionButton.dataset.messageAction;
      if (action === "edit") { openMessageEdit(friendId, messageId); return; }
      if (action === "forward") { openForwardDialog(friendId, messageId); return; }
      if (action === "copy") {
        const text = message.text || message.image?.url || message.emoji?.name || "";
        try {
          await navigator.clipboard.writeText(text);
        } catch {
          const field = document.createElement("textarea");
          field.value = text;
          field.style.position = "fixed";
          field.style.opacity = "0";
          document.body.appendChild(field);
          field.select();
          document.execCommand("copy");
          field.remove();
        }
        showToast("Mensagem copiada.");
        return;
      }
      if (action === "pin") {
        try {
          const result = await api(`/api/messages/${encodeURIComponent(friendId)}/${encodeURIComponent(messageId)}/pin`, { method: "POST" });
          message.pinned = result.pinned;
          renderConversations();
          showToast(result.pinned ? "Mensagem fixada na conversa." : "Mensagem desafixada.");
        } catch (error) { showToast(error.message); }
        return;
      }
      if (action === "report") {
        const reason = window.prompt("Por que você está denunciando esta mensagem?");
        if (!reason?.trim()) return;
        try {
          const result = await api(`/api/messages/${encodeURIComponent(friendId)}/${encodeURIComponent(messageId)}/report`, {
            method: "POST",
            body: JSON.stringify({ reason })
          });
          showToast(result.duplicate ? "Esta mensagem já foi denunciada." : "Denúncia enviada para análise.");
        } catch (error) { showToast(error.message); }
        return;
      }
    }
    const button = event.target.closest("[data-media-src]");
    if (!button) return;
    openMediaModal({
      src: button.dataset.mediaSrc || "",
      alt: button.dataset.mediaAlt || "Imagem enviada no chat",
      type: button.dataset.mediaType || "image"
    });
  });
  document.addEventListener("click", (event) => {
    if (event.target.closest(".message-action-menu, .message-menu-toggle, .message-reaction-picker, [data-message-inline-action='react']")) return;
    byId("chatMessages")?.querySelectorAll(".message-action-menu").forEach((item) => { item.hidden = true; });
    byId("chatMessages")?.querySelectorAll(".message-menu-toggle").forEach((item) => item.setAttribute("aria-expanded", "false"));
    byId("chatMessages")?.querySelectorAll(".message-reaction-picker").forEach((item) => { item.hidden = true; });
    byId("chatMessages")?.querySelectorAll('[data-message-inline-action="react"]').forEach((item) => item.setAttribute("aria-expanded", "false"));
  });
  byId("closeChatMediaModalBtn")?.addEventListener("click", closeChatMediaModal);

  chatAttachBtn.addEventListener("click", () => chatImageInput.click());
  chatEmojiButton?.addEventListener("click", () => toggleChatEmojiMenu());
  chatEmojiMenu?.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-chat-emoji]");
    if (!button || !state.activeConversation || !requireLogin()) return;
    const emojiId = button.dataset.chatEmoji;
    const activeFriend = conversationFriend(state.activeConversation);
    toggleChatEmojiMenu(false);
    if (state.socket?.connected) {
      state.socket.emit("message:send", { friendId: state.activeConversation, emojiId, replyToMessageId: state.replyTargetMessage?.id }, (response) => {
        if (!response?.ok) {
          showToast(response?.message || "Nao foi possivel enviar emoji.");
        } else clearReplyTarget();
      });
      return;
    }
    try {
      const data = await api(activeFriend?.isGroup ? `/api/message-groups/${encodeURIComponent(state.activeConversation)}/messages` : `/api/messages/${state.activeConversation}/emoji`, {
        method: "POST",
        body: JSON.stringify({ emojiId, replyToMessageId: state.replyTargetMessage?.id })
      });
      addRealtimeMessage(data.friendId || state.activeConversation, data.message, false);
      clearReplyTarget();
    } catch (error) {
      showToast(error.message);
    }
  });
  document.addEventListener("click", (event) => {
    if (event.target.closest("#chatEmojiButton, #chatEmojiMenu")) return;
    toggleChatEmojiMenu(false);
  });
  chatImageInput.addEventListener("change", () => {
    const file = chatImageInput.files?.[0];
    if (!file) {
      clearChatImagePreview();
      return;
    }
    if (!file.type.startsWith("image/")) {
      showToast("Envie apenas imagens.");
      clearChatImagePreview();
      return;
    }
    if (chatImagePreviewUrl) URL.revokeObjectURL(chatImagePreviewUrl);
    chatImagePreviewUrl = URL.createObjectURL(file);
    chatImagePreviewImg.src = chatImagePreviewUrl;
    chatImagePreview.hidden = false;
  });
  removeChatImageBtn.addEventListener("click", clearChatImagePreview);
  byId("clearChatReplyBtn")?.addEventListener("click", clearReplyTarget);

  messageInput.addEventListener("input", () => {
    if (!state.socket?.connected || !state.activeConversation) return;
    state.socket.emit("message:typing", { friendId: state.activeConversation, typing: true });
    if (typingTimeout) clearTimeout(typingTimeout);
    typingTimeout = setTimeout(() => {
      state.socket?.emit("message:typing", { friendId: state.activeConversation, typing: false });
    }, 1200);
  });

  byId("messageForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!requireLogin()) return;

    const text = messageInput.value.trim();
    const image = chatImageInput.files?.[0] || null;
    const activeFriend = conversationFriend(state.activeConversation);
    if (!text && !image) return;

    state.socket?.emit("message:typing", { friendId: state.activeConversation, typing: false });
    if (state.socket?.connected && !image) {
      state.socket.emit("message:send", { friendId: state.activeConversation, text, replyToMessageId: state.replyTargetMessage?.id }, (response) => {
        if (!response?.ok) {
          showToast(response?.message || "Nao foi possivel enviar.");
        } else clearReplyTarget();
      });
      messageInput.value = "";
      return;
    }

    try {
      let data;
      if (image) {
        const body = new FormData();
        body.append("image", image);
        body.append("text", text);
        if (state.replyTargetMessage?.id) body.append("replyToMessageId", state.replyTargetMessage.id);
        const imageEndpoint = activeFriend?.isGroup ? `/api/message-groups/${encodeURIComponent(state.activeConversation)}/images` : `/api/messages/${state.activeConversation}/image`;
        const response = await fetch(`${API_URL}${imageEndpoint}`, {
          method: "POST",
          headers: { Authorization: `Bearer ${state.token}` },
          body
        });
        data = await response.json();
        if (!response.ok) throw new Error(data.message || "Nao foi possivel enviar imagem.");
      } else {
        const messageEndpoint = activeFriend?.isGroup ? `/api/message-groups/${encodeURIComponent(state.activeConversation)}/messages` : `/api/messages/${state.activeConversation}`;
        data = await api(messageEndpoint, {
          method: "POST",
          body: JSON.stringify({ text, replyToMessageId: state.replyTargetMessage?.id })
        });
      }
      addRealtimeMessage(data.friendId || state.activeConversation, data.message || { from: "me", text, sentAt: new Date().toISOString() }, false);
      messageInput.value = "";
      clearChatImagePreview();
      clearReplyTarget();
    } catch (error) {
      showToast(error.message);
    }
  });
}

function bindSteamResult() {
  byId("closeSteamResultBtn").addEventListener("click", () => {
    window.close();
    byId("steamResultText").textContent = "Se o navegador nao fechar automaticamente, pode fechar esta aba manualmente.";
  });
}

function settingsAccountField({ id, label, type = "text", value = "", autocomplete = "", hint = "" }) {
  return `
    <label class="settings-account-field">
      <span>${label}</span>
      <input id="${id}" type="${type}" value="${escapeAttr(value)}" ${autocomplete ? `autocomplete="${autocomplete}"` : ""} required>
      ${hint ? `<small>${hint}</small>` : ""}
    </label>
  `;
}

function openSettingsAccountModal(mode) {
  const modal = byId("settingsAccountModal");
  const title = byId("settingsAccountModalTitle");
  const text = byId("settingsAccountModalText");
  const fields = byId("settingsAccountModalFields");
  const submit = byId("settingsAccountModalSubmit");
  if (!modal || !title || !text || !fields || !submit) return;

  state.settingsModalMode = mode;
  if (mode === "email") {
    title.textContent = "Alterar e-mail";
    text.textContent = "Atualize o e-mail usado para entrar na sua conta.";
    submit.textContent = "Salvar e-mail";
    fields.innerHTML = [
      settingsAccountField({
        id: "settingsModalEmail",
        label: "Novo e-mail",
        type: "email",
        value: state.user?.email || "",
        autocomplete: "email"
      }),
      state.user?.hasPassword ? settingsAccountField({
        id: "settingsModalPassword",
        label: "Senha atual",
        type: "password",
        autocomplete: "current-password",
        hint: "Necessario para confirmar a alteracao."
      }) : ""
    ].join("");
  } else if (mode === "password") {
    title.textContent = state.user?.hasPassword ? "Alterar senha" : "Criar senha";
    text.textContent = "Escolha uma senha segura para proteger sua conta.";
    submit.textContent = "Salvar senha";
    fields.innerHTML = [
      state.user?.hasPassword ? settingsAccountField({
        id: "settingsModalCurrentPassword",
        label: "Senha atual",
        type: "password",
        autocomplete: "current-password"
      }) : "",
      settingsAccountField({
        id: "settingsModalNewPassword",
        label: "Nova senha",
        type: "password",
        autocomplete: "new-password",
        hint: "Use 8 a 128 caracteres, com pelo menos uma letra e um número."
      }),
      settingsAccountField({
        id: "settingsModalConfirmPassword",
        label: "Confirmar nova senha",
        type: "password",
        autocomplete: "new-password"
      })
    ].join("");
  } else if (mode === "delete") {
    title.textContent = "Excluir conta";
    text.textContent = "Esta acao e permanente. Confirme seus dados para continuar.";
    submit.textContent = "Excluir conta";
    fields.innerHTML = [
      settingsAccountField({
        id: "settingsModalDeleteEmail",
        label: "Digite seu e-mail atual",
        type: "email",
        autocomplete: "email",
        hint: "Isso confirma que voce quer excluir esta conta."
      }),
      state.user?.hasPassword ? settingsAccountField({
        id: "settingsModalDeletePassword",
        label: "Senha atual",
        type: "password",
        autocomplete: "current-password"
      }) : ""
    ].join("");
  }

  modal.hidden = false;
  window.setTimeout(() => fields.querySelector("input")?.focus(), 30);
}

function closeSettingsAccountModal() {
  const modal = byId("settingsAccountModal");
  if (modal) modal.hidden = true;
  state.settingsModalMode = null;
}

function setSettingsSection(tab='all'){
 if(!['all','account','chat'].includes(tab))tab='all';state.settingsSection=tab;
 const page=byId('settingsPage');page.querySelectorAll('[data-settings-tab]').forEach(b=>b.classList.toggle('active',b.dataset.settingsTab===tab));
 page.querySelectorAll('[data-settings-panel]').forEach(panel=>panel.hidden=tab!=='all'&&panel.dataset.settingsPanel!==tab);
 page.querySelector('.settings-danger-zone').hidden=tab==='chat';
 page.querySelector('.settings-page-heading h1').textContent=tab==='chat'?'Chat':'Conta';
 page.querySelector('.settings-page-heading p').textContent=tab==='chat'?'Gerencie suas preferências de conversas e mensagens.':'Gerencie as informações e preferências da sua conta.';
 if(tab==='chat'||tab==='all')void window.loadChatAccountSettings?.();
}

function bindSettings() {
  const page = byId("settingsPage");
  if (!page) return;

  page.querySelectorAll("[data-settings-tab]").forEach((button) => {
    button.addEventListener("click", () => {
      page.querySelectorAll("[data-settings-tab]").forEach((item) => {
        item.classList.toggle("active", item === button);
      });
      const tab = button.dataset.settingsTab;
      if(['all','account','chat'].includes(tab))setSettingsSection(tab);
      else showToast("Essa seção será implementada nas próximas etapas.");
    });
  });

  page.addEventListener("click", async (event) => {
    const actionButton = event.target.closest("[data-settings-action]");
    if (!actionButton || !requireLogin()) return;
    const action = actionButton.dataset.settingsAction;

    try {
      if (action === "change-email") {
        openSettingsAccountModal("email");
        return;
      }

      if (action === "change-password") {
        openSettingsAccountModal("password");
        return;
      }

      if (action === "logout-all") {
        if (!window.confirm("Encerrar todas as sessoes? Voce precisara entrar novamente.")) return;
        await api("/api/me/logout-all", { method: "POST" });
        setSavedAccounts([]);
        clearSession();
        renderAll();
        setRoute("home");
        showToast("Todas as sessoes foram encerradas.");
        return;
      }

      if (action === "delete-account") {
        openSettingsAccountModal("delete");
        return;
      }

      if (action === "delete-help") {
        showToast("A exclusao remove perfil, posts, amigos, mensagens locais e comunidades criadas.");
      }
    } catch (error) {
      showToast(error.message);
      renderSettings();
    }
  });

  byId("settingsAccountModalClose")?.addEventListener("click", closeSettingsAccountModal);
  byId("settingsAccountModalCancel")?.addEventListener("click", closeSettingsAccountModal);

  byId("settingsAccountModalForm")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!requireLogin()) return;
    const mode = state.settingsModalMode;
    const submit = byId("settingsAccountModalSubmit");
    if (submit) submit.disabled = true;

    try {
      if (mode === "email") {
        const email = byId("settingsModalEmail")?.value.trim() || "";
        const password = byId("settingsModalPassword")?.value || "";
        const data = await api("/api/me/email", {
          method: "PATCH",
          body: JSON.stringify({ email, password })
        });
        saveSession(data.token, data.user, false);
        closeSettingsAccountModal();
        renderAll();
        showToast("Email atualizado.");
        return;
      }

      if (mode === "password") {
        const currentPassword = byId("settingsModalCurrentPassword")?.value || "";
        const password = byId("settingsModalNewPassword")?.value || "";
        const confirmPassword = byId("settingsModalConfirmPassword")?.value || "";
        if (password !== confirmPassword) {
          showToast("As senhas nao conferem.");
          return;
        }
        const data = await api("/api/me/password", {
          method: "PATCH",
          body: JSON.stringify({ currentPassword, password })
        });
        saveSession(data.token, data.user, false);
        closeSettingsAccountModal();
        renderAll();
        showToast("Senha atualizada.");
        return;
      }

      if (mode === "delete") {
        const confirmation = byId("settingsModalDeleteEmail")?.value.trim() || "";
        const password = byId("settingsModalDeletePassword")?.value || "";
        await api("/api/me", {
          method: "DELETE",
          body: JSON.stringify({ confirmation, password })
        });
        setSavedAccounts([]);
        closeSettingsAccountModal();
        clearSession();
        renderAll();
        setRoute("home");
        showToast("Conta excluida.");
      }
    } catch (error) {
      showToast(error.message);
    } finally {
      if (submit) submit.disabled = false;
    }
  });

  page.addEventListener("change", async (event) => {
    const input = event.target.closest("[data-settings-provider]");
    if (!input || !requireLogin()) return;
    const provider = input.dataset.settingsProvider;
    const wasConnected = Boolean(state.user?.authProviders?.[provider]);

    if (input.checked && !wasConnected) {
      if (provider === "discord") {
        window.location.href = `${API_URL}/api/me/auth/discord?token=${encodeURIComponent(state.token)}`;
      } else {
        await linkGoogleToCurrentAccount(input);
      }
      return;
    }

    if (!input.checked && wasConnected) {
      if (!window.confirm(`Desconectar ${provider === "google" ? "Google" : "Discord"} desta conta?`)) {
        input.checked = true;
        return;
      }
      try {
        const data = await api("/api/me/auth-providers", {
          method: "PATCH",
          body: JSON.stringify({ provider, connected: false })
        });
        saveSession(data.token, data.user, false);
        renderAll();
        showToast("Login de terceiro desconectado.");
      } catch (error) {
        input.checked = true;
        showToast(error.message);
        renderSettings();
      }
    }
  });
}

function randomBetween(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function pickOne(items) {
  return items[Math.floor(Math.random() * items.length)];
}

function renderHeroActivityPops() {
  const templates = {
    like: () => `â™¥ +${randomBetween(3, 128)} curtidas`,
    comment: () => pickOne([
      `${randomBetween(2, 18)} comentarios novos`,
      "Nova resposta no post",
      "Call marcada nos comentarios",
      `${randomBetween(1, 9)} replies na thread`
    ]),
    follow: () => `${pickOne(["NeonRider", "KiraFPS", "ZeroPing", "PixelRush", "LunaByte"])} seguiu voce`,
    queue: () => `Fila ranked: ${randomBetween(2, 5)}/5`,
    rank: () => `+${randomBetween(12, 34)} PDL na ranked`
  };

  document.querySelectorAll("[data-random-pop]").forEach((pop) => {
    const type = pop.dataset.randomPop;
    pop.textContent = templates[type]?.() || "";
  });
}

function startHeroActivityLoop() {
  renderHeroActivityPops();
  window.setInterval(renderHeroActivityPops, 5200);
}

async function init() {
  syncAuthLayout();
  bindNavigation();
  bindSidebarMenu();
  bindAuth();
  initGoogleLogin();
  initDiscordLogin();
  bindProfile();
  bindPublicProfile();
  bindCommunityProfile();
  bindFeed();
  bindReportModal();
  bindFriendDiscovery();
  bindFriendsPage();
  bindNotifications();
  bindAdmin();
  bindCommunities();
  bindStore();
  bindMessages();
  bindSteamResult();
  bindSettings();
  startHeroActivityLoop();
  renderAll();
  if (window.location.pathname === "/steam-result") {
    renderSteamResult();
    setRoute("steam-result");
    return;
  }
  const publicMatch = window.location.pathname.match(/^\/u\/([^/]+)$/);
  if (publicMatch) {
    await loadPublicProfile(publicMatch[1]);
    return;
  }
  const communityMatch = window.location.pathname.match(/^\/c\/([^/]+)$/);
  if (communityMatch) {
    await loadAppData();
    await loadCommunityProfile(decodeURIComponent(communityMatch[1]));
    return;
  }
  await loadAppData();
  if (handlePasswordResetHash()) return;
  const requestedRoute = window.location.hash.replace("#", "") || "home";
  setRoute(state.token ? (requestedRoute === "home" ? "feed" : requestedRoute) : "home");
}

document.addEventListener("DOMContentLoaded", init);

