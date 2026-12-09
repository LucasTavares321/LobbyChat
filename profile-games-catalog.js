(function (root) {
  const games = [
    "Apex Legends",
    "Among Us",
    "Baldur's Gate 3",
    "Battlefield 6",
    "Call of Duty: Black Ops 7",
    "Counter-Strike 2",
    "Dead by Daylight",
    "Deadlock",
    "Delta Force",
    "Destiny 2",
    "Dota 2",
    "EA Sports FC 27",
    "Elden Ring",
    "Final Fantasy XIV",
    "Fortnite",
    "Genshin Impact",
    "Grand Theft Auto V",
    "Helldivers 2",
    "Honkai: Star Rail",
    "League of Legends",
    "Marvel Rivals",
    "Minecraft",
    "Monster Hunter Wilds",
    "Overwatch 2",
    "PUBG: Battlegrounds",
    "Rainbow Six Siege X",
    "Red Dead Redemption 2",
    "Roblox",
    "Rocket League",
    "Stardew Valley",
    "The Sims 4",
    "Valorant",
    "War Thunder",
    "Warframe",
    "Wuthering Waves"
  ];
  function normalizeProfileGames(input, legacyGames = []) {
    if (!Array.isArray(input)) return null;
    if (input.some((game) => typeof game !== "string")) return null;
    const selected = input.map((game) => game.trim()).filter(Boolean);
    const allowed = new Set([...games, ...(Array.isArray(legacyGames) ? legacyGames : [])]);
    if (selected.length > 5 || new Set(selected).size !== selected.length || selected.some((game) => !allowed.has(game))) return null;
    return selected;
  }
  if (typeof module !== "undefined" && module.exports) module.exports = { PROFILE_GAMES: games, normalizeProfileGames };
  if (root) root.PROFILE_GAME_CATALOG = games;
})(typeof window !== "undefined" ? window : globalThis);
