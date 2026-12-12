import "../stats-match-history.js?v=20261129-fixed-player-stats";

const { merge: mergeMatchHistory } = globalThis.TeamBingoStatsMatchHistory;

const DEFAULT_CONFIG = {
  enabled: false,
  firebase: {},
  databaseRoot: "teamBingoV1",
  roomInactiveMinutes: 10,
  seatHoldSeconds: 60,
  masterHandoverSeconds: 30,
  actionLockSeconds: 45,
  firebaseSdkVersion: "12.15.0"
};

const PHASE_LABELS = {
  setup: "準備中",
  intro: "チーム紹介",
  ready: "READY",
  playing: "試合中",
  victory: "試合終了"
};

const ROOT_KEY = "teamBingo.online.mock.v1";
const MOCK_CHANNEL = "team-bingo-online-mock-v1";
const ORPHAN_ROOM_CLEANUP_INTERVAL = 5 * 60 * 1000;
const MAX_EVENT_REPLAY = 12;
const ROOM_EVENT_HISTORY_LIMIT = 48;
const ROOM_ACTION_HISTORY_LIMIT = 120;
const START_BLACKOUT_MS = 1080;
const START_INTRO_END_MS = 4330;
const START_HATCH_END_MS = 8230;
const START_READY_END_MS = 9230;
const ADMIN_PIN = "9071";
const ADMIN_PIN_HASH = "6440e6a91202aeddb45b070a80533f65a689c37d0cf1842ab2bd962e33377880";
const REACTION_TTL_MS = 12000;
const ADMIN_COUNT_PLAYERS = Object.freeze(["おいしいとうふ", "えだ", "ジャン", "リーマ", "Kento", "Lickey"]);
const ADMIN_CHARACTER_COUNT = 87;
const FIXED_RANKING_PLAYER_KEYS = new Set(ADMIN_COUNT_PLAYERS.map((name) => playerKey(name)));
const CITY_SYSTEM = globalThis.TeamBingoCitySystem || null;
const TOWER_SYSTEM = globalThis.TeamBingoMonsterTowerSystem || null;
const LIFE_BOARD_SYSTEM = globalThis.TeamBingoLifeBoardSystem || null;

export function resetLifeBoardState(value, target = "all", now = Date.now()) {
  if (!LIFE_BOARD_SYSTEM) return null;
  if (target === "all") return LIFE_BOARD_SYSTEM.createInitialState(now);
  if (!LIFE_BOARD_SYSTEM.PLAYER_BY_ID[target]) return null;
  const next = LIFE_BOARD_SYSTEM.normalizeState(value, now);
  const initial = LIFE_BOARD_SYSTEM.createInitialState(now);
  next.players[target] = initial.players[target];
  next.processedOpens = Object.fromEntries(Object.entries(next.processedOpens || {}).filter(([, entry]) => entry?.playerId !== target));
  next.rewardQueue = Object.fromEntries(Object.entries(next.rewardQueue || {}).filter(([, reward]) => reward?.playerId !== target));
  next.globalHistory = Object.fromEntries(Object.entries(next.globalHistory || {}).filter(([, entry]) => entry?.playerId !== target));
  next.revision += 1;
  next.updatedAt = Number(now);
  return next;
}

export const ONLINE_REACTIONS = Object.freeze([
  { id: "clap", label: "拍手", mark: "👏" },
  { id: "nice", label: "ナイス", mark: "👍" },
  { id: "hype", label: "激アツ", mark: "🔥" },
  { id: "cheer", label: "うおお！", mark: "🙌" },
  { id: "bingo", label: "ビンゴ！", mark: "🎯" },
  { id: "comeback", label: "逆転！", mark: "🔄" },
  { id: "pray", label: "祈る", mark: "🙏" },
  { id: "gg", label: "GG", mark: "🤝" },
  { id: "laugh", label: "爆笑", mark: "😂" },
  { id: "wow", label: "びっくり", mark: "😲" },
  { id: "love", label: "好き", mark: "❤️" },
  { id: "star", label: "スター", mark: "⭐" },
  { id: "party", label: "祝福", mark: "🎉" },
  { id: "muscle", label: "つよい", mark: "💪" },
  { id: "crown", label: "王者", mark: "👑" },
  { id: "rocket", label: "いけー！", mark: "🚀" },
  { id: "eyes", label: "注目", mark: "👀" },
  { id: "sweat", label: "あぶない", mark: "😅" },
  { id: "cry", label: "泣いた", mark: "😭" },
  { id: "angry", label: "くやしい", mark: "😤" },
  { id: "shock", label: "衝撃", mark: "⚡" },
  { id: "sparkle", label: "キラキラ", mark: "✨" },
  { id: "bell", label: "きた！", mark: "🔔" },
  { id: "drum", label: "ドンドン", mark: "🥁" },
  { id: "tofu", label: "とうふ", mark: "◻️" },
  { id: "poop", label: "うんぴ", mark: "💩" },
  { id: "ramen", label: "ラーメン", mark: "🍜" },
  { id: "energy", label: "エナジー", mark: "🥤" },
  { id: "sword", label: "斬れ！", mark: "⚔️" },
  { id: "gun", label: "BAN！", mark: "🔫" },
  { id: "punch", label: "スマッシュ", mark: "👊" },
  { id: "question", label: "なぜ？", mark: "❓" }
]);

export function normalizeOnlineReactionType(value) {
  const type = String(value || "").trim().toLowerCase();
  return ONLINE_REACTIONS.some((reaction) => reaction.id === type) ? type : "";
}

export function buildOnlineConnectionRows(room = {}, now = Date.now()) {
  const masterUid = room?.meta?.masterUid || "";
  return Object.values(room?.participants || {})
    .filter((participant) => participant?.uid)
    .map((participant) => ({
      uid: participant.uid,
      name: participant.memberName || (participant.role === "spectator" ? "観戦" : "参加者"),
      role: participant.uid === masterUid ? "master" : (participant.role || "player"),
      team: participant.team === "blue" ? "blue" : (participant.team === "red" ? "red" : ""),
      online: participant.online === true,
      lastSeenMs: Math.max(0, Number(now) - (Number(participant.lastSeenAt) || Number(participant.joinedAt) || Number(now)))
    }))
    .sort((a, b) => Number(b.online) - Number(a.online) || Number(a.role !== "master") - Number(b.role !== "master") || a.name.localeCompare(b.name, "ja"));
}

function clone(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

function nowIso() {
  return new Date().toISOString();
}

function randomId(prefix = "id") {
  if (globalThis.crypto?.randomUUID) return `${prefix}-${crypto.randomUUID()}`;
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function normalizeName(value) {
  return String(value || "").trim().replace(/\s+/g, " ").slice(0, 32);
}

function normalizeRoomTitle(value) {
  return String(value || "").trim().replace(/\s+/g, " ").slice(0, 40);
}

function playerKey(value) {
  return normalizeName(value).toLocaleLowerCase("ja-JP").replace(/[.#$\[\]/]/g, "_");
}

export function remapOnlineRoomTeams(room = {}, game = {}) {
  const teamByPlayer = new Map();
  ["red", "blue"].forEach((team) => {
    (Array.isArray(game?.[team]?.members) ? game[team].members : []).forEach((name) => {
      teamByPlayer.set(playerKey(name), team);
    });
  });
  Object.values(room.participants || {}).forEach((participant) => {
    if (!participant || participant.role === "spectator") return;
    const team = teamByPlayer.get(playerKey(participant.memberName));
    participant.team = team || "";
  });
  Object.values(room.seats || {}).forEach((seat) => {
    if (!seat) return;
    const team = teamByPlayer.get(playerKey(seat.name));
    seat.team = team || "";
  });
  return room;
}

export function createOnlineSeatRecord({
  uid = "",
  deviceId = "",
  name = "",
  team = "",
  now = Date.now(),
  joinedAt = 0,
  reclaimToken = ""
} = {}) {
  return {
    uid,
    deviceId,
    name,
    team,
    online: true,
    joinedAt: Number(joinedAt) || Number(now),
    lastSeenAt: Number(now),
    ...(reclaimToken ? { reclaimToken } : {})
  };
}

function getAtPath(source, path) {
  const parts = String(path || "").split("/").filter(Boolean);
  let current = source;
  for (const part of parts) {
    if (!current || typeof current !== "object") return null;
    current = current[part];
  }
  return current === undefined ? null : current;
}

function setAtPath(source, path, value) {
  const parts = String(path || "").split("/").filter(Boolean);
  if (!parts.length) return value;
  let current = source;
  parts.slice(0, -1).forEach((part) => {
    if (!current[part] || typeof current[part] !== "object") current[part] = {};
    current = current[part];
  });
  const last = parts[parts.length - 1];
  if (value === null || value === undefined) delete current[last];
  else current[last] = value;
  return source;
}

export function applyMockPresenceDisconnect(root = {}, paths = [], now = Date.now()) {
  return [...new Set(paths || [])].filter((path) => {
    const record = getAtPath(root, path);
    if (!record || typeof record !== "object") return false;
    record.online = false;
    record.disconnectedAt = now;
    return true;
  });
}

function roomStatusFromGame(game) {
  if (!game?.gameStarted) return "setup";
  if (game.winner) return "victory";
  if (game.inputLocked && !game.readyShown) return "intro";
  if (game.inputLocked) return "ready";
  return "playing";
}

function trimObjectByNumericKey(source, keep = 60) {
  const entries = Object.entries(source || {})
    .sort(([a], [b]) => Number(b) - Number(a))
    .slice(0, keep);
  return Object.fromEntries(entries);
}

function mergeNumberMap(target = {}, incoming = {}) {
  const result = { ...target };
  Object.entries(incoming || {}).forEach(([key, value]) => {
    const amount = Number(value);
    if (!Number.isFinite(amount)) return;
    const next = Math.max(0, (Number(result[key]) || 0) + amount);
    if (next > 0) result[key] = next;
    else delete result[key];
  });
  return result;
}

function normalizeNumberMap(value) {
  return mergeNumberMap({}, value && typeof value === "object" ? value : {});
}

export function createFixedMemberRanking(playerStats = {}) {
  const ranking = {};
  Object.entries(playerStats?.players || {}).forEach(([key, record]) => {
    const normalizedKey = playerKey(record?.name || key);
    if (!FIXED_RANKING_PLAYER_KEYS.has(normalizedKey)) return;
    Object.entries(normalizeNumberMap(record?.openedCharacters)).forEach(([characterId, count]) => {
      const amount = Math.max(0, Number(count) || 0);
      if (amount) ranking[characterId] = (Number(ranking[characterId]) || 0) + amount;
    });
  });
  return ranking;
}

function mergePlayerRecord(target = {}, incoming = {}) {
  const result = { ...target };
  const numberFields = [
    "games", "wins", "losses", "opens", "closes", "skills", "specials", "mvps",
    "straightWins", "comebackWins", "comebackMoves", "bingoLines",
    "monsterBattles", "monsterBattleWins", "monsterBattleLosses", "monsterKos", "monsterRevives",
    "monsterSpecialMoves", "monsterLinkMoves", "monsterDamage", "territoryEquipmentDrops"
  ];
  numberFields.forEach((field) => {
    result[field] = Math.max(0, Number(target[field]) || 0) + Math.max(0, Number(incoming[field]) || 0);
  });
  ["openedCharacters", "winCharacters", "specialCharacters", "skillUsage", "monsterDex", "monsterMastery", "monsterBattleUsage", "monsterWinsByMonster", "monsterKosByMonster", "territoryEquipment", "territoryItemDex", "territoryRewardRarity", "territoryManualEquipment"].forEach((field) => {
    result[field] = mergeNumberMap(target[field], incoming[field]);
  });
  result.name = normalizeName(incoming.name || target.name);
  result.lastTeam = incoming.lastTeam || target.lastTeam || "";
  result.lastPlayedAt = [target.lastPlayedAt, incoming.lastPlayedAt].filter(Boolean).sort().pop() || "";
  return result;
}

function mergePlayerStats(target = {}, incoming = {}) {
  const result = {
    players: { ...(target.players || {}) },
    rivalries: { ...(target.rivalries || {}) },
    recentMatches: [...(target.recentMatches || [])]
  };
  Object.entries(incoming.players || {}).forEach(([key, record]) => {
    result.players[key] = mergePlayerRecord(result.players[key], record);
  });
  Object.entries(incoming.rivalries || {}).forEach(([key, record]) => {
    const current = result.rivalries[key] || {};
    result.rivalries[key] = {
      ...current,
      ...record,
      players: { ...(current.players || {}), ...(record.players || {}) },
      wins: mergeNumberMap(current.wins, record.wins),
      games: (Number(current.games) || 0) + (Number(record.games) || 0),
      lastPlayedAt: [current.lastPlayedAt, record.lastPlayedAt].filter(Boolean).sort().pop() || "",
      lastWinner: record.lastWinner || current.lastWinner || ""
    };
  });
  const matches = new Map();
  [...result.recentMatches, ...(incoming.recentMatches || [])].forEach((match) => {
    if (!match?.id) return;
    matches.set(match.id, match);
  });
  result.recentMatches = Array.from(matches.values())
    .sort((a, b) => String(b.endedAt || b.startedAt || "").localeCompare(String(a.endedAt || a.startedAt || "")))
    .slice(0, 100);
  return result;
}

function readMatchHistory(stats = {}) {
  return (Number(stats.matchHistoryResetAt) || 0) === (Number(stats.playerStatsResetAt) || 0)
    ? stats.matchHistory
    : [];
}

function copyPlayerStats(stats = {}) {
  stats ||= {};
  const result = clone(stats.playerStats || { players: {}, rivalries: {}, recentMatches: [] });
  const history = readMatchHistory(stats);
  if (history?.length) result.matchHistory = clone(history);
  return result;
}

function writeMatchHistory(stats, ...sources) {
  const history = mergeMatchHistory(...sources);
  if (history.length) {
    stats.matchHistory = history;
    stats.matchHistoryResetAt = Number(stats.playerStatsResetAt) || 0;
  } else {
    delete stats.matchHistory;
    delete stats.matchHistoryResetAt;
  }
}

export function mergeLegacyStats(globalStats = {}, legacy = {}) {
  const result = {
    ...globalStats,
    ranking: mergeNumberMap(globalStats.ranking, createFixedMemberRanking(legacy.playerStats)),
    playerStats: mergePlayerStats(globalStats.playerStats, legacy.playerStats),
    processedActions: globalStats.processedActions || {}
  };
  writeMatchHistory(result, readMatchHistory(globalStats), globalStats.playerStats?.recentMatches,
    legacy.playerStats?.matchHistory, legacy.playerStats?.recentMatches);
  return result;
}

function isPlainObject(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function assertSafeBackupKeys(value, path = "data", depth = 0) {
  if (depth > 20) throw new Error("データの階層が深すぎます");
  if (!value || typeof value !== "object") return;
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertSafeBackupKeys(item, `${path}[${index}]`, depth + 1));
    return;
  }
  Object.entries(value).forEach(([key, item]) => {
    if (/[.#$\[\]/\u0000-\u001F\u007F]/.test(key) || ["__proto__", "prototype", "constructor"].includes(key)) {
      throw new Error(`${path} に使用できないキーがあります`);
    }
    assertSafeBackupKeys(item, `${path}.${key}`, depth + 1);
  });
}

export function normalizeCountBackup(payload) {
  if (!isPlainObject(payload)) throw new Error("JSONの内容が正しくありません");
  const source = isPlainObject(payload.data)
    ? payload.data
    : (isPlainObject(payload.globalStats) ? payload.globalStats : payload);
  const rankingSource = isPlainObject(source.cellRanking) ? source.cellRanking : source.ranking;
  if (!isPlainObject(rankingSource) && !isPlainObject(source.playerStats)) {
    throw new Error("ランキングまたはプレイヤー戦績が見つかりません");
  }
  assertSafeBackupKeys(source);
  const playerStats = mergePlayerStats({}, isPlainObject(source.playerStats) ? source.playerStats : {});
  const history = mergeMatchHistory(readMatchHistory(source), source.playerStats?.matchHistory, source.playerStats?.recentMatches);
  if (history.length) playerStats.matchHistory = history;
  return {
    ranking: mergeNumberMap({}, isPlainObject(rankingSource) ? rankingSource : {}),
    playerStats
  };
}

export function selectCountExportRanking(current = {}, visible = {}, legacy = {}) {
  if (isPlainObject(current?.ranking)) return clone(current.ranking);
  if (Number(current?.rankingUpdatedAt) > 0) return {};
  if (isPlainObject(visible?.ranking)) return clone(visible.ranking);
  if (isPlainObject(legacy?.ranking)) return clone(legacy.ranking);
  return {};
}

export function createCountBackupPayload(current = {}, visible = {}, legacy = {}, exportedAt = nowIso()) {
  const data = normalizeCountBackup({
    cellRanking: selectCountExportRanking(current, visible, legacy),
    playerStats: copyPlayerStats(current)
  });
  const rankingEntries = Object.keys(data.ranking).length;
  const rankingTotal = Object.values(data.ranking).reduce((sum, value) => sum + (Number(value) || 0), 0);
  const playerCount = Object.keys(data.playerStats.players || {}).length;
  return {
    format: "team-bingo-count-data",
    version: 2,
    exportedAt,
    summary: {
      cellRankingEntries: rankingEntries,
      totalCellOpens: rankingTotal,
      players: playerCount
    },
    cellRanking: data.ranking,
    playerStats: data.playerStats
  };
}

export function selectCurrentOnlineCommentary(room = {}, now = Date.now()) {
  const events = Object.entries(room?.events || {})
    .map(([key, event]) => ({ ...event, seq: Number(key) || 0 }))
    .sort((a, b) => b.seq - a.seq);
  for (const event of events) {
    const timeline = Array.isArray(event?.presentation?.timeline) ? event.presentation.timeline : [];
    const commentary = [...timeline].reverse().find((item) => item?.kind === "commentary");
    if (!commentary) continue;
    const duration = Math.max(0, Number(commentary.duration) || 0);
    const createdAt = Number(event.createdAt) || 0;
    const remainingMs = duration > 0 ? Math.max(0, createdAt + duration - Number(now || Date.now())) : 0;
    if (duration > 0 && remainingMs <= 0) return null;
    return {
      main: String(commentary.main || ""),
      sub: String(commentary.sub || ""),
      faceIndex: Number.isFinite(Number(commentary.faceIndex)) ? Number(commentary.faceIndex) : -1,
      remainingMs
    };
  }
  return null;
}

export function selectInitialOnlineMatchPresentation(room = {}, now = Date.now()) {
  const game = room?.game || {};
  if (!game.gameStarted || game.winner || !game.inputLocked || game.readyShown) return null;
  const startEvent = Object.entries(room?.events || {})
    .map(([sequence, event]) => ({ ...event, sequence: Number(sequence) || 0 }))
    .filter((event) => event.type === "start-game" && Number(event.createdAt) > 0)
    .sort((a, b) => b.sequence - a.sequence)[0];
  if (!startEvent) return null;
  const elapsed = Math.max(0, Number(now) - Number(startEvent.createdAt));
  if (elapsed < START_BLACKOUT_MS) {
    return { kind: "blackout", remainingMs: START_BLACKOUT_MS - elapsed };
  }
  if (elapsed < START_INTRO_END_MS) {
    return { kind: "intro", remainingMs: START_INTRO_END_MS - elapsed };
  }
  if (elapsed < START_HATCH_END_MS) {
    return { kind: "hatch", remainingMs: START_HATCH_END_MS - elapsed };
  }
  if (elapsed < START_READY_END_MS) {
    return { kind: "ready", remainingMs: START_READY_END_MS - elapsed };
  }
  return null;
}

export function shouldPresentOnlineMonsterBattle(battle = null, currentPresentationSeed = 0) {
  const seed = Number(battle?.seed) || 0;
  return battle?.status === "running" && seed > 0 && seed !== (Number(currentPresentationSeed) || 0);
}

export function shouldResetOnlineMatchPresentation(snapshot = {}, currentState = {}) {
  if (!snapshot?.gameStarted) return Boolean(currentState?.gameStarted);
  const incomingMatchId = String(snapshot.matchTracker?.id || "");
  const currentMatchId = String(currentState.matchTracker?.id || "");
  const hasPriorMatchState = Boolean(currentMatchId || currentState.winner || currentState.readyShown);
  const matchChanged = Boolean(incomingMatchId && incomingMatchId !== currentMatchId && hasPriorMatchState);
  return matchChanged || Boolean(!snapshot.readyShown && (currentState.winner || currentState.readyShown));
}

export function shouldAnnounceOnlineMatchStart(snapshot = {}, currentState = {}) {
  const incomingMatchId = String(snapshot?.matchTracker?.id || "");
  const currentMatchId = String(currentState?.matchTracker?.id || "");
  if (incomingMatchId && currentMatchId && incomingMatchId !== currentMatchId) return false;
  return Boolean(
    currentState?.gameStarted &&
    currentState?.inputLocked &&
    !currentState?.readyShown &&
    snapshot?.gameStarted &&
    !snapshot?.inputLocked &&
    snapshot?.readyShown
  );
}

function diffNumberMap(before = {}, after = {}) {
  const result = {};
  new Set([...Object.keys(before || {}), ...Object.keys(after || {})]).forEach((key) => {
    const delta = (Number(after[key]) || 0) - (Number(before[key]) || 0);
    if (delta) result[key] = delta;
  });
  return result;
}

function hasStatsDelta(delta = {}) {
  return Boolean(
    Object.keys(delta.ranking || {}).length ||
    Object.keys(delta.players || {}).length ||
    Object.keys(delta.rivalries || {}).length ||
    (delta.recentMatches || []).length
  );
}

export function filterStatsDeltaAfterReset(delta = {}, stats = {}, occurredAt = 0) {
  const actionTime = Number(occurredAt) || 0;
  const rankingResetAt = Number(stats?.rankingResetAt) || 0;
  const playerStatsResetAt = Number(stats?.playerStatsResetAt) || 0;
  const keepRanking = !rankingResetAt || actionTime >= rankingResetAt;
  const keepPlayerStats = !playerStatsResetAt || actionTime >= playerStatsResetAt;
  return {
    ranking: keepRanking ? clone(delta.ranking || {}) : {},
    players: keepPlayerStats ? clone(delta.players || {}) : {},
    rivalries: keepPlayerStats ? clone(delta.rivalries || {}) : {},
    recentMatches: keepPlayerStats ? clone(delta.recentMatches || []) : []
  };
}

export function createStatsDelta(before = {}, after = {}) {
  const delta = {
    ranking: diffNumberMap(
      createFixedMemberRanking(before.playerStats),
      createFixedMemberRanking(after.playerStats)
    ),
    players: {},
    rivalries: {},
    recentMatches: []
  };
  const beforePlayers = before.playerStats?.players || {};
  const afterPlayers = after.playerStats?.players || {};
  Object.entries(afterPlayers).forEach(([key, record]) => {
    const previous = beforePlayers[key] || {};
    const numeric = {};
    [
      "games", "wins", "losses", "opens", "closes", "skills", "specials", "mvps",
      "straightWins", "comebackWins", "comebackMoves", "bingoLines",
      "monsterBattles", "monsterBattleWins", "monsterBattleLosses", "monsterKos", "monsterRevives",
      "monsterSpecialMoves", "monsterLinkMoves", "monsterDamage", "territoryEquipmentDrops"
    ].forEach((field) => {
      const amount = (Number(record[field]) || 0) - (Number(previous[field]) || 0);
      if (amount) numeric[field] = amount;
    });
    const maps = {};
    ["openedCharacters", "winCharacters", "specialCharacters", "skillUsage", "monsterDex", "monsterMastery", "monsterBattleUsage", "monsterWinsByMonster", "monsterKosByMonster", "territoryEquipment", "territoryItemDex", "territoryRewardRarity", "territoryManualEquipment"].forEach((field) => {
      const value = diffNumberMap(previous[field], record[field]);
      if (Object.keys(value).length) maps[field] = value;
    });
    if (Object.keys(numeric).length || Object.keys(maps).length) {
      delta.players[key] = {
        name: record.name || previous.name || key,
        lastTeam: record.lastTeam || previous.lastTeam || "",
        lastPlayedAt: record.lastPlayedAt || previous.lastPlayedAt || "",
        numeric,
        maps
      };
    }
  });
  const beforeRivalries = before.playerStats?.rivalries || {};
  const afterRivalries = after.playerStats?.rivalries || {};
  Object.entries(afterRivalries).forEach(([key, record]) => {
    const previous = beforeRivalries[key] || {};
    const games = (Number(record.games) || 0) - (Number(previous.games) || 0);
    const wins = diffNumberMap(previous.wins, record.wins);
    if (games || Object.keys(wins).length) {
      delta.rivalries[key] = {
        games,
        wins,
        players: record.players || previous.players || {},
        lastWinner: record.lastWinner || previous.lastWinner || "",
        lastPlayedAt: record.lastPlayedAt || previous.lastPlayedAt || ""
      };
    }
  });
  const beforeMatchIds = new Set((before.playerStats?.recentMatches || []).map((match) => match?.id).filter(Boolean));
  delta.recentMatches = (after.playerStats?.recentMatches || []).filter((match) => match?.id && !beforeMatchIds.has(match.id));
  return delta;
}

export function applyStatsDelta(globalStats = {}, delta = {}) {
  const result = {
    ...globalStats,
    ranking: mergeNumberMap(globalStats.ranking, delta.ranking),
    playerStats: mergePlayerStats(globalStats.playerStats, {}),
    processedActions: { ...(globalStats.processedActions || {}) }
  };
  Object.entries(delta.players || {}).forEach(([key, change]) => {
    const current = clone(result.playerStats.players[key] || { name: change.name });
    Object.entries(change.numeric || {}).forEach(([field, amount]) => {
      current[field] = Math.max(0, (Number(current[field]) || 0) + (Number(amount) || 0));
    });
    Object.entries(change.maps || {}).forEach(([field, values]) => {
      current[field] = mergeNumberMap(current[field], values);
    });
    current.name = change.name || current.name || key;
    current.lastTeam = change.lastTeam || current.lastTeam || "";
    current.lastPlayedAt = change.lastPlayedAt || current.lastPlayedAt || "";
    result.playerStats.players[key] = current;
  });
  Object.entries(delta.rivalries || {}).forEach(([key, change]) => {
    const current = result.playerStats.rivalries[key] || {};
    result.playerStats.rivalries[key] = {
      ...current,
      players: { ...(current.players || {}), ...(change.players || {}) },
      games: Math.max(0, (Number(current.games) || 0) + (Number(change.games) || 0)),
      wins: mergeNumberMap(current.wins, change.wins),
      lastWinner: change.lastWinner || current.lastWinner || "",
      lastPlayedAt: change.lastPlayedAt || current.lastPlayedAt || ""
    };
  });
  result.playerStats = mergePlayerStats(result.playerStats, { recentMatches: delta.recentMatches || [] });
  const history = readMatchHistory(globalStats);
  const knownMatches = new Set(history?.map((match) => match.id));
  const recentMatches = globalStats.playerStats?.recentMatches || [];
  if (delta.recentMatches?.length || recentMatches.some((match) => !knownMatches.has(match?.id))) {
    writeMatchHistory(result, history, recentMatches, delta.recentMatches);
  }
  return result;
}

export class MockBackend {
  constructor(config) {
    this.config = config;
    const requestedUid = new URLSearchParams(location.search).get("onlineMockUser");
    this.uid = requestedUid ? `mock-user-${requestedUid.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40)}` : (sessionStorage.getItem("teamBingo.mockUid") || randomId("mock-user"));
    sessionStorage.setItem("teamBingo.mockUid", this.uid);
    this.channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(MOCK_CHANNEL) : null;
    this.listeners = new Set();
    this.presenceDisconnectPaths = new Set();
    this.handleMockDisconnect = () => this.applyPresenceDisconnect();
    this.channel?.addEventListener("message", (event) => this.notify(event.data?.paths || [""]));
    window.addEventListener("storage", (event) => {
      // Some embedded browser contexts expose BroadcastChannel but do not
      // deliver its cross-tab messages. Storage remains a reliable fallback.
      if (event.key === ROOT_KEY) this.notify([""]);
    });
    window.addEventListener("pagehide", this.handleMockDisconnect);
  }

  async init() { return this; }
  serverNow() { return Date.now(); }

  readRoot() {
    try { return JSON.parse(localStorage.getItem(ROOT_KEY) || "{}"); }
    catch { return {}; }
  }

  writeRoot(value, paths = [""]) {
    localStorage.setItem(ROOT_KEY, JSON.stringify(value || {}));
    this.channel?.postMessage({ type: "change", at: Date.now(), paths });
    this.notify(paths);
  }

  notify(paths = [""]) {
    const changedPaths = Array.isArray(paths) && paths.length ? paths : [""];
    this.listeners.forEach((listener) => {
      const relevant = changedPaths.some((path) => {
        const changed = String(path || "").replace(/^\/+|\/+$/g, "");
        const subscribed = String(listener.path || "").replace(/^\/+|\/+$/g, "");
        return !changed || !subscribed || changed === subscribed || changed.startsWith(`${subscribed}/`) || subscribed.startsWith(`${changed}/`);
      });
      if (relevant) listener.callback();
    });
  }

  async locked(callback) {
    if (navigator.locks?.request) {
      return navigator.locks.request("team-bingo-mock-database", () => callback());
    }
    return callback();
  }

  async get(path) { return clone(getAtPath(this.readRoot(), path)); }

  subscribe(path, callback) {
    const listener = { path, callback: () => callback(clone(getAtPath(this.readRoot(), path))) };
    this.listeners.add(listener);
    listener.callback();
    return () => this.listeners.delete(listener);
  }

  async set(path, value) {
    return this.locked(() => {
      const root = this.readRoot();
      this.writeRoot(setAtPath(root, path, clone(value)), [path]);
      return true;
    });
  }

  async update(updates) {
    return this.locked(() => {
      let root = this.readRoot();
      Object.entries(updates || {}).forEach(([path, value]) => { root = setAtPath(root, path, clone(value)); });
      this.writeRoot(root, Object.keys(updates || {}));
      return true;
    });
  }

  async transaction(path, updater) {
    return this.locked(() => {
      const root = this.readRoot();
      const current = clone(getAtPath(root, path));
      const next = updater(current);
      if (next === undefined) return { committed: false, value: current };
      this.writeRoot(setAtPath(root, path, clone(next)), [path]);
      return { committed: true, value: clone(next) };
    });
  }

  async setPresenceDisconnect(participantPath, seatPath = "") {
    if (participantPath) this.presenceDisconnectPaths.add(participantPath);
    if (seatPath) this.presenceDisconnectPaths.add(seatPath);
  }

  applyPresenceDisconnect() {
    const paths = [...this.presenceDisconnectPaths];
    if (!paths.length) return;
    const root = this.readRoot();
    const changed = applyMockPresenceDisconnect(root, paths, this.serverNow());
    if (changed.length) this.writeRoot(root, changed);
  }

  async clearPresenceDisconnect() {
    this.presenceDisconnectPaths.clear();
    return true;
  }
  subscribeConnection(callback) {
    callback(true);
    return () => {};
  }
}

export class FirebaseBackend {
  constructor(config) {
    this.config = config;
    this.uid = "";
    this.offset = 0;
    this.api = null;
    this.db = null;
    this.disconnectOperations = new Map();
  }

  async init() {
    const version = this.config.firebaseSdkVersion || "12.15.0";
    const [appApi, authApi, dbApi] = await Promise.all([
      import(`https://www.gstatic.com/firebasejs/${version}/firebase-app.js`),
      import(`https://www.gstatic.com/firebasejs/${version}/firebase-auth.js`),
      import(`https://www.gstatic.com/firebasejs/${version}/firebase-database.js`)
    ]);
    const app = appApi.initializeApp(this.config.firebase);
    const auth = authApi.getAuth(app);
    this.db = dbApi.getDatabase(app);
    this.api = dbApi;
    if (this.config.useEmulator) {
      dbApi.connectDatabaseEmulator(this.db, this.config.emulatorHost || "127.0.0.1", Number(this.config.emulatorPort) || 9000);
      authApi.connectAuthEmulator(auth, `http://${this.config.emulatorHost || "127.0.0.1"}:${Number(this.config.authEmulatorPort) || 9099}`, { disableWarnings: true });
    }
    await authApi.setPersistence(auth, authApi.browserSessionPersistence);
    if (!auth.currentUser) await authApi.signInAnonymously(auth);
    this.uid = auth.currentUser.uid;
    dbApi.onValue(dbApi.ref(this.db, ".info/serverTimeOffset"), (snapshot) => {
      this.offset = Number(snapshot.val()) || 0;
    });
    return this;
  }

  serverNow() { return Date.now() + this.offset; }
  makeRef(path) { return this.api.ref(this.db, path); }

  async get(path) {
    const snapshot = await this.api.get(this.makeRef(path));
    return snapshot.exists() ? snapshot.val() : null;
  }

  subscribe(path, callback) {
    return this.api.onValue(this.makeRef(path), (snapshot) => callback(snapshot.exists() ? snapshot.val() : null));
  }

  subscribeConnection(callback) {
    return this.api.onValue(this.makeRef(".info/connected"), (snapshot) => callback(snapshot.val() === true));
  }

  async set(path, value) { await this.api.set(this.makeRef(path), value); return true; }

  async update(updates) {
    await this.api.update(this.api.ref(this.db), updates);
    return true;
  }

  async transaction(path, updater) {
    const reference = this.makeRef(path);
    const initialSnapshot = await this.api.get(reference);
    const initialValue = initialSnapshot.exists() ? initialSnapshot.val() : null;
    let initialAvailable = initialValue !== null;
    const result = await this.api.runTransaction(reference, (current) => {
      const source = initialAvailable && (current === null || current === undefined) ? initialValue : current;
      initialAvailable = false;
      const next = updater(clone(source));
      return next === undefined ? undefined : clone(next);
    }, { applyLocally: false });
    return { committed: result.committed, value: result.snapshot.exists() ? result.snapshot.val() : null };
  }

  async setPresenceDisconnect(roomPath, seatPath = "") {
    const now = this.api.serverTimestamp();
    const participantDisconnect = this.api.onDisconnect(this.makeRef(roomPath));
    await participantDisconnect.update({ online: false, disconnectedAt: now });
    this.disconnectOperations.set(roomPath, participantDisconnect);
    if (seatPath) {
      const seatDisconnect = this.api.onDisconnect(this.makeRef(seatPath));
      await seatDisconnect.update({ online: false, disconnectedAt: now });
      this.disconnectOperations.set(seatPath, seatDisconnect);
    }
  }

  async clearPresenceDisconnect() {
    const entries = [...this.disconnectOperations.entries()];
    const results = await Promise.allSettled(entries.map(([, operation]) => operation.cancel()));
    results.forEach((result, index) => {
      if (result.status === "fulfilled") {
        const [path, operation] = entries[index];
        if (this.disconnectOperations.get(path) === operation) this.disconnectOperations.delete(path);
      }
    });
    return results.every((result) => result.status === "fulfilled");
  }
}

export class OnlineCoordinator {
  constructor(bridge, config) {
    this.bridge = bridge;
    this.config = { ...DEFAULT_CONFIG, ...(config || {}), firebase: { ...(config?.firebase || {}) } };
    this.root = this.config.databaseRoot || DEFAULT_CONFIG.databaseRoot;
    this.mock = new URLSearchParams(location.search).get("onlineMock") === "1";
    this.enabled = Boolean(this.mock || this.config.enabled);
    this.backend = null;
    this.rooms = {};
    this.roomId = "";
    this.room = null;
    this.role = "";
    this.team = "";
    this.memberName = "";
    this.seatKey = "";
    this.roomUnsubscribe = null;
    this.lobbyUnsubscribe = null;
    this.statsUnsubscribe = null;
    this.territoryUnsubscribe = null;
    this.territoryArchiveUnsubscribe = null;
    this.cityUnsubscribe = null;
    this.towerUnsubscribe = null;
    this.lifeBoardUnsubscribe = null;
    this.reactionUnsubscribe = null;
    this.seenReactionIds = new Set();
    this.lastReactionSentAt = 0;
    this.localActionIds = new Set();
    this.lastEventSeq = 0;
    this.busy = false;
    this.pendingCellActions = new Map();
    this.applyingRemote = false;
    this.pendingRoom = null;
    this.lastAppliedSetupSignature = "";
    this.lastAppliedGameSignature = "";
    this.globalStatsSnapshot = null;
    this.territoryState = null;
    this.previousTerritoryState = null;
    this.territoryArchive = {};
    this.cityState = null;
    this.cityInitPromise = null;
    this.cityAutoDevelopmentPromise = null;
    this.towerState = null;
    this.towerInitPromise = null;
    this.towerSettlePromise = null;
    this.lifeBoardState = null;
    this.lifeBoardInitPromise = null;
    this.globalProcessedActions = new Set();
    this.lastMasterLobbySyncKey = "";
    this.masterHandoverTimer = 0;
    this.heartbeatTimer = 0;
    this.connectionUnsubscribe = null;
    this.presenceRefreshPromise = null;
    this.statsFlushPromise = null;
    this.statsFlushTimer = 0;
    this.statsRecoveryPromise = null;
    this.standaloneStatsSyncPromise = null;
    this.membershipLossTimer = 0;
    this.leavingRoom = false;
    this.localMode = false;
    this.roomDraft = false;
    this.pendingDraftRoom = null;
    this.adminMode = false;
    this.adminExpiresAt = 0;
    this.adminExpiryTimer = 0;
    this.adminCountDraft = new Map();
    this.assetManifest = null;
    this.assetAudio = null;
    this.assetVerification = new Map();
    this.cleanupInFlight = false;
    this.ghostCleanupTimer = 0;
    this.nextOrphanRoomCleanupAt = 0;
    this.legacyStats = clone(bridge.getLegacyStats?.() || {});
    this.standaloneStatsBaseline = clone(this.legacyStats);
    const requestedMockDevice = this.mock
      ? new URLSearchParams(location.search).get("onlineMockDevice")?.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40)
      : "";
    this.deviceId = requestedMockDevice
      ? `mock-device-${requestedMockDevice}`
      : (sessionStorage.getItem("teamBingo.onlineDeviceId") || randomId("device"));
    if (!requestedMockDevice) sessionStorage.setItem("teamBingo.onlineDeviceId", this.deviceId);
    this.createUi();
  }

  path(part = "") { return [this.root, part].filter(Boolean).join("/"); }
  roomPath(roomId = this.roomId, part = "") { return this.path(["rooms", roomId, part].filter(Boolean).join("/")); }
  lobbyPath(roomId = this.roomId) { return this.path(["lobby", roomId].filter(Boolean).join("/")); }
  reactionPath(roomId = this.roomId, part = "") { return this.path(["reactions", roomId, part].filter(Boolean).join("/")); }
  worldTournamentPath(roomId = "") {
    return this.path(["worldTournaments", "rooms", roomId].filter(Boolean).join("/"));
  }

  seatReclaimStorageKey(roomId, seatKey) {
    return `teamBingo.seatReclaim.v1.${encodeURIComponent(roomId)}.${encodeURIComponent(seatKey)}`;
  }

  readSeatReclaimToken(roomId, seatKey) {
    if (!roomId || !seatKey) return "";
    try { return localStorage.getItem(this.seatReclaimStorageKey(roomId, seatKey)) || ""; }
    catch { return ""; }
  }

  storeSeatReclaimToken(roomId, seatKey, token) {
    if (!roomId || !seatKey || !token) return;
    try { localStorage.setItem(this.seatReclaimStorageKey(roomId, seatKey), token); }
    catch {}
  }

  clearSeatReclaimToken(roomId, seatKey) {
    if (!roomId || !seatKey) return;
    try { localStorage.removeItem(this.seatReclaimStorageKey(roomId, seatKey)); }
    catch {}
  }

  pendingStatsStorageKey(uid = this.backend?.uid) {
    return `teamBingo.pendingStats.v1.${encodeURIComponent(uid || this.deviceId || "anonymous")}`;
  }

  readPendingStats() {
    try {
      const value = JSON.parse(localStorage.getItem(this.pendingStatsStorageKey()) || "[]");
      if (!Array.isArray(value)) return [];
      return value.filter((item) => item?.actionId && item?.roomId && hasStatsDelta(item.delta));
    } catch {
      return [];
    }
  }

  writePendingStats(items) {
    try {
      const bounded = (Array.isArray(items) ? items : [])
        .sort((a, b) => (Number(a.queuedAt) || 0) - (Number(b.queuedAt) || 0))
        .slice(-100);
      if (bounded.length) localStorage.setItem(this.pendingStatsStorageKey(), JSON.stringify(bounded));
      else localStorage.removeItem(this.pendingStatsStorageKey());
      return true;
    } catch {
      return false;
    }
  }

  queueStatsDelta(actionId, roomId, delta, occurredAt = this.backend?.serverNow?.() || Date.now()) {
    if (!actionId || !roomId || !hasStatsDelta(delta)) return false;
    const queued = this.readPendingStats();
    const existing = queued.find((item) => item.actionId === actionId);
    if (existing) {
      existing.roomId = roomId;
      existing.delta = clone(delta);
      existing.occurredAt ||= Number(occurredAt) || Date.now();
    } else {
      queued.push({
        actionId,
        roomId,
        delta: clone(delta),
        occurredAt: Number(occurredAt) || Date.now(),
        queuedAt: Date.now(),
        attempts: 0
      });
    }
    const saved = this.writePendingStats(queued);
    if (saved) this.scheduleStatsFlush();
    return saved;
  }

  removePendingStats(actionId) {
    if (!actionId) return;
    const remaining = this.readPendingStats().filter((item) => item.actionId !== actionId);
    this.writePendingStats(remaining);
    if (!remaining.length && this.statsFlushTimer) {
      window.clearTimeout(this.statsFlushTimer);
      this.statsFlushTimer = 0;
    }
  }

  scheduleStatsFlush(delay = 2000) {
    if (this.statsFlushTimer || !this.readPendingStats().length) return;
    this.statsFlushTimer = window.setTimeout(() => {
      this.statsFlushTimer = 0;
      this.flushPendingStats().catch((error) => console.warn("Pending stats flush failed", error));
    }, Math.max(0, Number(delay) || 0));
  }

  async commitOrQueueStatsDelta(actionId, delta, roomId = this.roomId, occurredAt = this.backend?.serverNow?.() || Date.now()) {
    if (!hasStatsDelta(delta)) return null;
    let committedStats = null;
    try {
      committedStats = await this.commitStatsDelta(actionId, delta, occurredAt, roomId);
    } catch (error) {
      console.warn("Stats sync delayed", error);
    }
    if (committedStats) {
      this.removePendingStats(actionId);
      this.globalStatsSnapshot = committedStats;
      this.bridge.applyOnlineStatsSnapshot?.(committedStats);
      return committedStats;
    }
    this.queueStatsDelta(actionId, roomId, delta, occurredAt);
    return null;
  }

  async flushPendingStats(options = {}) {
    if (this.statsFlushPromise) return this.statsFlushPromise;
    const roomId = options.roomId || this.roomId || "__standalone__";
    if (!roomId || !this.backend?.uid) return false;
    this.statsFlushPromise = (async () => {
      const pending = this.readPendingStats().filter((item) => item.roomId === roomId);
      let allCommitted = true;
      for (const item of pending) {
        if (roomId !== "__standalone__" && this.roomId !== roomId) return false;
        let committedStats = null;
        try {
          committedStats = await this.commitStatsDelta(item.actionId, item.delta, item.occurredAt || item.queuedAt, roomId);
        } catch (error) {
          console.warn("Pending stats retry failed", error);
        }
        if (committedStats) {
          this.removePendingStats(item.actionId);
          this.globalStatsSnapshot = committedStats;
          this.bridge.applyOnlineStatsSnapshot?.(committedStats);
          continue;
        }
        allCommitted = false;
        const current = this.readPendingStats();
        const queued = current.find((entry) => entry.actionId === item.actionId);
        if (queued) {
          queued.attempts = (Number(queued.attempts) || 0) + 1;
          queued.lastAttemptAt = Date.now();
          this.writePendingStats(current);
        }
      }
      if (!allCommitted && options.scheduleRetry !== false) {
        const attempts = Math.max(1, ...this.readPendingStats().map((item) => Number(item.attempts) || 0));
        this.scheduleStatsFlush(Math.min(30000, 2000 * (2 ** Math.min(attempts - 1, 4))));
      }
      return allCommitted;
    })();
    try {
      return await this.statsFlushPromise;
    } finally {
      this.statsFlushPromise = null;
    }
  }

  hasAuthoritativeMembership(room, seatKey = this.seatKey) {
    const uid = this.backend?.uid;
    if (!uid || !room?.participants?.[uid]) return false;
    if (seatKey && room.seats?.[seatKey]?.uid !== uid) return false;
    return true;
  }

  canPerformAuthoritativeAction(room, action = {}) {
    if (!this.hasAuthoritativeMembership(room)) return false;
    const uid = this.backend.uid;
    const participant = room.participants[uid];
    const isMaster = room.meta?.masterUid === uid;
    if (!isMaster && participant.role === "spectator") return false;
    if (action.masterOnly && !isMaster) return false;
    const team = action?.payload?.team || "";
    if (team && !isMaster && (participant.role !== "player" || participant.team !== team)) return false;
    if (
      !isMaster &&
      (action.type === "toggle-cell" || action.type === "toggle-cell-player") &&
      action.payload?.openerName &&
      playerKey(action.payload.openerName) !== playerKey(participant.memberName || participant.name)
    ) return false;
    const pending = room.game?.pendingSkill;
    if (action.type === "activate-skill") {
      const game = room.game;
      if (!game?.gameStarted || game.inputLocked || game.winner || pending || game.nextOpenSkill ||
        game.usedSkillIds?.includes(action.payload?.skillId)) return false;
    }
    if (pending && (action.type === "toggle-cell" || action.type === "toggle-cell-player")) return false;
    if (action.type === "apply-skill-target") {
      const { index, skillId } = action.payload || {};
      if (!pending?.member || pending.team !== team || pending.skillId !== skillId ||
        !room.game.gameStarted || room.game.winner || room.game.inputLocked) return false;
      if ((!isMaster || skillId === "jan") && (participant.team !== team ||
        playerKey(pending.member) !== playerKey(participant.memberName || participant.name))) return false;
      const side = room.game[team];
      const cell = side?.card?.[index];
      if (!Number.isInteger(index) || !cell || cell.free || side.marked?.[index] || side.specialCells?.[index]) return false;
    }
    return true;
  }

  scheduleMembershipLossCheck(roomId = this.roomId) {
    if (!roomId || this.membershipLossTimer || this.leavingRoom) return;
    this.membershipLossTimer = window.setTimeout(async () => {
      this.membershipLossTimer = 0;
      if (this.roomId !== roomId) return;
      const current = await this.backend.get(this.roomPath(roomId)).catch(() => null);
      if (!current || this.hasAuthoritativeMembership(current)) return;
      this.bridge.showOnlineMessage?.("SESSION MOVED", "この参加枠は別のタブへ引き継がれました。");
      const kicked = Boolean(current.kickedUids?.[this.backend?.uid]);
      if (kicked) this.bridge.showOnlineMessage?.("REMOVED FROM ROOM", "部屋主によってこの部屋から追放されました。");
      await this.leaveRoom({ remoteClosed: true, preserveReclaimToken: !kicked });
    }, 0);
  }

  async init() {
    if (!this.enabled) {
      this.setStatus("local", "LOCAL MODE");
      this.bridge.onOnlineReady?.(this);
      return this;
    }
    this.setStatus("connecting", this.mock ? "MOCK CONNECT" : "CONNECTING");
    try {
      this.backend = this.mock ? new MockBackend(this.config) : new FirebaseBackend(this.config);
      await this.backend.init();
      this.setStatus("online", this.mock ? "MOCK ONLINE" : "ONLINE");
      this.subscribeLobby();
      this.subscribeGlobalStats();
      this.subscribeTerritory();
      this.subscribeTerritoryArchive();
      this.subscribeCity();
      this.subscribeTower();
      this.subscribeLifeBoard();
      this.startGhostCleanupTimer();
      const restored = await this.restoreSession();
      if (!restored) this.showLobby();
      this.bridge.onOnlineReady?.(this);
    } catch (error) {
      console.error("Online initialization failed", error);
      this.enabled = false;
      this.setStatus("error", "ONLINE ERROR");
      this.bridge.onOnlineError?.(error);
      this.bridge.onOnlineReady?.(this);
    } finally {
      document.documentElement.classList.remove("online-booting");
    }
    return this;
  }

  createUi() {
    document.body.insertAdjacentHTML("beforeend", `
      <div class="online-lobby" id="onlineLobby" aria-hidden="true">
        <section class="online-lobby-shell" aria-label="開催中の部屋">
          <header class="online-lobby-head">
            <div>
              <div class="online-lobby-title">ONLINE ROOMS</div>
              <div class="online-lobby-sub">開催中の部屋を選んで参加</div>
            </div>
            <div class="online-lobby-head-actions">
              <span class="online-mode-badge connecting" id="onlineLobbyStatus">CONNECTING</span>
              <button type="button" class="online-simple-button" id="onlineAdminMode">ADMIN</button>
            </div>
          </header>
          <div class="online-lobby-toolbar">
            <div class="online-lobby-mode-actions">
              <button type="button" class="online-simple-button primary" id="onlineCreateRoom">部屋を作る</button>
              <button type="button" class="online-simple-button" id="onlineLocalMode">LOCAL MODE</button>
              <button type="button" class="online-simple-button" id="onlineTerritoryMode">六王領土戦</button>
              <button type="button" class="online-simple-button" id="onlineCityMode">BINGO CITY</button>
              <button type="button" class="online-simple-button" id="onlineTowerMode">MONSTER TOWER</button>
              <button type="button" class="online-simple-button" id="onlineLifeMode">六王人生すごろく</button>
              <button type="button" class="online-simple-button" id="onlineWorldTournament">世界大会</button>
            </div>
            <div class="online-lobby-audio">
              <button type="button" class="online-simple-button" id="onlineLobbySound">SOUND ON</button>
              <label class="online-lobby-volume">
                <span>VOL</span>
                <input id="onlineLobbyVolume" type="range" min="0" max="100" value="70" aria-label="オンラインルーム音量" />
                <output id="onlineLobbyVolumeValue">70</output>
              </label>
            </div>
          </div>
          <div class="online-error-banner" id="onlineErrorBanner" role="alert" hidden></div>
          <div class="online-lobby-body">
            <div class="online-room-list" id="onlineRoomList"></div>
          </div>
        </section>
      </div>
      <div class="online-admin-page" id="onlineAdminPage" aria-hidden="true">
        <section class="online-admin-shell" aria-label="管理ページ">
          <header class="online-lobby-head">
            <div>
              <div class="online-lobby-title">ADMIN CONTROL</div>
              <div class="online-lobby-sub">共通データの管理</div>
            </div>
            <div class="online-lobby-actions">
              <span class="online-mode-badge online">ADMIN ON</span>
              <button type="button" class="online-simple-button" id="onlineAdminBack">ROOMS</button>
            </div>
          </header>
          <div class="online-admin-page-body">
            <div class="online-admin-operation">
              <div>
                <strong>OPEN RANKING</strong>
                <span>全ルーム共通のマス開封ランキングを削除します。</span>
              </div>
              <button type="button" class="online-simple-button danger" id="onlineAdminResetRanking">RANK RESET</button>
            </div>
            <div class="online-admin-operation">
              <div>
                <strong>PLAYER STATS</strong>
                <span>プレイ回数、勝敗、MVP、スキルなどの共通戦績を削除します。</span>
              </div>
              <button type="button" class="online-simple-button danger" id="onlineAdminResetStats">STATS RESET</button>
            </div>
            <div class="online-admin-operation">
              <div>
                <strong>COUNT DATA</strong>
                <span>ランキングとプレイヤー戦績をJSONで保存・上書き復元します。</span>
              </div>
              <div class="online-admin-operation-actions">
                <button type="button" class="online-simple-button" id="onlineAdminExportCounts">EXPORT</button>
                <button type="button" class="online-simple-button primary" id="onlineAdminImportCounts">IMPORT</button>
                <input id="onlineAdminImportFile" type="file" accept="application/json,.json" hidden aria-label="カウントデータJSON" />
              </div>
            </div>
            <div class="online-admin-operation online-admin-count-operation">
              <div>
                <strong>PLAYER OPEN COUNTS</strong>
                <span>画像と現在回数を確認して、プレイヤーごとの開封記録を補正します。</span>
              </div>
              <div class="online-admin-count-editor">
                <label>
                  <span>PLAYER</span>
                  <select id="onlineAdminCountPlayer" aria-label="補正するプレイヤー">
                    ${ADMIN_COUNT_PLAYERS.map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join("")}
                  </select>
                </label>
                <input id="onlineAdminCountCharacter" type="hidden" value="1" />
                <output id="onlineAdminCountValue">SELECT CELL</output>
                <div class="online-admin-count-actions">
                  <button type="button" class="online-simple-button danger" id="onlineAdminCountMinus" aria-label="選択中の画像の開封数を1減らす">-1</button>
                  <button type="button" class="online-simple-button primary" id="onlineAdminCountPlus" aria-label="選択中の画像の開封数を1増やす">+1</button>
                </div>
                <div class="online-admin-character-grid" id="onlineAdminCountCharacterGrid" aria-label="開封数を補正する画像"></div>
                <div class="online-admin-count-commit">
                  <span id="onlineAdminCountPending">NO PENDING CHANGES</span>
                  <button type="button" class="online-simple-button" id="onlineAdminCountCancel" disabled>CANCEL</button>
                  <button type="button" class="online-simple-button primary" id="onlineAdminCountConfirm" disabled>CONFIRM</button>
                </div>
              </div>
            </div>
            <div class="online-admin-operation">
              <div>
                <strong>GHOST ROOMS</strong>
                <span id="onlineAdminGhostSummary">削除対象を確認しています。</span>
              </div>
              <button type="button" class="online-simple-button danger" id="onlineAdminDeleteGhosts">GHOST CLEANUP</button>
            </div>
            <div class="online-admin-operation">
              <div>
                <strong>ASSET MANAGER</strong>
                <span>画像・音声素材の一覧、試聴、欠損検査を行います。</span>
              </div>
              <button type="button" class="online-simple-button" id="onlineAdminAssets">OPEN</button>
            </div>
            <div class="online-admin-operation">
              <div>
                <strong>FULL MONSTER DEX</strong>
                <span>未獲得を含む全モンスターを開放状態で確認します。</span>
              </div>
              <button type="button" class="online-simple-button" id="onlineAdminMonsterDex">OPEN</button>
            </div>
            <div class="online-admin-operation">
              <div>
                <strong>MONSTER BATTLE LAB</strong>
                <span>好きなモンスターを赤2体・青2体選んで対戦します。</span>
              </div>
              <button type="button" class="online-simple-button primary" id="onlineAdminMonsterBattle">SELECT</button>
            </div>
            <div class="online-admin-operation">
              <div>
                <strong>六王領土戦</strong>
                <span>現在の領土戦を確認、または今シーズンを初期状態へ戻します。</span>
              </div>
              <div class="online-admin-operation-actions">
                <button type="button" class="online-simple-button" id="onlineAdminTerritoryOpen">OPEN</button>
                <button type="button" class="online-simple-button danger" id="onlineAdminTerritoryReset">RESET</button>
              </div>
            </div>
            <div class="online-admin-operation">
              <div>
                <strong>AUTO BACKUP</strong>
                <span id="onlineAdminBackupSummary">バックアップ状態を確認しています。</span>
              </div>
              <div class="online-admin-operation-actions">
                <select class="online-admin-backup-select" id="onlineAdminBackupGeneration" aria-label="復元するバックアップ世代"></select>
                <button type="button" class="online-simple-button" id="onlineAdminBackupNow">BACKUP</button>
                <button type="button" class="online-simple-button" id="onlineAdminBackupExport">EXPORT</button>
                <button type="button" class="online-simple-button primary" id="onlineAdminBackupPlayerRestore">PLAYER RESTORE</button>
                <button type="button" class="online-simple-button primary" id="onlineAdminBackupRestore">RESTORE</button>
              </div>
            </div>
            <div class="online-admin-result" id="onlineAdminResult" role="status">管理操作を選択してください。</div>
          </div>
        </section>
      </div>
      <dialog class="online-seat-dialog online-asset-dialog" id="onlineAssetDialog">
        <header class="online-seat-head">
          <div>
            <div class="online-seat-title">ASSET MANAGER</div>
            <div class="online-asset-summary" id="onlineAssetSummary">素材台帳を読み込んでいます。</div>
          </div>
          <button type="button" class="online-simple-button" id="onlineAssetClose">CLOSE</button>
        </header>
        <div class="online-asset-toolbar">
          <input id="onlineAssetSearch" type="search" placeholder="素材名・フォルダを検索" autocomplete="off" />
          <select id="onlineAssetType" aria-label="素材タイプ">
            <option value="all">ALL</option>
            <option value="image">IMAGES</option>
            <option value="audio">AUDIO</option>
          </select>
          <button type="button" class="online-simple-button primary" id="onlineAssetVerify">VERIFY</button>
        </div>
        <div class="online-asset-list" id="onlineAssetList"></div>
      </dialog>
      <dialog class="online-seat-dialog online-admin-dialog" id="onlineAdminDialog">
        <header class="online-seat-head">
          <div>
            <div class="online-seat-title">ADMIN MODE</div>
          </div>
          <button type="button" class="online-simple-button" id="onlineAdminClose">CLOSE</button>
        </header>
        <form class="online-admin-form" id="onlineAdminForm">
          <label class="online-field"><span>PASSWORD</span><input id="onlineAdminPassword" type="password" inputmode="numeric" maxlength="12" autocomplete="off"></label>
          <span class="online-form-error" id="onlineAdminError" role="alert"></span>
          <button type="submit" class="online-simple-button primary">管理者として入る</button>
        </form>
      </dialog>
      <dialog class="online-seat-dialog" id="onlineSeatDialog">
        <header class="online-seat-head">
          <div>
            <div class="online-seat-title" id="onlineSeatTitle">メンバーを選択</div>
            <div class="online-lobby-sub">自分の名前を押して入室</div>
          </div>
          <button type="button" class="online-simple-button" id="onlineSeatClose">CLOSE</button>
        </header>
        <div class="online-dialog-error" id="onlineSeatError" role="alert" hidden></div>
        <div class="online-seat-list" id="onlineSeatList"></div>
      </dialog>
      <dialog class="online-seat-dialog" id="onlineMasterDialog">
        <header class="online-seat-head">
          <div>
            <div class="online-seat-title">部屋主のプレイヤーを選択</div>
            <div class="online-lobby-sub">あなたが操作する名前を選んで部屋を作成</div>
          </div>
          <button type="button" class="online-simple-button" id="onlineMasterClose">CLOSE</button>
        </header>
        <div class="online-seat-list" id="onlineMasterList"></div>
      </dialog>
      <dialog class="online-seat-dialog online-status-dialog" id="onlineStatusDialog">
        <header class="online-seat-head">
          <div>
            <div class="online-seat-title">CONNECTION</div>
            <div class="online-lobby-sub">参加者の接続状況</div>
          </div>
          <button type="button" class="online-simple-button" id="onlineStatusClose">CLOSE</button>
        </header>
        <div class="online-connection-summary" id="onlineConnectionSummary"></div>
        <div class="online-connection-list" id="onlineConnectionList"></div>
      </dialog>
      <dialog class="online-seat-dialog online-control-dialog" id="onlineControlDialog">
        <header class="online-seat-head">
          <div>
            <div class="online-seat-title">EMERGENCY CONTROL</div>
            <div class="online-lobby-sub">全端末へ同期するマスター操作</div>
          </div>
          <button type="button" class="online-simple-button" id="onlineControlClose">CLOSE</button>
        </header>
        <div class="online-control-grid">
          <button type="button" class="online-control-action pause" id="onlineEmergencyPause"><b>PAUSE</b><span>試合操作を一時停止</span></button>
          <button type="button" class="online-control-action" id="onlineEmergencySkip"><b>SKIP FX</b><span>現在の演出を終了</span></button>
          <button type="button" class="online-control-action sync" id="onlineEmergencySync"><b>FORCE SYNC</b><span>現在状態を全端末へ再送</span></button>
        </div>
        <div class="online-control-result" id="onlineControlResult">操作を選択してください。</div>
      </dialog>
      <div class="online-reaction-layer" id="onlineReactionLayer" aria-live="polite"></div>
      <div class="online-session-bar" id="onlineSessionBar">
        <span class="online-mode-badge online" id="onlineSessionStatus">ONLINE</span>
        <span class="online-session-name" id="onlineSessionName"></span>
        <span class="online-session-role" id="onlineSessionRole"></span>
        <span class="online-session-presence" id="onlineSessionPresence"></span>
        <button type="button" class="online-menu-toggle" id="onlineMenuToggle" aria-expanded="false" aria-label="オンラインメニューを開く">☰</button>
        <div class="online-session-menu" id="onlineSessionMenu" hidden>
          <button type="button" class="online-simple-button" id="onlineOpenStatus">STATUS</button>
          <button type="button" class="online-simple-button" id="onlineOpenControl" hidden>CONTROL</button>
          <button type="button" class="online-simple-button" id="onlineOpenLobby">ROOMS</button>
          <button type="button" class="online-simple-button" id="onlineOpenTerritory">六王領土戦</button>
          <button type="button" class="online-simple-button" id="onlineOpenTower">MONSTER TOWER</button>
          <button type="button" class="online-simple-button danger" id="onlineCloseRoom" hidden>ROOM CLOSE</button>
          <button type="button" class="online-simple-button danger" id="onlineLeaveRoom">LEAVE</button>
        </div>
      </div>
      <div class="online-reaction-dock" id="onlineReactionDock" hidden>
        <button type="button" class="online-reaction-toggle" id="onlineOpenReactions" aria-expanded="false"><span>😀</span><b>REACT</b></button>
        <div class="online-reaction-menu" id="onlineReactionMenu" hidden>
          ${ONLINE_REACTIONS.map((reaction) => `<button type="button" data-online-reaction="${reaction.id}" title="${reaction.label}" aria-label="${reaction.label}"><b>${reaction.mark}</b><span>${reaction.label}</span></button>`).join("")}
        </div>
      </div>
    `);
    this.ui = {
      lobby: document.getElementById("onlineLobby"),
      lobbyStatus: document.getElementById("onlineLobbyStatus"),
      lobbyVolume: document.getElementById("onlineLobbyVolume"),
      lobbyVolumeValue: document.getElementById("onlineLobbyVolumeValue"),
      lobbySound: document.getElementById("onlineLobbySound"),
      roomList: document.getElementById("onlineRoomList"),
      createRoom: document.getElementById("onlineCreateRoom"),
      localMode: document.getElementById("onlineLocalMode"),
      territoryMode: document.getElementById("onlineTerritoryMode"),
      cityMode: document.getElementById("onlineCityMode"),
      towerMode: document.getElementById("onlineTowerMode"),
      lifeMode: document.getElementById("onlineLifeMode"),
      worldTournament: document.getElementById("onlineWorldTournament"),
      adminMode: document.getElementById("onlineAdminMode"),
      errorBanner: document.getElementById("onlineErrorBanner"),
      adminPage: document.getElementById("onlineAdminPage"),
      adminBack: document.getElementById("onlineAdminBack"),
      adminResetRanking: document.getElementById("onlineAdminResetRanking"),
      adminResetStats: document.getElementById("onlineAdminResetStats"),
      adminExportCounts: document.getElementById("onlineAdminExportCounts"),
      adminImportCounts: document.getElementById("onlineAdminImportCounts"),
      adminImportFile: document.getElementById("onlineAdminImportFile"),
      adminCountPlayer: document.getElementById("onlineAdminCountPlayer"),
      adminCountCharacter: document.getElementById("onlineAdminCountCharacter"),
      adminCountCharacterGrid: document.getElementById("onlineAdminCountCharacterGrid"),
      adminCountValue: document.getElementById("onlineAdminCountValue"),
      adminCountMinus: document.getElementById("onlineAdminCountMinus"),
      adminCountPlus: document.getElementById("onlineAdminCountPlus"),
      adminCountPending: document.getElementById("onlineAdminCountPending"),
      adminCountCancel: document.getElementById("onlineAdminCountCancel"),
      adminCountConfirm: document.getElementById("onlineAdminCountConfirm"),
      adminDeleteGhosts: document.getElementById("onlineAdminDeleteGhosts"),
      adminGhostSummary: document.getElementById("onlineAdminGhostSummary"),
      adminAssets: document.getElementById("onlineAdminAssets"),
      adminMonsterDex: document.getElementById("onlineAdminMonsterDex"),
      adminMonsterBattle: document.getElementById("onlineAdminMonsterBattle"),
      adminTerritoryOpen: document.getElementById("onlineAdminTerritoryOpen"),
      adminTerritoryReset: document.getElementById("onlineAdminTerritoryReset"),
      adminBackupSummary: document.getElementById("onlineAdminBackupSummary"),
      adminBackupGeneration: document.getElementById("onlineAdminBackupGeneration"),
      adminBackupNow: document.getElementById("onlineAdminBackupNow"),
      adminBackupExport: document.getElementById("onlineAdminBackupExport"),
      adminBackupPlayerRestore: document.getElementById("onlineAdminBackupPlayerRestore"),
      adminBackupRestore: document.getElementById("onlineAdminBackupRestore"),
      adminResult: document.getElementById("onlineAdminResult"),
      assetDialog: document.getElementById("onlineAssetDialog"),
      assetClose: document.getElementById("onlineAssetClose"),
      assetSummary: document.getElementById("onlineAssetSummary"),
      assetSearch: document.getElementById("onlineAssetSearch"),
      assetType: document.getElementById("onlineAssetType"),
      assetVerify: document.getElementById("onlineAssetVerify"),
      assetList: document.getElementById("onlineAssetList"),
      adminDialog: document.getElementById("onlineAdminDialog"),
      adminForm: document.getElementById("onlineAdminForm"),
      adminClose: document.getElementById("onlineAdminClose"),
      adminPassword: document.getElementById("onlineAdminPassword"),
      adminError: document.getElementById("onlineAdminError"),
      seatDialog: document.getElementById("onlineSeatDialog"),
      seatTitle: document.getElementById("onlineSeatTitle"),
      seatError: document.getElementById("onlineSeatError"),
      seatList: document.getElementById("onlineSeatList"),
      seatClose: document.getElementById("onlineSeatClose"),
      masterDialog: document.getElementById("onlineMasterDialog"),
      masterList: document.getElementById("onlineMasterList"),
      masterClose: document.getElementById("onlineMasterClose"),
      statusDialog: document.getElementById("onlineStatusDialog"),
      statusClose: document.getElementById("onlineStatusClose"),
      connectionSummary: document.getElementById("onlineConnectionSummary"),
      connectionList: document.getElementById("onlineConnectionList"),
      controlDialog: document.getElementById("onlineControlDialog"),
      controlClose: document.getElementById("onlineControlClose"),
      controlResult: document.getElementById("onlineControlResult"),
      emergencyPause: document.getElementById("onlineEmergencyPause"),
      emergencySkip: document.getElementById("onlineEmergencySkip"),
      emergencySync: document.getElementById("onlineEmergencySync"),
      reactionLayer: document.getElementById("onlineReactionLayer"),
      sessionBar: document.getElementById("onlineSessionBar"),
      menuToggle: document.getElementById("onlineMenuToggle"),
      sessionMenu: document.getElementById("onlineSessionMenu"),
      sessionStatus: document.getElementById("onlineSessionStatus"),
      sessionName: document.getElementById("onlineSessionName"),
      sessionRole: document.getElementById("onlineSessionRole"),
      sessionPresence: document.getElementById("onlineSessionPresence"),
      openStatus: document.getElementById("onlineOpenStatus"),
      openReactions: document.getElementById("onlineOpenReactions"),
      reactionDock: document.getElementById("onlineReactionDock"),
      reactionMenu: document.getElementById("onlineReactionMenu"),
      openControl: document.getElementById("onlineOpenControl"),
      openLobby: document.getElementById("onlineOpenLobby"),
      openTerritory: document.getElementById("onlineOpenTerritory"),
      openTower: document.getElementById("onlineOpenTower"),
      closeRoom: document.getElementById("onlineCloseRoom"),
      leaveRoom: document.getElementById("onlineLeaveRoom")
    };
    this.ui.createRoom.addEventListener("click", () => this.beginRoomDraft());
    this.ui.lobbyVolume.addEventListener("input", (event) => {
      this.bridge.unlockAudio?.();
      this.bridge.setOnlineVolume?.(event.target.value);
      this.syncLobbyVolume();
    });
    this.ui.lobbySound.addEventListener("click", () => {
      this.bridge.unlockAudio?.();
      this.bridge.toggleOnlineSound?.();
      this.syncLobbyVolume();
    });
    this.ui.localMode.addEventListener("click", () => this.enterLocalMode());
    this.ui.territoryMode.addEventListener("click", () => this.openTerritoryWindow());
    this.ui.cityMode.addEventListener("click", () => this.openCityWindow());
    this.ui.towerMode.addEventListener("click", () => this.openTowerMode());
    this.ui.lifeMode.addEventListener("click", () => this.openLifeWindow());
    this.ui.worldTournament.addEventListener("click", async () => {
      await this.enterLocalMode();
      this.bridge.openWorldTournament?.();
    });
    this.ui.adminMode.addEventListener("click", () => {
      this.ui.adminPassword.value = "";
      this.ui.adminError.textContent = "";
      if (!this.ui.adminDialog.open) this.ui.adminDialog.showModal();
    });
    this.ui.adminClose.addEventListener("click", () => this.ui.adminDialog.close());
    this.ui.adminForm.addEventListener("submit", (event) => {
      event.preventDefault();
      this.enableAdminMode(this.ui.adminPassword.value);
    });
    this.ui.adminBack.addEventListener("click", () => {
      this.hideAdminPage();
      this.showLobby();
    });
    this.ui.adminResetRanking.addEventListener("click", async () => {
      if (!window.confirm("全ルーム共通の開封ランキングを削除しますか？")) return;
      await this.resetGlobalStats("ranking");
    });
    this.ui.adminResetStats.addEventListener("click", async () => {
      if (!window.confirm("全ルーム共通のプレイヤー戦績を削除しますか？")) return;
      await this.resetGlobalStats("playerStats");
    });
    this.ui.adminExportCounts.addEventListener("click", () => this.exportCountData());
    this.ui.adminImportCounts.addEventListener("click", () => {
      this.ui.adminImportFile.value = "";
      this.ui.adminImportFile.click();
    });
    this.ui.adminImportFile.addEventListener("change", () => {
      const file = this.ui.adminImportFile.files?.[0];
      if (file) this.importCountData(file);
    });
    this.ui.adminCountPlayer.addEventListener("change", () => {
      this.renderAdminPlayerCountEditor();
      this.syncAdminBackupControls();
    });
    this.ui.adminCountCharacterGrid.addEventListener("click", (event) => {
      const cell = event.target.closest("[data-admin-count-character]");
      if (!cell) return;
      this.ui.adminCountCharacter.value = cell.dataset.adminCountCharacter;
      this.renderAdminPlayerCountEditor();
    });
    this.ui.adminCountMinus.addEventListener("click", () => this.adjustAdminPlayerOpenCount(-1));
    this.ui.adminCountPlus.addEventListener("click", () => this.adjustAdminPlayerOpenCount(1));
    this.ui.adminCountCancel.addEventListener("click", () => this.discardAdminPlayerOpenCountDraft());
    this.ui.adminCountConfirm.addEventListener("click", () => this.confirmAdminPlayerOpenCounts());
    this.ui.adminDeleteGhosts.addEventListener("click", async () => {
      const count = this.getGhostRooms().length;
      if (!count) return;
      if (!window.confirm(`GHOST部屋 ${count}件をまとめて削除しますか？`)) return;
      await this.deleteGhostRooms({ requireAdmin: true });
    });
    this.ui.adminAssets.addEventListener("click", () => this.openAssetManager());
    this.ui.adminMonsterDex.addEventListener("click", () => {
      if (this.isAdminMode()) this.bridge.openAdminMonsterDex?.();
    });
    this.ui.adminMonsterBattle.addEventListener("click", () => {
      if (this.isAdminMode()) this.bridge.openAdminMonsterBattleLab?.();
    });
    this.ui.adminTerritoryOpen.addEventListener("click", () => {
      if (this.isAdminMode()) this.openTerritoryWindow();
    });
    this.ui.adminTerritoryReset.addEventListener("click", async () => {
      if (!this.isAdminMode()) return;
      if (!window.confirm("六王領土戦の今シーズンを初期状態へ戻しますか？")) return;
      await this.resetTerritorySeason();
    });
    this.ui.assetClose.addEventListener("click", () => this.closeAssetManager());
    this.ui.assetSearch.addEventListener("input", () => this.renderAssetManager());
    this.ui.assetType.addEventListener("change", () => this.renderAssetManager());
    this.ui.assetVerify.addEventListener("click", () => this.verifyAssets());
    this.ui.assetList.addEventListener("click", (event) => {
      const button = event.target.closest("[data-asset-audio]");
      if (button) this.previewAssetAudio(button.dataset.assetAudio);
    });
    this.ui.adminBackupNow.addEventListener("click", () => this.createAdminBackup());
    this.ui.adminBackupExport.addEventListener("click", () => this.exportAdminBackup());
    this.ui.adminBackupPlayerRestore.addEventListener("click", () => this.restoreAdminPlayerBackup());
    this.ui.adminBackupRestore.addEventListener("click", () => this.restoreAdminBackup());
    this.ui.seatClose.addEventListener("click", () => this.ui.seatDialog.close());
    this.ui.masterClose.addEventListener("click", () => {
      this.pendingDraftRoom = null;
      this.ui.masterDialog.close();
    });
    this.ui.masterList.addEventListener("click", (event) => {
      const button = event.target.closest("[data-master-member]");
      if (!button || !this.pendingDraftRoom) return;
      this.bridge.unlockAudio?.();
      const pending = this.pendingDraftRoom;
      this.pendingDraftRoom = null;
      this.ui.masterDialog.close();
      this.createRoom(pending.setup, pending.title, {
        name: button.dataset.masterMember || "",
        team: button.dataset.masterTeam || ""
      });
    });
    this.ui.menuToggle.addEventListener("click", () => {
      this.setSessionMenuOpen(this.ui.sessionMenu.hidden);
    });
    this.ui.openStatus.addEventListener("click", () => {
      this.setSessionMenuOpen(false);
      this.renderConnectionPanel();
      if (!this.ui.statusDialog.open) this.ui.statusDialog.showModal();
    });
    this.ui.openTerritory.addEventListener("click", () => {
      this.setSessionMenuOpen(false);
      this.openTerritoryWindow();
    });
    this.ui.openTower.addEventListener("click", () => {
      this.setSessionMenuOpen(false);
      this.openTowerMode();
    });
    this.ui.statusClose.addEventListener("click", () => this.ui.statusDialog.close());
    this.ui.connectionList.addEventListener("click", (event) => {
      const button = event.target.closest("[data-online-kick]");
      if (!button) return;
      this.kickParticipant(button.dataset.onlineKick);
    });
    this.ui.openReactions.addEventListener("click", () => {
      this.setReactionMenuOpen(this.ui.reactionMenu.hidden);
    });
    this.ui.reactionMenu.addEventListener("click", (event) => {
      const button = event.target.closest("[data-online-reaction]");
      if (!button) return;
      this.sendReaction(button.dataset.onlineReaction);
    });
    this.ui.openControl.addEventListener("click", () => {
      this.setSessionMenuOpen(false);
      this.renderEmergencyPanel();
      if (!this.ui.controlDialog.open) this.ui.controlDialog.showModal();
    });
    this.ui.controlClose.addEventListener("click", () => this.ui.controlDialog.close());
    this.ui.emergencyPause.addEventListener("click", () => this.setEmergencyPause(!Boolean(this.room?.game?.emergencyPaused)));
    this.ui.emergencySkip.addEventListener("click", () => this.skipCurrentPresentation());
    this.ui.emergencySync.addEventListener("click", () => this.forceEmergencySync());
    this.ui.openLobby.addEventListener("click", () => {
      this.setSessionMenuOpen(false);
      if (this.roomDraft) {
        this.cancelRoomDraft();
        return;
      }
      const leavingLocalMode = this.localMode;
      this.localMode = false;
      document.body.classList.remove("online-local-mode");
      if (leavingLocalMode) this.ui.sessionBar.classList.remove("show");
      this.setStatus("online", this.mock ? "MOCK ONLINE" : "ONLINE");
      this.showLobby();
    });
    this.ui.closeRoom.addEventListener("click", () => {
      if (window.confirm("この部屋を終了しますか？")) this.closeRoom();
    });
    this.ui.leaveRoom.addEventListener("click", () => {
      if (this.roomDraft) this.cancelRoomDraft();
      else this.leaveRoom();
    });
    document.addEventListener("click", (event) => {
      if (!this.ui.sessionBar.contains(event.target)) this.setSessionMenuOpen(false);
      if (!this.ui.reactionDock.contains(event.target)) this.setReactionMenuOpen(false);
    });
    this.ui.roomList.addEventListener("click", (event) => {
      const deleteButton = event.target.closest("[data-online-delete-room]");
      if (deleteButton) {
        this.adminDeleteRoom(deleteButton.dataset.onlineDeleteRoom);
        return;
      }
      const button = event.target.closest("[data-online-room]");
      if (button) this.openSeatDialog(button.dataset.onlineRoom);
    });
    this.ui.seatList.addEventListener("click", (event) => {
      const button = event.target.closest("[data-online-seat]");
      if (!button) return;
      this.bridge.unlockAudio?.();
      this.joinRoom(button.dataset.roomId, {
        name: button.dataset.memberName || "",
        team: button.dataset.team || "",
        spectator: button.dataset.spectator === "1"
      });
    });
  }

  setStatus(type, label) {
    [this.ui?.lobbyStatus, this.ui?.sessionStatus].filter(Boolean).forEach((node) => {
      node.classList.remove("online", "connecting", "error");
      if (type !== "local") node.classList.add(type);
      node.textContent = node === this.ui?.sessionStatus && type === "online" ? "ONLINE" : label;
    });
  }

  showLobby() {
    if (!this.enabled) return;
    this.clearError();
    this.syncLobbyVolume();
    this.hideAdminPage();
    this.ui.lobby.classList.add("show");
    this.ui.lobby.setAttribute("aria-hidden", "false");
  }

  hideLobby() {
    this.ui.lobby.classList.remove("show");
    this.ui.lobby.setAttribute("aria-hidden", "true");
  }

  showAdminPage() {
    if (!this.isAdminMode()) return;
    this.hideLobby();
    this.syncAdminGhostControls();
    this.syncAdminBackupControls();
    this.renderAdminPlayerCountEditor();
    this.ui.adminResult.textContent = "管理操作を選択してください。";
    this.ui.adminPage.classList.add("show");
    this.ui.adminPage.setAttribute("aria-hidden", "false");
  }

  hideAdminPage() {
    this.ui?.adminPage?.classList.remove("show");
    this.ui?.adminPage?.setAttribute("aria-hidden", "true");
    this.adminCountDraft?.clear();
  }

  syncLobbyVolume() {
    if (!this.ui?.lobbyVolume) return;
    const value = Math.max(0, Math.min(100, Number(this.bridge.getOnlineVolume?.()) || 0));
    this.ui.lobbyVolume.value = String(value);
    this.ui.lobbyVolume.style.setProperty("--volume-fill", `${value}%`);
    this.ui.lobbyVolume.classList.toggle("is-zero", value === 0);
    this.ui.lobbyVolumeValue.textContent = String(value);
    const enabled = Boolean(this.bridge.getOnlineSoundEnabled?.());
    this.ui.lobbySound.textContent = enabled ? "SOUND ON" : "SOUND OFF";
    this.ui.lobbySound.classList.toggle("sound-off", !enabled);
    this.ui.lobbySound.setAttribute("aria-pressed", enabled ? "true" : "false");
  }

  getGhostRooms() {
    const now = this.backend?.serverNow?.() || Date.now();
    const inactiveMs = Math.max(1, Number(this.config.roomInactiveMinutes) || 10) * 60000;
    return Object.entries(this.rooms || {}).filter(([, room]) => (
      room?.active !== false && now - (Number(room?.updatedAt) || 0) > inactiveMs
    ));
  }

  syncAdminGhostControls() {
    if (!this.ui?.adminDeleteGhosts) return;
    const count = this.getGhostRooms().length;
    this.ui.adminDeleteGhosts.disabled = count === 0;
    this.ui.adminGhostSummary.textContent = count
      ? `現在 ${count}件のGHOST部屋があります。まとめて完全削除できます。`
      : "現在、削除対象のGHOST部屋はありません。";
  }

  syncAdminBackupControls() {
    if (!this.ui?.adminBackupSummary) return;
    const backups = this.bridge.getAutoBackups?.() || [];
    const latest = backups[0];
    const playerName = normalizeName(this.ui.adminCountPlayer?.value);
    const selectedId = this.ui.adminBackupGeneration?.value;
    if (this.ui.adminBackupGeneration) {
      this.ui.adminBackupGeneration.innerHTML = backups.map((backup, index) => {
        const player = Object.values(backup.players || {}).find((record) => normalizeName(record?.name) === playerName);
        const opens = Math.max(0, Number(player?.opens) || 0);
        const breakdown = Math.max(0, Number(player?.breakdown) || 0);
        const label = `${index + 1}: ${new Date(backup.createdAt).toLocaleString("ja-JP")} / ${playerName || "PLAYER"} ${opens} (${breakdown})`;
        return `<option value="${escapeHtml(backup.id)}">${escapeHtml(label)}</option>`;
      }).join("");
      this.ui.adminBackupGeneration.value = backups.some((backup) => backup.id === selectedId) ? selectedId : (latest?.id || "");
      this.ui.adminBackupGeneration.disabled = !latest;
    }
    this.ui.adminBackupSummary.textContent = latest
      ? `${backups.length}世代保存 / 括弧内はキャラ別内訳の合計です。対象プレイヤーだけ復元できます。`
      : "まだ自動バックアップがありません。";
    this.ui.adminBackupRestore.disabled = !latest;
    this.ui.adminBackupExport.disabled = !latest;
    if (this.ui.adminBackupPlayerRestore) this.ui.adminBackupPlayerRestore.disabled = !latest;
  }

  async openAssetManager() {
    if (!this.isAdminMode()) return;
    if (!this.ui.assetDialog.open) this.ui.assetDialog.showModal();
    this.ui.assetSummary.textContent = "素材台帳を読み込んでいます。";
    try {
      if (!this.assetManifest) {
        const response = await fetch("assets/asset-manifest.json", { cache: "no-store" });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        this.assetManifest = await response.json();
      }
      this.renderAssetManager();
    } catch (error) {
      this.ui.assetSummary.textContent = `MANIFEST ERROR: ${String(error?.message || error)}`;
      this.ui.assetList.innerHTML = `<div class="online-room-empty">素材台帳を読み込めませんでした。</div>`;
    }
  }

  closeAssetManager() {
    this.assetAudio?.pause();
    this.assetAudio = null;
    this.ui.assetDialog.close();
  }

  getFilteredAssets() {
    const query = String(this.ui.assetSearch.value || "").trim().toLocaleLowerCase("ja-JP");
    const type = this.ui.assetType.value || "all";
    return (this.assetManifest?.assets || []).filter((asset) => (
      (type === "all" || asset.type === type) &&
      (!query || String(asset.path).toLocaleLowerCase("ja-JP").includes(query))
    ));
  }

  formatAssetBytes(bytes) {
    const value = Math.max(0, Number(bytes) || 0);
    if (value >= 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MB`;
    return `${Math.max(1, Math.round(value / 1024))} KB`;
  }

  renderAssetManager() {
    if (!this.assetManifest) return;
    const assets = this.getFilteredAssets();
    const totals = this.assetManifest.totals || {};
    const verified = [...this.assetVerification.values()].filter((value) => value === "ok").length;
    const missing = [...this.assetVerification.values()].filter((value) => value === "missing").length;
    this.ui.assetSummary.textContent = `${totals.all || 0} ASSETS / ${totals.images || 0} IMAGES / ${totals.audio || 0} AUDIO${this.assetVerification.size ? ` / VERIFIED ${verified} / MISSING ${missing}` : ""}`;
    this.ui.assetList.innerHTML = assets.length ? assets.map((asset) => {
      const path = this.bridge.escapeHtml?.(asset.path) || asset.path;
      const state = this.assetVerification.get(asset.path) || "unchecked";
      const preview = asset.type === "image"
        ? `<img src="${path}" alt="" loading="lazy" />`
        : `<button type="button" class="online-asset-play" data-asset-audio="${path}" aria-label="音声を試聴">PLAY</button>`;
      return `<article class="online-asset-item ${state}">
        <div class="online-asset-preview">${preview}</div>
        <div class="online-asset-detail"><strong>${path.split("/").pop()}</strong><span>${path}</span></div>
        <div class="online-asset-meta">${asset.type.toUpperCase()}<small>${this.formatAssetBytes(asset.bytes)}</small></div>
      </article>`;
    }).join("") : `<div class="online-room-empty">条件に一致する素材がありません。</div>`;
  }

  previewAssetAudio(path) {
    this.bridge.unlockAudio?.();
    this.assetAudio?.pause();
    this.assetAudio = new Audio(path);
    this.assetAudio.volume = Math.max(0, Math.min(1, (Number(this.bridge.getOnlineVolume?.()) || 70) / 100));
    this.assetAudio.play().catch((error) => {
      this.ui.assetSummary.textContent = `PLAY ERROR: ${String(error?.message || error)}`;
    });
  }

  async verifyAssets() {
    if (!this.assetManifest || this.ui.assetVerify.disabled) return;
    this.ui.assetVerify.disabled = true;
    this.assetVerification.clear();
    const assets = this.assetManifest.assets || [];
    let cursor = 0;
    const worker = async () => {
      while (cursor < assets.length) {
        const asset = assets[cursor++];
        try {
          const response = await fetch(asset.path, { method: "HEAD", cache: "no-store" });
          this.assetVerification.set(asset.path, response.ok ? "ok" : "missing");
        } catch {
          this.assetVerification.set(asset.path, "missing");
        }
      }
    };
    try {
      await Promise.all(Array.from({ length: Math.min(10, assets.length) }, worker));
      this.renderAssetManager();
    } finally {
      this.ui.assetVerify.disabled = false;
    }
  }

  createAdminBackup() {
    const backup = this.bridge.createAutoBackupNow?.("admin-manual");
    this.syncAdminBackupControls();
    this.ui.adminResult.textContent = backup?.createdAt
      ? `バックアップを作成しました: ${new Date(backup.createdAt).toLocaleString("ja-JP")}`
      : "バックアップを作成できませんでした。";
  }

  exportAdminBackup() {
    const backup = this.bridge.getLatestAutoBackup?.();
    if (!backup) return;
    const payload = { format: "team-bingo-auto-backup", version: 1, ...backup };
    const blob = new Blob([`${JSON.stringify(payload, null, 2)}\n`], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `team-bingo-backup-${nowIso().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    this.ui.adminResult.textContent = "最新版の自動バックアップを保存しました。";
  }

  async restoreAdminBackup() {
    const backup = this.bridge.getLatestAutoBackup?.();
    if (!backup?.data || !this.isAdminMode()) return false;
    if (!window.confirm(`${new Date(backup.createdAt).toLocaleString("ja-JP")} のバックアップへ復元しますか？`)) return false;
    this.ui.adminBackupRestore.disabled = true;
    try {
      if (!await this.verifyAdminSession()) throw new Error("管理者モードの有効期限が切れました");
      const imported = normalizeCountBackup(backup.data);
      const actionId = randomId("auto-backup-restore");
      const result = await this.backend.transaction(this.path("globalStats"), (stats) => {
        const next = isPlainObject(stats) ? stats : {};
        const updatedAt = this.backend.serverNow();
        next.ranking = clone(imported.ranking);
        next.rankingUpdatedAt = updatedAt;
        next.rankingResetAt = updatedAt;
        next.playerStats = clone(imported.playerStats);
        next.playerStatsResetAt = updatedAt;
        writeMatchHistory(next, next.playerStats.matchHistory);
        delete next.playerStats.matchHistory;
        next.processedActions ||= {};
        next.processedActions[actionId] = updatedAt;
        next.processedActions = Object.fromEntries(
          Object.entries(next.processedActions).sort(([, a], [, b]) => Number(b) - Number(a)).slice(0, 500)
        );
        return next;
      });
      if (!result.committed) throw new Error("データベースを更新できませんでした");
      this.bridge.restoreAutoBackup?.(backup.id);
      this.globalStatsSnapshot = {
        ranking: clone(imported.ranking),
        playerStats: clone(imported.playerStats),
        rankingResetAt: Number(result.value?.rankingResetAt) || 0,
        playerStatsResetAt: Number(result.value?.playerStatsResetAt) || 0
      };
      this.bridge.applyOnlineStatsSnapshot?.(this.globalStatsSnapshot);
      this.ui.adminResult.textContent = "自動バックアップから共通戦績と設定を復元しました。";
      this.syncAdminBackupControls();
      return true;
    } catch (error) {
      this.ui.adminResult.textContent = `RESTORE ERROR: ${String(error?.message || error)}`;
      return false;
    } finally {
      this.ui.adminBackupRestore.disabled = false;
    }
  }

  async restoreAdminPlayerBackup() {
    if (!this.isAdminMode()) return false;
    const backupId = this.ui.adminBackupGeneration?.value || "";
    const backup = this.bridge.getAutoBackupById?.(backupId);
    const name = normalizeName(this.ui.adminCountPlayer?.value);
    if (!backup?.data || !ADMIN_COUNT_PLAYERS.includes(name)) {
      this.ui.adminResult.textContent = "PLAYER RESTORE ERROR: 復元データが見つかりません。";
      return false;
    }
    const imported = normalizeCountBackup(backup.data);
    const key = playerKey(name);
    const backupRecord = imported.playerStats.players?.[key]
      || Object.values(imported.playerStats.players || {}).find((record) => normalizeName(record?.name) === name);
    if (!backupRecord) {
      this.ui.adminResult.textContent = `PLAYER RESTORE ERROR: ${name} の記録がありません。`;
      return false;
    }
    const openedCharacters = normalizeNumberMap(backupRecord.openedCharacters);
    const breakdownTotal = Object.values(openedCharacters).reduce((sum, value) => sum + (Number(value) || 0), 0);
    const opens = Math.max(0, Number(backupRecord.opens) || 0);
    const createdAt = new Date(backup.createdAt).toLocaleString("ja-JP");
    if (!window.confirm(`${createdAt} の ${name} を復元しますか？\nTOTAL ${opens} / キャラ別内訳 ${breakdownTotal}\nランキング・勝敗・他プレイヤーは変更しません。`)) return false;
    this.ui.adminBackupPlayerRestore.disabled = true;
    try {
      if (!await this.verifyAdminSession()) throw new Error("管理者モードの有効期限が切れました");
      const actionId = randomId("player-count-restore");
      const result = await this.backend.transaction(this.path("globalStats"), (stats) => {
        const next = isPlainObject(stats) ? stats : {};
        next.playerStats ||= { players: {}, rivalries: {}, recentMatches: [] };
        next.playerStats.players ||= {};
        const current = isPlainObject(next.playerStats.players[key]) ? next.playerStats.players[key] : { name };
        current.name = name;
        current.opens = opens;
        current.openedCharacters = clone(openedCharacters);
        next.playerStats.players[key] = current;
        const updatedAt = this.backend.serverNow();
        next.playerStatsUpdatedAt = updatedAt;
        next.processedActions ||= {};
        next.processedActions[actionId] = updatedAt;
        next.processedActions = Object.fromEntries(
          Object.entries(next.processedActions).sort(([, a], [, b]) => Number(b) - Number(a)).slice(0, 500)
        );
        return next;
      });
      if (!result.committed) throw new Error("データベースを更新できませんでした");
      this.globalStatsSnapshot = {
        ranking: clone(result.value?.ranking || {}),
        playerStats: copyPlayerStats(result.value),
        rankingResetAt: Number(result.value?.rankingResetAt) || 0,
        playerStatsResetAt: Number(result.value?.playerStatsResetAt) || 0
      };
      this.standaloneStatsBaseline = clone(this.globalStatsSnapshot);
      this.bridge.applyOnlineStatsSnapshot?.(this.globalStatsSnapshot);
      this.renderAdminPlayerCountEditor();
      this.ui.adminResult.textContent = `${name} の開封記録だけを復元しました。TOTAL ${opens} / キャラ別内訳 ${breakdownTotal}。`;
      return true;
    } catch (error) {
      this.ui.adminResult.textContent = `PLAYER RESTORE ERROR: ${String(error?.message || error)}`;
      return false;
    } finally {
      this.ui.adminBackupPlayerRestore.disabled = false;
    }
  }

  showError(title, error) {
    const message = String(error?.message || error || "不明なエラー");
    if (this.ui?.errorBanner) {
      this.ui.errorBanner.hidden = false;
      this.ui.errorBanner.textContent = `${title}: ${message}`;
    }
    if (this.ui?.seatError && this.ui.seatDialog?.open) {
      this.ui.seatError.hidden = false;
      this.ui.seatError.textContent = message;
    }
    this.bridge.showOnlineMessage?.(title, message);
  }

  clearError() {
    if (!this.ui?.errorBanner) return;
    this.ui.errorBanner.hidden = true;
    this.ui.errorBanner.textContent = "";
    if (this.ui.seatError) {
      this.ui.seatError.hidden = true;
      this.ui.seatError.textContent = "";
    }
  }

  subscribeLobby() {
    this.lobbyUnsubscribe?.();
    this.lobbyUnsubscribe = this.backend.subscribe(this.path("lobby"), (value) => {
      this.rooms = value || {};
      this.renderRooms();
      this.cleanupStaleRooms();
    });
  }

  renderRooms() {
    const now = this.backend?.serverNow?.() || Date.now();
    const inactiveMs = Math.max(1, Number(this.config.roomInactiveMinutes) || 10) * 60000;
    const rooms = Object.entries(this.rooms || {})
      .filter(([, room]) => room?.active !== false && (this.adminMode || now - (Number(room?.updatedAt) || 0) <= inactiveMs))
      .sort(([, a], [, b]) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0));
    this.syncAdminGhostControls();
    if (!rooms.length) {
      this.ui.roomList.innerHTML = `<div class="online-room-empty">現在開催中の部屋はありません</div>`;
      return;
    }
    this.ui.roomList.innerHTML = rooms.map(([id, room]) => {
      const members = [...new Set([...(room.redMembers || []), ...(room.blueMembers || [])]
        .map(normalizeName)
        .filter(Boolean))]
        .join(" / ") || "メンバー未設定";
      const stale = now - (Number(room.updatedAt) || 0) > inactiveMs;
      const phase = stale ? "GHOST" : (PHASE_LABELS[room.phase] || PHASE_LABELS.setup);
      const onlineMembers = Array.isArray(room.onlineMembers)
        ? room.onlineMembers.map(normalizeName).filter(Boolean).join(" / ")
        : "";
      return `
        <article class="online-room-card">
          <div class="online-room-card-head">
            <span class="online-room-phase ${stale ? "stale" : ""}">${phase}</span>
          </div>
          <div class="online-room-members">
            <b>MEMBERS</b>
            <span>${this.bridge.escapeHtml?.(members) || members}</span>
          </div>
          <div class="online-room-live-members">
            <b>ONLINE NOW</b>
            <span>${this.bridge.escapeHtml?.(onlineMembers || "---") || onlineMembers || "---"}</span>
          </div>
          <div class="online-room-card-foot">
            <span class="online-room-meta">${Number(room.onlineCount) || 0} ONLINE</span>
            <div class="online-room-actions">
              ${this.adminMode ? `<button type="button" class="online-simple-button danger" data-online-delete-room="${id}">DELETE</button>` : ""}
              <button type="button" class="online-simple-button primary" data-online-room="${id}">ENTER</button>
            </div>
          </div>
        </article>
      `;
    }).join("");
  }

  beginRoomDraft() {
    if (this.busy || this.roomId) return;
    const setup = clone(this.bridge.getOnlineSetupSnapshot?.() || {});
    this.roomDraft = true;
    this.localMode = false;
    document.body.classList.remove("online-local-mode");
    this.hideLobby();
    this.setStatus("online", this.mock ? "MOCK ONLINE" : "ONLINE");
    this.ui.sessionBar.classList.add("show");
    this.ui.sessionName.textContent = "";
    this.ui.sessionRole.textContent = "";
    this.ui.sessionPresence.textContent = "";
    this.ui.openLobby.textContent = "ROOMS";
    this.ui.closeRoom.hidden = true;
    this.ui.openStatus.hidden = true;
    this.ui.openReactions.hidden = true;
    this.ui.reactionDock.hidden = true;
    this.closeOnlineMenus();
    this.ui.openControl.hidden = true;
    this.ui.leaveRoom.hidden = false;
    this.ui.leaveRoom.textContent = "CANCEL";
    this.bridge.setRoomDraftMode?.(true);
    document.body.classList.add("online-room-draft");
    this.bridge.setOnlineSession?.({ roomId: "", role: "draft", team: "", memberName: "", master: true });
    window.setTimeout(() => this.placeSessionBar(), 0);
  }

  cancelRoomDraft() {
    if (!this.roomDraft) return;
    this.roomDraft = false;
    document.body.classList.remove("online-room-draft");
    this.ui.leaveRoom.textContent = "LEAVE";
    this.ui.sessionBar.classList.remove("show");
    this.ui.reactionDock.hidden = true;
    this.closeOnlineMenus();
    this.bridge.setRoomDraftMode?.(false);
    this.showLobby();
  }

  isRoomDraft() { return Boolean(this.roomDraft); }

  async createRoomFromDraft() {
    if (!this.roomDraft || this.busy) return false;
    const setup = clone(this.bridge.getOnlineSetupSnapshot?.() || {});
    const names = [...(setup.redMembers || []), ...(setup.blueMembers || [])].map(normalizeName).filter(Boolean);
    const unique = new Set(names.map(playerKey));
    if (!(setup.redMembers || []).length || !(setup.blueMembers || []).length) {
      this.showError("ROOM CREATE ERROR", "TEAM SHUFFLEでRED・BLUEにメンバーを設定してください");
      return false;
    }
    if (unique.size !== names.length) {
      this.showError("ROOM CREATE ERROR", "同じプレイヤー名は使用できません");
      return false;
    }
    const title = "TEAM BINGO MATCH";
    const draftSetup = { ...setup, roomTitle: title };
    this.pendingDraftRoom = { setup: draftSetup, title };
    this.ui.masterList.innerHTML = ["red", "blue"].map((team) => {
      const members = draftSetup[`${team}Members`] || [];
      return `
        <div class="online-seat-team-label ${team === "blue" ? "blue" : ""}">${team.toUpperCase()} TEAM</div>
        <div class="online-seat-buttons">
          ${members.map((name) => `<button type="button" class="online-seat-button" data-master-member="${this.bridge.escapeHtml?.(name) || name}" data-master-team="${team}">${this.bridge.escapeHtml?.(name) || name}<small>このプレイヤーで部屋を作る</small></button>`).join("")}
        </div>
      `;
    }).join("");
    if (!this.ui.masterDialog.open) this.ui.masterDialog.showModal();
    return true;
  }

  async createRoom(setupOverride = null, titleOverride = "", masterSelection = {}) {
    if (!this.enabled || this.busy) return;
    this.setBusy(true);
    let createdRoomId = "";
    try {
      const setup = clone(setupOverride || this.bridge.getOnlineSetupSnapshot?.() || {});
      const roomId = randomId("room");
      const now = this.backend.serverNow();
      const title = normalizeRoomTitle(titleOverride || setup.roomTitle) || (setup.redMembers?.[0]
        ? `${setup.redMembers[0]}たちの部屋`
        : "新しいTEAM BINGO");
      const masterName = normalizeName(masterSelection.name);
      const masterTeam = masterSelection.team === "blue" ? "blue" : "red";
      const masterSeatKey = playerKey(masterName);
      const masterReclaimToken = masterSeatKey ? randomId("seat-reclaim") : "";
      const room = {
        meta: {
          id: roomId,
          active: true,
          title,
          customTitle: Boolean(titleOverride || setup.roomTitle),
          phase: "setup",
          masterUid: this.backend.uid,
          revision: 0,
          eventSeq: 0,
          createdAt: now,
          updatedAt: now
        },
        setup,
        game: null,
        participants: {
          [this.backend.uid]: {
            uid: this.backend.uid,
            deviceId: this.deviceId,
            role: "master",
            team: masterTeam,
            memberName: masterName,
            online: true,
            joinedAt: now,
            lastSeenAt: now
          }
        },
        seats: masterName ? {
          [masterSeatKey]: createOnlineSeatRecord({
            uid: this.backend.uid,
            deviceId: this.deviceId,
            name: masterName,
            team: masterTeam,
            now,
            reclaimToken: masterReclaimToken
          })
        } : {},
        events: {},
        processedActions: {}
      };
      await this.backend.set(this.roomPath(roomId), room);
      try {
        await this.publishLobbySummary(room, roomId);
      } catch (error) {
        await this.backend.set(this.roomPath(roomId), null).catch(() => {});
        throw error;
      }
      this.roomId = roomId;
      this.roomDraft = false;
      document.body.classList.remove("online-room-draft");
      this.localMode = false;
      this.setStatus("online", this.mock ? "MOCK ONLINE" : "ONLINE");
      this.role = "master";
      this.team = masterTeam;
      this.memberName = masterName;
      this.seatKey = masterSeatKey;
      this.storeSeatReclaimToken(roomId, masterSeatKey, masterReclaimToken);
      await this.enterRoom(roomId, room);
      this.saveSession();
      createdRoomId = roomId;
    } catch (error) {
      console.error(error);
      this.showError("ROOM CREATE ERROR", error);
    } finally {
      this.setBusy(false);
      if (createdRoomId) {
        this.ui.leaveRoom.textContent = "LEAVE";
        this.bridge.setRoomDraftMode?.(false);
        this.hideLobby();
        this.bridge.onRoomCreated?.(createdRoomId);
      }
    }
  }

  async enterLocalMode() {
    if (this.roomId && !await this.leaveRoom({ switching: true })) return false;
    this.roomDraft = false;
    document.body.classList.remove("online-room-draft");
    this.localMode = true;
    document.body.classList.add("online-local-mode");
    this.hideLobby();
    this.ui.sessionBar.classList.add("show");
    this.ui.sessionStatus.classList.remove("online", "connecting", "error");
    this.ui.sessionStatus.textContent = "LOCAL";
    this.ui.sessionName.textContent = "";
    this.ui.sessionRole.textContent = "";
    this.ui.sessionPresence.textContent = "";
    this.ui.openLobby.textContent = "ONLINE ROOMS";
    this.ui.closeRoom.hidden = true;
    this.ui.openStatus.hidden = true;
    this.ui.openReactions.hidden = true;
    this.ui.reactionDock.hidden = true;
    this.closeOnlineMenus();
    this.ui.openControl.hidden = true;
    this.ui.leaveRoom.hidden = true;
    this.ui.leaveRoom.textContent = "LEAVE";
    this.bridge.setRoomDraftMode?.(false);
    document.body.classList.remove("online-active", "online-readonly", "online-spectator", "online-team-red", "online-team-blue");
    this.syncSpectatorControls();
    this.bridge.setOnlineSession?.({ roomId: "", role: "local", team: "", memberName: "LOCAL", master: true });
    window.setTimeout(() => {
      const target = document.querySelector("#setupScreen.active .setup-top-right") || document.body;
      if (this.ui.sessionBar.parentElement !== target) target.appendChild(this.ui.sessionBar);
    }, 0);
  }

  async enableAdminMode(pin) {
    if (pin !== ADMIN_PIN) {
      this.ui.adminError.textContent = "パスワードが違います";
      return;
    }
    try {
      const expiresAt = this.backend.serverNow() + 30 * 60 * 1000;
      await this.backend.set(this.path(`adminSessions/${this.backend.uid}`), {
        pinHash: ADMIN_PIN_HASH,
        expiresAt
      });
      this.adminMode = true;
      this.adminExpiresAt = expiresAt;
      window.clearTimeout(this.adminExpiryTimer);
      this.adminExpiryTimer = window.setTimeout(() => {
        this.backend.set(this.path(`adminSessions/${this.backend.uid}`), null).catch(() => {});
        this.expireAdminMode("");
      }, Math.max(0, expiresAt - this.backend.serverNow()));
      this.ui.adminMode.textContent = "ADMIN ON";
      this.bridge.onAdminModeChanged?.(true);
      this.ui.adminDialog.close();
      this.clearError();
      this.renderRooms();
      this.showAdminPage();
    } catch (error) {
      this.showError("ADMIN ERROR", error);
    }
  }

  async adminDeleteRoom(roomId) {
    if (!roomId || !this.isAdminMode()) return false;
    if (!await this.verifyAdminSession()) return false;
    const title = this.rooms?.[roomId]?.title || "この部屋";
    if (!window.confirm(`${title}を完全に削除しますか？`)) return;
    try {
      await this.backend.update({
        [this.roomPath(roomId)]: null,
        [this.lobbyPath(roomId)]: null,
        [this.reactionPath(roomId)]: null
      });
      this.clearError();
      return true;
    } catch (error) {
      this.showError("ROOM DELETE ERROR", error);
      return false;
    }
  }

  createLobbySummary(room = this.room) {
    const setup = room?.setup || {};
    const participants = Object.values(room?.participants || {});
    const onlineCount = participants.filter((participant) => participant?.online).length;
    const onlineMembers = participants
      .filter((participant) => participant?.online)
      .map((participant) => normalizeName(participant.memberName || participant.name || (participant.role === "spectator" ? "WATCH" : "PLAYER")))
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b, "ja"));
    return {
      active: room?.meta?.active !== false,
      title: room?.meta?.title || "TEAM BINGO ROOM",
      phase: room?.meta?.phase || roomStatusFromGame(room?.game),
      redMembers: setup.redMembers || [],
      blueMembers: setup.blueMembers || [],
      onlineCount,
      onlineMembers,
      roomRevision: Number(room?.meta?.revision) || 0,
      eventSeq: Number(room?.meta?.eventSeq) || 0,
      updatedAt: room?.meta?.updatedAt || this.backend?.serverNow?.() || Date.now()
    };
  }

  async publishLobbySummary(room, roomId = this.roomId) {
    if (!roomId) return false;
    if (!room) {
      await this.backend.set(this.lobbyPath(roomId), null);
      return true;
    }
    const next = this.createLobbySummary(room);
    const result = await this.backend.transaction(this.lobbyPath(roomId), (current) => {
      if (!current) return next;
      const currentUpdatedAt = Number(current.updatedAt) || 0;
      const nextUpdatedAt = Number(next.updatedAt) || 0;
      if (currentUpdatedAt > nextUpdatedAt) return current;
      if (currentUpdatedAt === nextUpdatedAt) {
        const currentEventSeq = Number(current.eventSeq) || 0;
        const nextEventSeq = Number(next.eventSeq) || 0;
        if (currentEventSeq > nextEventSeq) return current;
        if (currentEventSeq === nextEventSeq && (Number(current.roomRevision) || 0) > (Number(next.roomRevision) || 0)) return current;
      }
      return next;
    });
    return Boolean(result?.committed);
  }

  syncLobbyFromMasterRoom(room) {
    if (!room || room.meta?.masterUid !== this.backend?.uid) return;
    const summary = this.createLobbySummary(room);
    const key = [
      room.meta?.id || this.roomId,
      summary.updatedAt,
      summary.roomRevision,
      summary.eventSeq,
      summary.phase,
      summary.onlineCount,
      summary.onlineMembers.join("|")
    ].join(":");
    if (key === this.lastMasterLobbySyncKey) return;
    this.lastMasterLobbySyncKey = key;
    this.publishLobbySummary(room)
      .then((published) => {
        if (!published) this.lastMasterLobbySyncKey = "";
      })
      .catch((error) => {
        this.lastMasterLobbySyncKey = "";
        console.warn("Lobby summary refresh failed", error);
      });
  }

  openSeatDialog(roomId) {
    const lobby = this.rooms[roomId];
    if (!lobby) return;
    this.ui.seatTitle.textContent = "メンバーを選択";
    if (this.ui.seatError) {
      this.ui.seatError.hidden = true;
      this.ui.seatError.textContent = "";
    }
    this.backend.get(this.roomPath(roomId)).then((room) => {
      const groups = [
        ["red", room?.game?.red?.members || room?.setup?.redMembers || lobby.redMembers || []],
        ["blue", room?.game?.blue?.members || room?.setup?.blueMembers || lobby.blueMembers || []]
      ];
      const seats = room?.seats || {};
      const now = this.backend.serverNow();
      const holdMs = Math.max(10, Number(this.config.seatHoldSeconds) || 60) * 1000;
      const currentSeatEntry = Object.entries(seats).find(([, seat]) => seat?.uid === this.backend.uid);
      const currentSeatKey = currentSeatEntry?.[0] || "";
      const currentParticipant = room?.participants?.[this.backend.uid];
      const currentIdentityOnline = Boolean(currentParticipant?.online || currentSeatEntry?.[1]?.online);
      this.ui.seatList.innerHTML = groups.map(([team, members]) => `
        <div class="online-seat-buttons">
          ${members.length ? members.map((name) => {
            const key = playerKey(name);
            const seat = seats[key];
            const reclaimToken = this.readSeatReclaimToken(roomId, key);
            const held = Boolean(seat?.online || (seat?.disconnectedAt && now - Number(seat.disconnectedAt) < holdMs));
            const reclaimable = Boolean(!seat?.online && held && reclaimToken && seat?.reclaimToken === reclaimToken);
            const occupiedByOther = Boolean(held && seat?.uid !== this.backend.uid && seat?.deviceId !== this.deviceId && !reclaimable);
            const occupiedByCurrentIdentity = Boolean(currentIdentityOnline && currentSeatKey !== key);
            const occupied = occupiedByOther || occupiedByCurrentIdentity;
            const reconnecting = Boolean(currentIdentityOnline && currentSeatKey === key);
            const hint = occupied ? "参加中" : (reconnecting || reclaimable ? "この名前で再接続" : "この名前で入る");
            return `<button type="button" class="online-seat-button" data-online-seat="1" data-room-id="${roomId}" data-member-name="${this.bridge.escapeHtml?.(name) || name}" data-team="${team}" ${occupied ? "disabled" : ""}>${this.bridge.escapeHtml?.(name) || name}<small>${hint}</small></button>`;
          }).join("") : `<span class="online-room-meta">メンバー未設定</span>`}
        </div>
      `).join("") + `
        <button type="button" class="online-seat-button" data-online-seat="1" data-room-id="${roomId}" data-spectator="1" ${currentIdentityOnline && currentSeatKey ? "disabled" : ""}>観戦として入る<small>${currentIdentityOnline && currentSeatKey ? "プレイヤーとして参加中" : "操作せずリアルタイム表示のみ"}</small></button>
      `;
      if (!this.ui.seatDialog.open) this.ui.seatDialog.showModal();
    }).catch((error) => console.error(error));
  }

  async joinRoom(roomId, selection) {
    if (this.busy) return;
    this.setBusy(true);
    try {
      if (this.roomId && this.roomId !== roomId) {
        this.setBusy(false);
        const left = await this.leaveRoom({ switching: true });
        if (!left) throw new Error("現在の部屋から退出できませんでした。接続を確認して再試行してください。");
        this.setBusy(true);
      }
      const name = normalizeName(selection.name);
      const key = selection.spectator ? "" : playerKey(name);
      const savedReclaimToken = key ? this.readSeatReclaimToken(roomId, key) : "";
      const nextReclaimToken = key ? (savedReclaimToken || randomId("seat-reclaim")) : "";
      const now = this.backend.serverNow();
      const holdMs = Math.max(10, Number(this.config.seatHoldSeconds) || 60) * 1000;
      let abortReason = "";
      const result = await this.backend.transaction(this.roomPath(roomId), (room) => {
        if (!room?.meta) {
          abortReason = "部屋が見つかりません。ロビーを更新してください。";
          return undefined;
        }
        if (room.kickedUids?.[this.backend.uid]) {
          abortReason = "この部屋から追放されています。";
          return undefined;
        }
        room.meta.active = true;
        room.participants ||= {};
        room.seats ||= {};
        const existingParticipant = room.participants[this.backend.uid];
        const existingSeatEntry = Object.entries(room.seats).find(([, seat]) => seat?.uid === this.backend.uid);
        const existingSeatKey = existingSeatEntry?.[0] || "";
        const currentIdentityOnline = Boolean(existingParticipant?.online || existingSeatEntry?.[1]?.online);
        if ((room.meta.masterUid === this.backend.uid || currentIdentityOnline) && existingSeatKey !== key) {
          abortReason = existingSeatKey
            ? "このブラウザはすでに別のプレイヤーとして参加中です"
            : "このブラウザはすでに観戦中です";
          return undefined;
        }
        Object.entries(room.seats).forEach(([seatKey, seat]) => {
          if (seat?.uid === this.backend.uid && seatKey !== key) delete room.seats[seatKey];
        });
        if (key) {
          const occupied = room.seats[key];
          const held = occupied?.online || (occupied?.disconnectedAt && now - occupied.disconnectedAt < holdMs);
          const sameBrowser = occupied?.deviceId && occupied.deviceId === this.deviceId;
          const reclaimable = Boolean(
            occupied &&
            !occupied.online &&
            savedReclaimToken &&
            occupied.reclaimToken === savedReclaimToken
          );
          if (occupied?.uid !== this.backend.uid && !sameBrowser && !reclaimable && held) {
            abortReason = "その名前は別の参加者が使用中です";
            return undefined;
          }
          const replacedUid = occupied?.uid && occupied.uid !== this.backend.uid ? occupied.uid : "";
          if (replacedUid) {
            delete room.participants[replacedUid];
            if (room.meta.masterUid === replacedUid) room.meta.masterUid = this.backend.uid;
          }
          room.seats[key] = createOnlineSeatRecord({
            uid: this.backend.uid,
            deviceId: this.deviceId,
            name,
            team: selection.team,
            now,
            joinedAt: occupied?.joinedAt || now,
            reclaimToken: reclaimable ? occupied.reclaimToken : nextReclaimToken
          });
        }
        const remainsMaster = room.meta.masterUid === this.backend.uid;
        room.participants[this.backend.uid] = {
          uid: this.backend.uid,
          deviceId: this.deviceId,
          role: remainsMaster ? "master" : (selection.spectator ? "spectator" : "player"),
          team: remainsMaster ? (existingParticipant?.team || selection.team) : (selection.spectator ? "" : selection.team),
          memberName: remainsMaster ? (existingParticipant?.memberName || name) : (selection.spectator ? "" : name),
          online: true,
          joinedAt: existingParticipant?.joinedAt || now,
          lastSeenAt: now
        };
        room.meta.updatedAt = now;
        return room;
      });
      if (!result.committed) throw new Error(abortReason || "入室処理が競合しました。もう一度お試しください。");
      await this.publishLobbySummary(result.value, roomId);
      this.roomId = roomId;
      this.localMode = false;
      this.setStatus("online", this.mock ? "MOCK ONLINE" : "ONLINE");
      const joinedParticipant = result.value?.participants?.[this.backend.uid] || {};
      this.role = joinedParticipant.role || (selection.spectator ? "spectator" : "player");
      this.team = joinedParticipant.team || "";
      this.memberName = this.role === "spectator" ? "観戦" : (joinedParticipant.memberName || name);
      this.seatKey = key;
      if (key) this.storeSeatReclaimToken(roomId, key, result.value?.seats?.[key]?.reclaimToken || nextReclaimToken);
      await this.enterRoom(roomId, result.value);
      this.saveSession();
      this.ui.seatDialog.close();
      this.hideLobby();
    } catch (error) {
      console.error(error);
      if (roomId) this.openSeatDialog(roomId);
      window.setTimeout(() => this.showError("JOIN ERROR", error), 0);
    } finally {
      this.setBusy(false);
    }
  }

  async enterRoom(roomId, initialRoom = null) {
    this.roomId = roomId;
    this.roomUnsubscribe?.();
    this.room = initialRoom || await this.backend.get(this.roomPath(roomId));
    this.lastEventSeq = Number(this.room?.meta?.eventSeq) || 0;
    sessionStorage.setItem(`teamBingo.lastEvent.${roomId}`, String(this.lastEventSeq));
    this.updateSessionUi();
    this.applyRoom(this.room, { initial: true });
    this.roomUnsubscribe = this.backend.subscribe(this.roomPath(roomId), (room) => this.onRoomValue(room));
    this.startReactionSubscription();
    this.subscribeGlobalStats();
    this.startHeartbeat();
    this.startConnectionMonitor();
    this.scheduleStatsFlush(0);
  }

  saveSession() {
    if (!this.roomId) return;
    sessionStorage.setItem("teamBingo.onlineSession.v1", JSON.stringify({
      roomId: this.roomId,
      role: this.role,
      team: this.team,
      memberName: this.memberName,
      seatKey: this.seatKey
    }));
  }

  async restoreSession() {
    let saved = null;
    try { saved = JSON.parse(sessionStorage.getItem("teamBingo.onlineSession.v1") || "null"); }
    catch { saved = null; }
    if (!saved?.roomId) return false;
    const room = await this.backend.get(this.roomPath(saved.roomId));
    if (!room?.meta) {
      sessionStorage.removeItem("teamBingo.onlineSession.v1");
      return false;
    }
    const participant = room.participants?.[this.backend.uid];
    const seat = saved.seatKey ? room.seats?.[saved.seatKey] : null;
    const wasMaster = room.meta.masterUid === this.backend.uid;
    if (!wasMaster && !participant && seat?.uid !== this.backend.uid) {
      sessionStorage.removeItem("teamBingo.onlineSession.v1");
      return false;
    }
    const now = this.backend.serverNow();
    const result = await this.backend.transaction(this.roomPath(saved.roomId), (current) => {
      if (!current?.meta) return undefined;
      current.meta.active = true;
      current.participants ||= {};
      const isMaster = current.meta.masterUid === this.backend.uid;
      const restoredRole = isMaster
        ? "master"
        : ((saved.role === "player" || saved.role === "master" || saved.team || saved.seatKey || participant?.team) ? "player" : "spectator");
      current.participants[this.backend.uid] = {
        ...(current.participants[this.backend.uid] || {}),
        uid: this.backend.uid,
        deviceId: this.deviceId,
        role: restoredRole,
        team: participant?.team || saved.team || "",
        memberName: participant?.memberName || saved.memberName || "",
        online: true,
        joinedAt: participant?.joinedAt || now,
        lastSeenAt: now,
        disconnectedAt: null
      };
      if (saved.seatKey && current.seats?.[saved.seatKey]?.uid === this.backend.uid) {
        current.seats[saved.seatKey].deviceId = this.deviceId;
        current.seats[saved.seatKey].online = true;
        current.seats[saved.seatKey].lastSeenAt = now;
        current.seats[saved.seatKey].disconnectedAt = null;
      }
      return current;
    });
    if (!result.committed) return false;
    const isMaster = result.value?.meta?.masterUid === this.backend.uid;
    const restoredRole = isMaster
      ? "master"
      : ((saved.role === "player" || saved.role === "master" || saved.team || saved.seatKey || participant?.team) ? "player" : "spectator");
    this.roomId = saved.roomId;
    this.role = restoredRole;
    const restoredParticipant = result.value?.participants?.[this.backend.uid] || participant || {};
    this.team = restoredParticipant.team || saved.team || "";
    this.memberName = restoredParticipant.memberName || saved.memberName || (this.role === "spectator" ? "観戦" : "");
    this.seatKey = saved.seatKey || "";
    await this.enterRoom(saved.roomId, result.value);
    this.hideLobby();
    return true;
  }

  onRoomValue(room) {
    if (!room || room.meta?.active === false) {
      this.bridge.showOnlineMessage?.("ROOM CLOSED", "部屋が終了しました。");
      this.leaveRoom({ remoteClosed: true });
      return;
    }
    if (this.busy) {
      this.pendingRoom = room;
      return;
    }
    this.applyRoom(room);
    this.syncLobbyFromMasterRoom(room);
  }

  applyRoom(room, options = {}) {
    const previous = this.room;
    this.room = room;
    const participant = room.participants?.[this.backend.uid];
    if (participant) {
      this.role = participant.role || this.role;
      this.team = participant.team || "";
      this.memberName = participant.memberName || (this.role === "spectator" ? "観戦" : this.memberName);
      this.saveSession();
    } else if (this.roomId && !this.leavingRoom) {
      this.scheduleMembershipLossCheck(this.roomId);
    }
    this.updateSessionUi();
    this.scheduleMasterHandover(room);
    this.applyingRemote = true;
    try {
      const setupSignature = JSON.stringify(room.setup || {});
      const gameSignature = room.game ? JSON.stringify(room.game) : "";
      if (options.initial || setupSignature !== this.lastAppliedSetupSignature) {
        this.bridge.applyOnlineSetupSnapshot?.(room.setup || {}, { initial: Boolean(options.initial), role: this.role });
        this.lastAppliedSetupSignature = setupSignature;
      }
      if (room.game && (options.initial || gameSignature !== this.lastAppliedGameSignature)) {
        this.bridge.applyOnlineGameSnapshot?.(room.game, { initial: Boolean(options.initial) });
        this.lastAppliedGameSignature = gameSignature;
      } else if (!room.game) {
        this.lastAppliedGameSignature = "";
      }
      if (options.initial && room.game && !room.game.winner) {
        this.bridge.restoreOnlineCommentary?.(selectCurrentOnlineCommentary(room, this.backend.serverNow()));
        this.bridge.restoreOnlineMatchPresentation?.(selectInitialOnlineMatchPresentation(room, this.backend.serverNow()));
      }
      const sequence = Number(room.meta?.eventSeq) || 0;
      if (!options.initial && sequence > this.lastEventSeq) {
        const events = Object.entries(room.events || {})
          .map(([key, event]) => ({ ...event, seq: Number(key) }))
          .filter((event) => event.seq > this.lastEventSeq)
          .sort((a, b) => a.seq - b.seq);
        const historyGap = !events.length || events[0].seq > this.lastEventSeq + 1;
        const backlogTooLarge = events.length > MAX_EVENT_REPLAY;
        if (historyGap || backlogTooLarge) {
          const latest = events.at(-1);
          const latestIsLocal = Boolean(latest?.actionId && this.localActionIds.has(latest.actionId));
          this.localActionIds.clear();
          if (room.game?.gameStarted && room.game?.winner) this.bridge.showOnlineVictorySnapshot?.(room.game, room.lastVictory || null);
          else if (latest && !latestIsLocal) this.bridge.playOnlineEvent?.(latest);
        } else {
          events.forEach((event) => {
            if (!this.localActionIds.has(event.actionId)) this.bridge.playOnlineEvent?.(event);
            this.localActionIds.delete(event.actionId);
          });
        }
        this.lastEventSeq = sequence;
        sessionStorage.setItem(`teamBingo.lastEvent.${this.roomId}`, String(sequence));
      }
      if (options.initial && room.game?.gameStarted && room.game?.winner) {
        this.bridge.showOnlineVictorySnapshot?.(room.game, room.lastVictory || null);
      }
    } finally {
      this.applyingRemote = false;
    }
    this.renderConnectionPanel();
    this.renderEmergencyPanel();
    if (this.isMaster()) this.recoverRoomStats(room).catch((error) => console.warn("Room stats recovery failed", error));
    if (previous?.meta?.masterUid !== room.meta?.masterUid) this.bridge.onMasterChanged?.(room.meta?.masterUid === this.backend.uid);
  }

  setSessionMenuOpen(open) {
    if (!this.ui?.sessionMenu || !this.ui?.menuToggle) return;
    this.ui.sessionMenu.hidden = !open;
    this.ui.menuToggle.setAttribute("aria-expanded", String(Boolean(open)));
    this.ui.menuToggle.classList.toggle("active", Boolean(open));
  }

  setReactionMenuOpen(open) {
    if (!this.ui?.reactionMenu || !this.ui?.openReactions) return;
    this.ui.reactionMenu.hidden = !open;
    this.ui.openReactions.setAttribute("aria-expanded", String(Boolean(open)));
    this.ui.openReactions.classList.toggle("active", Boolean(open));
  }

  closeOnlineMenus() {
    this.setSessionMenuOpen(false);
    this.setReactionMenuOpen(false);
  }

  updateSessionUi() {
    this.syncSpectatorControls();
    if (!this.roomId) {
      this.ui.reactionDock.hidden = true;
      this.closeOnlineMenus();
      if (!this.roomDraft && !this.localMode) this.ui.sessionBar.classList.remove("show");
      return;
    }
    this.roomDraft = false;
    document.body.classList.remove("online-room-draft");
    document.body.classList.remove("online-local-mode");
    this.ui.leaveRoom.textContent = "LEAVE";
    this.ui.sessionBar.classList.add("show");
    this.ui.openLobby.textContent = "ROOMS";
    this.ui.leaveRoom.hidden = false;
    const master = this.room?.meta?.masterUid === this.backend?.uid;
    if (master) this.role = "master";
    this.ui.sessionName.textContent = "";
    this.ui.sessionRole.textContent = "";
    this.ui.sessionPresence.textContent = "";
    this.ui.closeRoom.hidden = !master;
    this.ui.openControl.hidden = !master;
    this.ui.openStatus.hidden = false;
    this.ui.openReactions.hidden = false;
    this.ui.reactionDock.hidden = false;
    document.body.classList.toggle("online-readonly", !master);
    document.body.classList.toggle("online-spectator", this.role === "spectator");
    document.body.classList.toggle("online-team-red", !master && this.role === "player" && this.team === "red");
    document.body.classList.toggle("online-team-blue", !master && this.role === "player" && this.team === "blue");
    this.bridge.setOnlineSession?.({ roomId: this.roomId, role: this.role, team: this.team, memberName: this.memberName, master });
    window.setTimeout(() => this.placeSessionBar(), 0);
  }

  renderConnectionPanel() {
    if (!this.ui?.connectionList) return;
    const rows = buildOnlineConnectionRows(this.room, this.backend?.serverNow?.() || Date.now());
    const onlineCount = rows.filter((row) => row.online).length;
    const onlineNames = rows.filter((row) => row.online).map((row) => row.name);
    this.ui.connectionSummary.textContent = `${onlineCount} ONLINE / ${rows.length} PARTICIPANTS`;
    if (this.ui.sessionPresence && this.roomId) {
      this.ui.sessionPresence.textContent = onlineNames.length ? onlineNames.join(" / ") : "0 ONLINE";
      this.ui.sessionPresence.title = onlineNames.join(" / ");
    }
    this.ui.connectionList.innerHTML = rows.length ? rows.map((row) => {
      const role = row.role === "master" ? "MASTER" : (row.role === "spectator" ? "WATCH" : (row.team ? `${row.team.toUpperCase()} TEAM` : "PLAYER"));
      const age = row.online ? "NOW" : (row.lastSeenMs < 60000 ? `${Math.max(1, Math.ceil(row.lastSeenMs / 1000))} SEC AGO` : `${Math.max(1, Math.ceil(row.lastSeenMs / 60000))} MIN AGO`);
      const safeName = this.bridge.escapeHtml?.(row.name) || row.name;
      const safeUid = this.bridge.escapeHtml?.(row.uid) || row.uid;
      const kickButton = this.isMaster() && row.uid !== this.backend?.uid
        ? `<button type="button" class="online-kick-button" data-online-kick="${safeUid}" title="この参加者を追放" aria-label="${safeName}を追放">KICK</button>`
        : "";
      return `<div class="online-connection-row ${row.online ? "online" : "offline"} ${row.team}">
        <span class="online-connection-light"></span>
        <strong>${safeName}</strong>
        <span class="online-connection-role">${role}</span>
        <time>${age}</time>
        ${kickButton}
      </div>`;
    }).join("") : `<div class="online-empty">参加者情報を取得中です。</div>`;
  }

  renderEmergencyPanel() {
    if (!this.ui?.emergencyPause) return;
    const paused = Boolean(this.room?.game?.emergencyPaused);
    const playable = Boolean(this.room?.game?.gameStarted && this.room?.game?.readyShown && !this.room?.game?.winner);
    this.ui.emergencyPause.disabled = !playable || !this.isMaster();
    this.ui.emergencySkip.disabled = !playable || !this.isMaster();
    this.ui.emergencySync.disabled = !this.isMaster();
    this.ui.emergencyPause.querySelector("b").textContent = paused ? "RESUME" : "PAUSE";
    this.ui.emergencyPause.querySelector("span").textContent = paused ? "試合操作を再開" : "試合操作を一時停止";
    this.ui.emergencyPause.classList.toggle("active", paused);
  }

  async kickParticipant(targetUid) {
    if (!this.isMaster() || !targetUid || targetUid === this.backend?.uid) return false;
    const target = this.room?.participants?.[targetUid];
    if (!target) return false;
    const targetName = normalizeName(target.memberName || target.name || "参加者");
    if (!window.confirm(`${targetName}をこの部屋から追放しますか？`)) return false;
    const now = this.backend.serverNow();
    try {
      const result = await this.backend.transaction(this.roomPath(), (room) => {
        if (!room || room.meta?.masterUid !== this.backend.uid || targetUid === room.meta.masterUid) return undefined;
        const participant = room.participants?.[targetUid];
        if (!participant) return undefined;
        room.kickedUids ||= {};
        room.kickedUids[targetUid] = {
          uid: targetUid,
          name: normalizeName(participant.memberName || participant.name || targetName),
          kickedAt: now,
          kickedBy: this.backend.uid
        };
        delete room.participants[targetUid];
        Object.entries(room.seats || {}).forEach(([seatKey, seat]) => {
          if (seat?.uid === targetUid) delete room.seats[seatKey];
        });
        room.meta.updatedAt = now;
        return room;
      });
      if (!result.committed) return false;
      this.applyRoom(result.value);
      await this.publishLobbySummary(result.value);
      return true;
    } catch (error) {
      this.showError("KICK ERROR", error);
      return false;
    }
  }

  async setEmergencyPause(paused) {
    if (!this.isMaster()) return false;
    this.ui.controlResult.textContent = paused ? "全端末を一時停止しています…" : "全端末を再開しています…";
    const changed = await this.requestAction(
      { type: "emergency-pause", payload: { paused: Boolean(paused) }, masterOnly: true },
      () => this.bridge.setEmergencyPause?.(Boolean(paused))
    );
    this.ui.controlResult.textContent = changed ? (paused ? "試合を一時停止しました。" : "試合を再開しました。") : "操作を同期できませんでした。";
    this.renderEmergencyPanel();
    return changed;
  }

  async skipCurrentPresentation() {
    if (!this.isMaster()) return false;
    this.ui.controlResult.textContent = "演出終了を同期しています…";
    const changed = await this.requestAction(
      { type: "emergency-skip", payload: {}, masterOnly: true },
      () => this.bridge.skipOnlinePresentation?.()
    );
    this.ui.controlResult.textContent = changed ? "現在の演出を終了しました。" : "操作を同期できませんでした。";
    return changed;
  }

  async forceEmergencySync() {
    if (!this.isMaster()) return false;
    this.ui.controlResult.textContent = "現在状態を全端末へ再送しています…";
    const changed = await this.syncCurrentState("emergency-force-sync");
    this.ui.controlResult.textContent = changed ? "全端末へ再同期しました。" : "再同期できませんでした。";
    return changed;
  }

  showReaction(reaction) {
    const type = normalizeOnlineReactionType(reaction?.type);
    const definition = ONLINE_REACTIONS.find((item) => item.id === type);
    if (!definition || !this.ui?.reactionLayer) return;
    const node = document.createElement("div");
    node.className = `online-reaction-burst reaction-${type} ${reaction.team === "blue" ? "blue" : (reaction.team === "red" ? "red" : "")}`;
    const safeName = this.bridge.escapeHtml?.(reaction.actorName || "GUEST") || (reaction.actorName || "GUEST");
    node.innerHTML = `<b>${definition.mark}</b><span>${definition.label}</span><small>${safeName}</small>`;
    node.style.setProperty("--reaction-x", `${10 + Math.round(Math.random() * 80)}%`);
    this.ui.reactionLayer.appendChild(node);
    window.setTimeout(() => node.remove(), 3600);
    this.bridge.onOnlineReaction?.({ ...reaction, type, label: definition.label });
  }

  async sendReaction(value) {
    const type = normalizeOnlineReactionType(value);
    if (!type || !this.roomId || !this.room?.participants?.[this.backend?.uid]) return false;
    const now = this.backend.serverNow();
    if (now - this.lastReactionSentAt < 180) return false;
    this.lastReactionSentAt = now;
    const id = randomId("react");
    const reaction = {
      id,
      type,
      actorUid: this.backend.uid,
      actorName: this.memberName || (this.role === "spectator" ? "観戦" : "参加者"),
      role: this.role || "player",
      team: this.team || "",
      createdAt: now,
      expiresAt: now + REACTION_TTL_MS
    };
    this.seenReactionIds ||= new Set();
    this.seenReactionIds.add(id);
    this.showReaction(reaction);
    try {
      await this.backend.set(this.reactionPath(this.roomId, id), reaction);
      return true;
    } catch (error) {
      this.showError("REACTION ERROR", error);
      return false;
    }
  }

  startReactionSubscription() {
    this.stopReactionSubscription();
    if (!this.roomId) return;
    this.seenReactionIds ||= new Set();
    const roomId = this.roomId;
    let initial = true;
    this.reactionUnsubscribe = this.backend.subscribe(this.reactionPath(roomId), (records) => {
      if (this.roomId !== roomId) return;
      const now = this.backend.serverNow();
      const entries = Object.entries(records || {}).sort(([, a], [, b]) => (Number(a?.createdAt) || 0) - (Number(b?.createdAt) || 0));
      if (initial) {
        entries.forEach(([id]) => this.seenReactionIds.add(id));
        initial = false;
        return;
      }
      entries.forEach(([id, reaction]) => {
        if (this.seenReactionIds.has(id)) return;
        this.seenReactionIds.add(id);
        if ((Number(reaction?.expiresAt) || 0) >= now && normalizeOnlineReactionType(reaction?.type)) this.showReaction(reaction);
      });
      if (this.isMaster()) {
        const expired = entries.filter(([, reaction]) => (Number(reaction?.expiresAt) || 0) < now - 2000);
        if (expired.length) {
          const updates = Object.fromEntries(expired.map(([id]) => [this.reactionPath(roomId, id), null]));
          this.backend.update(updates).catch(() => {});
        }
      }
    });
  }

  stopReactionSubscription() {
    this.reactionUnsubscribe?.();
    this.reactionUnsubscribe = null;
    this.seenReactionIds?.clear?.();
  }

  syncSpectatorControls() {
    const hypeButton = document.getElementById("hypeCenterButton");
    if (!hypeButton) return;
    const spectator = Boolean(this.roomId && this.role === "spectator");
    hypeButton.setAttribute("aria-disabled", spectator ? "true" : "false");
    hypeButton.tabIndex = spectator ? -1 : 0;
  }

  placeSessionBar() {
    if ((!this.roomId && !this.roomDraft && !this.localMode) || !this.ui?.sessionBar) return;
    const setupScreen = document.querySelector("#setupScreen.active");
    const playScreen = document.querySelector("#playScreen.active");
    const target = (playScreen ? document.body : null)
      || setupScreen?.querySelector(this.roomDraft ? ".setup-top-center" : ".setup-top-right")
      || document.body;
    this.ui.sessionBar.classList.toggle("play-floating", Boolean(playScreen));
    if (this.ui.sessionBar.parentElement !== target) target.appendChild(this.ui.sessionBar);
  }

  async leaveRoom(options = {}) {
    if (!this.roomId) return true;
    if (this.leavingRoom) return false;
    this.leavingRoom = true;
    try {
      return await this.leaveRoomInternal(options);
    } finally {
      this.leavingRoom = false;
    }
  }

  async leaveRoomInternal(options = {}) {
    if (!this.roomId) return true;
    const roomId = this.roomId;
    const key = this.seatKey;
    const wasMaster = this.isMaster();
    if (this.statsFlushTimer) {
      window.clearTimeout(this.statsFlushTimer);
      this.statsFlushTimer = 0;
    }
    await this.flushPendingStats({ roomId, scheduleRetry: false }).catch(() => false);
    this.stopHeartbeat();
    const presenceStopped = await this.stopPresenceTracking();
    if (!presenceStopped && !options.remoteClosed) {
      this.startHeartbeat();
      this.startConnectionMonitor();
      this.showError("LEAVE ERROR", "接続状態の解除に失敗しました。接続を確認して再試行してください。");
      return false;
    }
    if (!options.remoteClosed) {
      let result = null;
      try {
        result = await this.backend.transaction(this.roomPath(roomId), (room) => {
          if (!room) return room;
          if (wasMaster) {
            const replacement = Object.values(room.participants || {})
              .filter((participant) => participant?.uid !== this.backend.uid && participant?.online && participant.role !== "spectator")
              .sort((a, b) => (Number(a.joinedAt) || 0) - (Number(b.joinedAt) || 0))[0];
            if (replacement) {
              delete room.participants[this.backend.uid];
              if (key && room.seats?.[key]?.uid === this.backend.uid) delete room.seats[key];
              room.meta.masterUid = replacement.uid;
              replacement.role = "master";
            } else {
              return null;
            }
          } else {
            if (room.participants) delete room.participants[this.backend.uid];
            if (key && room.seats?.[key]?.uid === this.backend.uid) delete room.seats[key];
          }
          room.meta.updatedAt = this.backend.serverNow();
          return room;
        });
      } catch (error) {
        this.startHeartbeat();
        this.startConnectionMonitor();
        this.showError("LEAVE ERROR", error);
        return false;
      }
      if (!result?.committed) {
        this.startHeartbeat();
        this.startConnectionMonitor();
        this.showError("LEAVE ERROR", "退出処理が競合しました。もう一度お試しください。");
        return false;
      }
      if (!result.value || result.value.meta?.masterUid === this.backend.uid) {
        try {
          await this.publishLobbySummary(result.value, roomId);
        } catch (error) {
          if (result.value) {
            console.warn("Lobby summary could not be updated after leave", error);
          }
        }
      }
    }
    await this.clearStatsWriter(roomId);
    this.roomUnsubscribe?.();
    this.roomUnsubscribe = null;
    this.stopReactionSubscription();
    if (!options.preserveReclaimToken) this.clearSeatReclaimToken(roomId, key);
    this.roomId = "";
    this.room = null;
    this.lastAppliedSetupSignature = "";
    this.lastAppliedGameSignature = "";
    this.role = "";
    this.team = "";
    this.memberName = "";
    this.seatKey = "";
    sessionStorage.removeItem("teamBingo.onlineSession.v1");
    this.stopHeartbeat();
    if (this.masterHandoverTimer) window.clearTimeout(this.masterHandoverTimer);
    this.masterHandoverTimer = 0;
    if (this.membershipLossTimer) window.clearTimeout(this.membershipLossTimer);
    this.membershipLossTimer = 0;
    this.updateSessionUi();
    document.body.classList.remove("online-readonly", "online-spectator", "online-team-red", "online-team-blue");
    this.bridge.onRoomLeft?.();
    if (!options.switching) this.showLobby();
    return true;
  }

  async closeRoom() {
    if (!this.isMaster() || !this.roomId) return false;
    const roomId = this.roomId;
    const latestRoom = await this.backend.get(this.roomPath(roomId)).catch(() => null);
    if (latestRoom?.meta?.masterUid === this.backend.uid) {
      this.room = latestRoom;
      await this.recoverRoomStats(latestRoom).catch((error) => console.warn("Room stats recovery before close failed", error));
      await this.flushPendingStats({ roomId, scheduleRetry: false }).catch((error) => console.warn("Pending stats flush before close failed", error));
    }
    this.stopHeartbeat();
    const presenceStopped = await this.stopPresenceTracking();
    if (!presenceStopped) {
      this.startHeartbeat();
      this.startConnectionMonitor();
      this.showError("ROOM CLOSE ERROR", "接続状態の解除に失敗しました。接続を確認して再試行してください。");
      return false;
    }
    try {
      await this.backend.set(this.reactionPath(roomId), null).catch(() => {});
      await this.backend.update({
        [this.roomPath(roomId)]: null,
        [this.lobbyPath(roomId)]: null
      });
    } catch (error) {
      this.startHeartbeat();
      this.startConnectionMonitor();
      this.showError("ROOM CLOSE ERROR", error);
      return false;
    }
    await this.leaveRoom({ remoteClosed: true });
    return true;
  }

  startHeartbeat() {
    this.stopHeartbeat();
    const tick = async () => {
      if (!this.roomId || !this.backend) return;
      const roomId = this.roomId;
      const seatKey = this.seatKey;
      const now = this.backend.serverNow();
      let result = null;
      try {
        result = await this.backend.transaction(this.roomPath(roomId), (room) => {
          if (!this.hasAuthoritativeMembership(room, seatKey)) return undefined;
          const participant = room.participants[this.backend.uid];
          participant.online = true;
          participant.lastSeenAt = now;
          participant.disconnectedAt = null;
          if (seatKey) {
            room.seats[seatKey].online = true;
            room.seats[seatKey].lastSeenAt = now;
            room.seats[seatKey].disconnectedAt = null;
          }
          if (room.meta?.masterUid === this.backend.uid) room.meta.updatedAt = now;
          return room;
        });
      } catch {
        return;
      }
      if (this.roomId !== roomId) return;
      if (!result?.committed) {
        this.scheduleMembershipLossCheck(roomId);
        return;
      }
      if (result.value?.meta?.masterUid === this.backend.uid) {
        await this.publishLobbySummary(result.value, roomId).catch(() => {});
      }
      this.scheduleStatsFlush(0);
    };
    this.heartbeatTimer = window.setInterval(tick, 30000);
  }

  stopHeartbeat() {
    if (this.heartbeatTimer) window.clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = 0;
  }

  startConnectionMonitor() {
    this.stopConnectionMonitor();
    if (!this.backend?.subscribeConnection) {
      this.refreshPresence().catch(() => {});
      return;
    }
    this.connectionUnsubscribe = this.backend.subscribeConnection((connected) => {
      if (connected && this.roomId) this.refreshPresence().catch(() => {});
    });
  }

  stopConnectionMonitor() {
    this.connectionUnsubscribe?.();
    this.connectionUnsubscribe = null;
  }

  async stopPresenceTracking() {
    this.stopConnectionMonitor();
    const pending = this.presenceRefreshPromise;
    if (pending) await pending.catch(() => {});
    const cleared = await this.backend?.clearPresenceDisconnect?.();
    return cleared !== false;
  }

  async refreshPresence() {
    if (!this.roomId || !this.backend) return false;
    if (this.presenceRefreshPromise) return this.presenceRefreshPromise;
    const roomId = this.roomId;
    const seatKey = this.seatKey;
    this.presenceRefreshPromise = (async () => {
      const participantPath = this.roomPath(roomId, `participants/${this.backend.uid}`);
      const seatPath = seatKey ? this.roomPath(roomId, `seats/${seatKey}`) : "";
      await this.backend.setPresenceDisconnect?.(participantPath, seatPath);
      if (this.roomId !== roomId) return false;
      const now = this.backend.serverNow();
      const result = await this.backend.transaction(this.roomPath(roomId), (room) => {
        if (!room?.meta || !this.hasAuthoritativeMembership(room, seatKey)) return undefined;
        const participant = room.participants[this.backend.uid];
        participant.online = true;
        participant.lastSeenAt = now;
        participant.disconnectedAt = null;
        if (seatKey && room.seats?.[seatKey]?.uid === this.backend.uid) {
          room.seats[seatKey].online = true;
          room.seats[seatKey].lastSeenAt = now;
          room.seats[seatKey].disconnectedAt = null;
        }
        if (room.meta.masterUid === this.backend.uid) room.meta.updatedAt = now;
        return room;
      });
      if (!result.committed || this.roomId !== roomId) {
        if (this.roomId === roomId) this.scheduleMembershipLossCheck(roomId);
        return false;
      }
      this.room = result.value;
      if (result.value?.meta?.masterUid === this.backend.uid) {
        await this.publishLobbySummary(result.value, roomId).catch(() => {});
      }
      this.scheduleStatsFlush(0);
      return true;
    })();
    try {
      return await this.presenceRefreshPromise;
    } finally {
      this.presenceRefreshPromise = null;
    }
  }

  scheduleMasterHandover(room) {
    if (this.masterHandoverTimer) window.clearTimeout(this.masterHandoverTimer);
    this.masterHandoverTimer = 0;
    if (!room || room.meta?.masterUid === this.backend?.uid) return;
    const master = room.participants?.[room.meta?.masterUid];
    if (!master || master.online !== false) return;
    const disconnectedAt = Number(master.disconnectedAt) || this.backend.serverNow();
    const grace = Math.max(5, Number(this.config.masterHandoverSeconds) || 30) * 1000;
    const delay = Math.max(100, disconnectedAt + grace - this.backend.serverNow());
    this.masterHandoverTimer = window.setTimeout(() => this.tryMasterHandover(), delay);
  }

  async tryMasterHandover() {
    this.masterHandoverTimer = 0;
    if (!this.roomId || this.role === "spectator") return;
    const now = this.backend.serverNow();
    const grace = Math.max(5, Number(this.config.masterHandoverSeconds) || 30) * 1000;
    const result = await this.backend.transaction(this.roomPath(), (room) => {
      if (!room?.meta?.masterUid) return room;
      const master = room.participants?.[room.meta.masterUid];
      if (!master || master.online !== false || now - (Number(master.disconnectedAt) || now) < grace) return room;
      const replacement = Object.values(room.participants || {})
        .filter((participant) => participant?.online && participant.role !== "spectator")
        .sort((a, b) => (Number(a.joinedAt) || 0) - (Number(b.joinedAt) || 0))[0];
      if (!replacement) return room;
      if (master.role === "master") master.role = master.team || master.memberName ? "player" : "spectator";
      replacement.role = "master";
      room.meta.masterUid = replacement.uid;
      room.meta.updatedAt = now;
      return room;
    }).catch(() => null);
    if (result?.committed && result.value) await this.publishLobbySummary(result.value).catch(() => {});
  }

  isOnline() { return Boolean(this.enabled && this.backend && this.roomId); }
  getTerritoryState() { return clone(this.territoryState); }

  getCityState() { return clone(this.cityState); }
  getTowerState() { return clone(this.towerState); }
  getLifeBoardState() { return clone(this.lifeBoardState); }
  getGlobalStats() { return clone(this.globalStatsSnapshot); }
  getPreviousTerritoryState() { return clone(this.previousTerritoryState); }
  getTerritoryArchive() { return clone(this.territoryArchive); }

  openTerritoryWindow() {
    if (typeof this.bridge.openTerritoryWindow === "function") {
      this.bridge.openTerritoryWindow();
      return;
    }
    this.bridge.openTerritoryMode?.(this.territoryState);
  }

  openCityWindow() {
    if (typeof this.bridge.openCityWindow === "function") {
      this.hideLobby();
      this.bridge.openCityWindow();
      window.setTimeout(() => {
        if (!this.roomId && !this.localMode && !this.roomDraft) this.showLobby();
      }, 200);
      return true;
    }
    return false;
  }

  openTowerMode() {
    if (typeof this.bridge.openTowerWindow === "function") {
      this.bridge.openTowerWindow();
      return true;
    }
    this.bridge.openTowerMode?.(this.towerState);
    return true;
  }

  openLifeWindow() {
    if (typeof this.bridge.openLifeWindow === "function") {
      this.bridge.openLifeWindow();
      return true;
    }
    const url = new URL(window.location.href);
    const onlineMock = url.searchParams.get("onlineMock");
    url.search = "";
    url.searchParams.set("life", "1");
    if (onlineMock === "1") url.searchParams.set("onlineMock", "1");
    window.open(url.href, "_blank", "noopener");
    return true;
  }
  isApplyingRemote() { return this.applyingRemote; }
  isBusy() { return Boolean(this.busy); }
  isMaster() { return Boolean(this.roomId && this.room?.meta?.masterUid === this.backend?.uid); }
  canEditSetup() { return !this.isOnline() || this.isMaster(); }
  currentParticipant(room = this.room) {
    return room?.participants?.[this.backend?.uid] || null;
  }
  canEditTeam(team) {
    if (!this.isOnline() || this.isMaster()) return true;
    const participant = this.currentParticipant();
    return participant?.role === "player" && participant.team === team;
  }
  canOperatePlayer(team, memberName) {
    if (!this.isOnline() || this.isMaster()) return true;
    const participant = this.currentParticipant();
    return Boolean(
      participant?.role === "player" &&
      participant.team === team &&
      playerKey(participant.memberName || participant.name) === playerKey(memberName)
    );
  }
  currentMemberName() {
    const participant = this.currentParticipant();
    return participant?.memberName || participant?.name || this.memberName;
  }

  async publishSetup(setup) {
    if (!this.isOnline() || !this.isMaster() || this.busy) return;
    const now = this.backend.serverNow();
    const result = await this.backend.transaction(this.roomPath(), (room) => {
      if (!room || room.meta?.masterUid !== this.backend.uid || room.game?.gameStarted) return undefined;
      room.setup = clone(setup);
      room.meta.updatedAt = now;
      if (!room.meta.customTitle) {
        room.meta.title = setup.redMembers?.[0] ? `${setup.redMembers[0]}たちの部屋` : room.meta.title;
      }
      return room;
    });
    if (result.committed) {
      await this.publishLobbySummary(result.value);
    }
  }

  async requestAction(action, localMutator) {
    if (!this.isOnline() || this.applyingRemote) return localMutator();
    if (this.busy) {
      if (action?.type === "toggle-cell" || action?.type === "toggle-cell-player") {
        return this.queueCellAction(action, localMutator);
      }
      return false;
    }
    if (this.role === "spectator") {
      this.bridge.showOnlineMessage?.("WATCH ONLY", "観戦者はゲーム操作を送信できません。");
      return false;
    }
    const team = action?.payload?.team || "";
    if (team && !this.canEditTeam(team)) {
      this.bridge.showOnlineMessage?.("READ ONLY", "自分のチームのカードだけ操作できます。");
      return false;
    }
    if (action?.masterOnly && !this.isMaster()) {
      this.bridge.showOnlineMessage?.("MASTER ONLY", "この操作はルームマスターのみ使用できます。");
      return false;
    }
    const actionId = randomId("action");
    let rollbackGame = null;
    let rollbackStats = null;
    let appliedLocalMutation = false;
    this.setBusy(true);
    try {
      const acquired = await this.acquireActionLock(actionId);
      if (!acquired) throw new Error("ほかの操作を同期中です。少し待ってもう一度押してください。");
      const remoteRoom = await this.backend.get(this.roomPath());
      if (!remoteRoom) throw new Error("部屋が見つかりません");
      if (!this.canPerformAuthoritativeAction(remoteRoom, action)) {
        if (remoteRoom.game?.pendingSkill && this.hasAuthoritativeMembership(remoteRoom) &&
          (action.type === "activate-skill" || action.type === "toggle-cell" || action.type === "toggle-cell-player")) {
          this.applyRoom(remoteRoom);
          this.bridge.showOnlineMessage?.("SKILL TARGET SELECT", "対象マスの選択が終わってから操作してください。");
          return false;
        }
        throw new Error("参加権限が更新されました。最新のルーム状態へ戻します。");
      }
      if (
        (action.type === "toggle-cell" || action.type === "toggle-cell-player") &&
        typeof action.payload?.expectedMarked === "boolean"
      ) {
        const remoteMarked = Boolean(remoteRoom.game?.[action.payload.team]?.marked?.[Number(action.payload.index)]);
        if (remoteMarked !== action.payload.expectedMarked) {
          throw new Error("同じマスが先に更新されたため、2件目の操作を取り消しました。");
        }
      }
      this.applyingRemote = true;
      try {
        if (remoteRoom.setup) this.bridge.applyOnlineSetupSnapshot?.(remoteRoom.setup, { silent: true });
        if (remoteRoom.game) this.bridge.applyOnlineGameSnapshot?.(remoteRoom.game, { silent: true });
      } finally {
        this.applyingRemote = false;
      }
      const beforeGame = clone(remoteRoom.game || this.bridge.getOnlineGameSnapshot?.());
      const beforeStats = clone(this.bridge.getOnlineStatsSnapshot?.() || this.globalStatsSnapshot || {});
      const statsOccurredAt = this.backend.serverNow();
      rollbackGame = beforeGame;
      rollbackStats = beforeStats;
      this.bridge.beginOnlineEventCapture?.(action);
      let presentation = null;
      try {
        appliedLocalMutation = true;
        let localResult = localMutator();
        if (localResult && typeof localResult.then === "function") localResult = await localResult;
        if ((action.type === "activate-skill" || action.type === "apply-skill-target") && localResult === false) return false;
      } finally {
        presentation = this.bridge.endOnlineEventCapture?.() || null;
      }
      if (presentation) action.presentation = presentation;
      const afterGame = clone(this.bridge.getOnlineGameSnapshot?.());
      const afterStats = clone(this.bridge.getOnlineStatsSnapshot?.() || {});
      const event = this.bridge.createOnlineEvent?.(action, beforeGame, afterGame) || { type: action.type, payload: action.payload || {} };
      const statsDelta = createStatsDelta(beforeStats, afterStats);
      if (hasStatsDelta(statsDelta)) {
        event.statsDelta = clone(statsDelta);
        event.statsOccurredAt = statsOccurredAt;
      }
      const committed = await this.commitAction(actionId, action, afterGame, event, remoteRoom.meta?.revision || 0);
      if (!committed) throw new Error("操作が競合したため最新状態に戻しました");
      this.localActionIds.add(actionId);
      await this.commitOrQueueStatsDelta(actionId, statsDelta, this.roomId, statsOccurredAt);
      return true;
    } catch (error) {
      console.error(error);
      const current = await this.backend.get(this.roomPath()).catch(() => null);
      if (appliedLocalMutation) this.bridge.discardOnlineActionPresentation?.();
      if (current) {
        this.applyRoom(current, { initial: true });
      } else if (rollbackGame || rollbackStats) {
        this.applyingRemote = true;
        try {
          if (rollbackGame) this.bridge.applyOnlineGameSnapshot?.(rollbackGame, { silent: true, rollback: true });
          if (rollbackStats) this.bridge.applyOnlineStatsSnapshot?.(rollbackStats);
        } finally {
          this.applyingRemote = false;
        }
      }
      this.showError("SYNC RETRY", error);
      return false;
    } finally {
      await this.releaseActionLock(actionId).catch(() => {});
      this.setBusy(false);
      if (this.pendingRoom) {
        const pending = this.pendingRoom;
        this.pendingRoom = null;
        this.applyRoom(pending);
        this.syncLobbyFromMasterRoom(pending);
      }
    }
  }

  queueCellAction(action, localMutator) {
    if (!(this.pendingCellActions instanceof Map)) this.pendingCellActions = new Map();
    const payload = action?.payload || {};
    const key = `${payload.team || ""}:${Number(payload.index)}:${payload.openerName || ""}`;
    if (this.pendingCellActions.has(key)) return this.pendingCellActions.get(key);
    const queued = new Promise((resolve) => {
      const startedAt = Date.now();
      const runWhenReady = () => {
        if (!this.isOnline()) {
          resolve(false);
          return;
        }
        if (!this.busy) {
          Promise.resolve(this.requestAction(action, localMutator)).then(resolve, () => resolve(false));
          return;
        }
        if (Date.now() - startedAt >= 8000) {
          resolve(false);
          return;
        }
        window.setTimeout(runWhenReady, 60);
      };
      window.setTimeout(runWhenReady, 30);
    }).finally(() => this.pendingCellActions.delete(key));
    this.pendingCellActions.set(key, queued);
    return queued;
  }

  async acquireActionLock(actionId) {
    const expiresAt = this.backend.serverNow() + Math.max(10, Number(this.config.actionLockSeconds) || 45) * 1000;
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const result = await this.backend.transaction(this.roomPath(this.roomId, "lock"), (lock) => {
        const now = this.backend.serverNow();
        if (lock && lock.expiresAt > now && lock.uid !== this.backend.uid) return undefined;
        return { actionId, uid: this.backend.uid, expiresAt };
      });
      if (result.committed && result.value?.actionId === actionId) return true;
      await new Promise((resolve) => window.setTimeout(resolve, 120 + attempt * 35));
    }
    return false;
  }

  async releaseActionLock(actionId) {
    if (!this.roomId || !actionId) return;
    await this.backend.transaction(this.roomPath(this.roomId, "lock"), (lock) => {
      if (lock?.actionId === actionId && lock?.uid === this.backend.uid) return null;
      return lock;
    });
  }

  async commitAction(actionId, action, game, event, baseRevision) {
    const now = this.backend.serverNow();
    const result = await this.backend.transaction(this.roomPath(), (room) => {
      if (!room || room.meta?.active === false) return undefined;
      if (room.processedActions?.[actionId]) return room;
      if (room.lock?.actionId !== actionId || room.lock?.uid !== this.backend.uid) return undefined;
      if ((Number(room.meta?.revision) || 0) !== (Number(baseRevision) || 0)) return undefined;
      if (action?.type === "apply-skill-target" && !this.canPerformAuthoritativeAction(room, action)) return undefined;
      const sequence = (Number(room.meta.eventSeq) || 0) + 1;
      room.game = clone(game);
      if (action?.type === "start-game") remapOnlineRoomTeams(room, game);
      room.meta.revision = (Number(room.meta.revision) || 0) + 1;
      room.meta.eventSeq = sequence;
      room.meta.phase = roomStatusFromGame(game);
      room.meta.updatedAt = now;
      room.events ||= {};
      room.events[sequence] = {
        ...clone(event),
        actionId,
        actorUid: this.backend.uid,
        actorName: this.memberName || "MASTER",
        createdAt: now
      };
      room.events = trimObjectByNumericKey(room.events, ROOM_EVENT_HISTORY_LIMIT);
      room.processedActions ||= {};
      room.processedActions[actionId] = now;
      const processedEntries = Object.entries(room.processedActions).sort(([, a], [, b]) => Number(b) - Number(a)).slice(0, ROOM_ACTION_HISTORY_LIMIT);
      room.processedActions = Object.fromEntries(processedEntries);
      if (game?.winner) room.lastVictory = clone(event?.victory || room.lastVictory || null);
      room.lock = null;
      return room;
    });
    if (result.committed) {
      this.room = result.value;
      await this.publishLobbySummary(result.value);
    }
    return result.committed;
  }

  async syncCurrentState(reason = "state-sync") {
    if (!this.isOnline() || (!this.isMaster() && this.role !== "player") || this.applyingRemote || this.busy) return false;
    const actionId = randomId("sync");
    const expectedRevision = Number(this.room?.meta?.revision) || 0;
    this.setBusy(true);
    try {
      const localGame = clone(this.bridge.getOnlineGameSnapshot?.());
      const localStats = clone(this.bridge.getOnlineStatsSnapshot?.() || {});
      const statsOccurredAt = this.backend.serverNow();
      const acquired = await this.acquireActionLock(actionId);
      if (!acquired) return false;
      const remoteRoom = await this.backend.get(this.roomPath());
      if (!remoteRoom) return false;
      if (!this.hasAuthoritativeMembership(remoteRoom)) {
        this.scheduleMembershipLossCheck(this.roomId);
        return false;
      }
      if ((Number(remoteRoom.meta?.revision) || 0) !== expectedRevision) {
        this.applyRoom(remoteRoom);
        return false;
      }
      const event = this.bridge.createOnlineEvent?.(
        { type: reason, payload: {} },
        remoteRoom.game || null,
        localGame
      ) || { type: reason, payload: {} };
      const beforeStats = clone(this.globalStatsSnapshot || {});
      const statsDelta = createStatsDelta(beforeStats, localStats);
      if (hasStatsDelta(statsDelta)) {
        event.statsDelta = clone(statsDelta);
        event.statsOccurredAt = statsOccurredAt;
      }
      const committed = await this.commitAction(actionId, { type: reason, payload: {} }, localGame, event, remoteRoom.meta?.revision || 0);
      if (!committed) return false;
      this.localActionIds.add(actionId);
      await this.commitOrQueueStatsDelta(actionId, statsDelta, this.roomId, statsOccurredAt);
      return true;
    } finally {
      await this.releaseActionLock(actionId).catch(() => {});
      this.setBusy(false);
      if (this.pendingRoom) {
        const pending = this.pendingRoom;
        this.pendingRoom = null;
        this.applyRoom(pending);
        this.syncLobbyFromMasterRoom(pending);
      }
    }
  }

  subscribeGlobalStats() {
    if (this.statsUnsubscribe) return;
    this.statsUnsubscribe = this.backend.subscribe(this.path("globalStats"), (stats) => {
      const normalized = stats || {};
      this.globalProcessedActions = new Set(Object.keys(normalized.processedActions || {}));
      this.readPendingStats().forEach((item) => {
        if (this.globalProcessedActions.has(item.actionId)) this.removePendingStats(item.actionId);
      });
      this.globalStatsSnapshot = {
        ranking: clone(normalized.ranking || {}),
        playerStats: copyPlayerStats(normalized),
        rankingResetAt: Number(normalized.rankingResetAt) || 0,
        playerStatsResetAt: Number(normalized.playerStatsResetAt) || 0
      };
      this.standaloneStatsBaseline = clone(this.globalStatsSnapshot);
      this.bridge.applyOnlineStatsSnapshot?.(this.globalStatsSnapshot);
      const towerHasPlaceholderParty = TOWER_SYSTEM && Object.values(this.towerState?.players || {}).some((player) => (
        Array.isArray(player?.party) && player.party.length === TOWER_SYSTEM.PARTY_SIZE && player.party.every((member) => member?.nodeId === "egg")
      ));
      if (towerHasPlaceholderParty) this.settleTower(true).catch((error) => console.warn("Tower roster refresh failed", error));
      if (this.ui?.adminPage?.classList?.contains?.("show")) this.renderAdminPlayerCountEditor();
    });
  }

  subscribeTerritory() {
    if (this.territoryUnsubscribe) return;
    this.territoryUnsubscribe = this.backend.subscribe(this.path("frontier/current"), (snapshot) => {
      this.territoryState = snapshot ? clone(snapshot) : null;
      if (snapshot) this.bridge.applyTerritorySnapshot?.(snapshot);
    });
  }

  subscribeTerritoryArchive() {
    if (this.territoryArchiveUnsubscribe) return;
    this.territoryArchiveUnsubscribe = this.backend.subscribe(this.path("frontier/archive"), (archive) => {
      this.territoryArchive = clone(archive || {});
      const latest = Object.values(this.territoryArchive)
        .filter((snapshot) => snapshot?.season?.id)
        .sort((a, b) => {
          const aTime = Number(a.archivedAt) || Number(a.season?.completedAt) || Number(a.season?.endsAt) || 0;
          const bTime = Number(b.archivedAt) || Number(b.season?.completedAt) || Number(b.season?.endsAt) || 0;
          return bTime - aTime;
        })[0] || null;
      this.previousTerritoryState = latest ? clone(latest) : null;
      this.bridge.applyTerritoryPreviousSnapshot?.(this.previousTerritoryState);
      this.bridge.applyTerritoryArchive?.(this.territoryArchive);
    });
  }

  subscribeCity() {
    if (this.cityUnsubscribe || !CITY_SYSTEM) return;
    this.cityUnsubscribe = this.backend.subscribe(this.path("cities/current"), (snapshot) => {
      this.cityState = snapshot ? clone(snapshot) : null;
      if (snapshot) {
        this.bridge.applyCitySnapshot?.(snapshot);
        const needsMigration = Number(snapshot.mapSchema) < Number(CITY_SYSTEM.MAP_SCHEMA)
          || Number(snapshot.terrainRevision) < Number(CITY_SYSTEM.TERRAIN_REVISION)
          || Number(snapshot.featureRevision) < Number(CITY_SYSTEM.FEATURE_REVISION);
        const needsAutoDevelopment = Object.values(snapshot.players || {}).some((city) => (
          city?.autoDevelopment?.enabled !== false
          && Number(city?.resources?.money || 0) > Number(CITY_SYSTEM.AUTO_BUILD_THRESHOLD)
        ));
        if (needsMigration || needsAutoDevelopment) {
          this.settleCityAutoDevelopment().catch((error) => console.warn("City auto development failed", error));
        }
        return;
      }
      this.ensureCityState().catch((error) => console.warn("City initialization failed", error));
    });
  }

  subscribeTower() {
    if (this.towerUnsubscribe || !TOWER_SYSTEM) return;
    this.towerUnsubscribe = this.backend.subscribe(this.path("tower/current"), (snapshot) => {
      this.towerState = snapshot ? clone(snapshot) : null;
      if (snapshot) {
        this.bridge.applyTowerSnapshot?.(snapshot);
        return;
      }
      this.ensureTowerState().catch((error) => console.warn("Tower initialization failed", error));
    });
  }

  subscribeLifeBoard() {
    if (this.lifeBoardUnsubscribe || !LIFE_BOARD_SYSTEM) return;
    this.lifeBoardUnsubscribe = this.backend.subscribe(this.path("life/current"), (snapshot) => {
      this.lifeBoardState = snapshot ? clone(snapshot) : null;
      if (snapshot) {
        this.bridge.applyLifeBoardSnapshot?.(snapshot);
        return;
      }
      this.ensureLifeBoardState().catch((error) => console.warn("Life board initialization failed", error));
    });
  }

  async ensureLifeBoardState() {
    if (!LIFE_BOARD_SYSTEM || !this.backend) return null;
    if (this.lifeBoardInitPromise) return this.lifeBoardInitPromise;
    const now = this.backend.serverNow();
    this.lifeBoardInitPromise = this.backend.transaction(this.path("life/current"), (current) => (
      current ? LIFE_BOARD_SYSTEM.normalizeState(current, now) : LIFE_BOARD_SYSTEM.createInitialState(now)
    )).then((result) => {
      this.lifeBoardState = clone(result.value || null);
      if (this.lifeBoardState) this.bridge.applyLifeBoardSnapshot?.(this.lifeBoardState);
      return this.lifeBoardState;
    }).finally(() => { this.lifeBoardInitPromise = null; });
    return this.lifeBoardInitPromise;
  }

  async awardLifeBoardOpen(payload = {}) {
    if (!LIFE_BOARD_SYSTEM || !this.backend) return { ok: false, error: "人生すごろくサーバーへ接続できません。" };
    const normalized = { ...payload };
    normalized.id ||= LIFE_BOARD_SYSTEM.buildOpenId(normalized);
    if (!normalized.id) return { ok: false, error: "人生すごろくのOPEN IDを作成できません。" };
    let outcome = null;
    const now = this.backend.serverNow();
    const result = await this.backend.transaction(this.path("life/current"), (current) => {
      outcome = LIFE_BOARD_SYSTEM.applyOpenRoll(current, normalized, now);
      if (outcome.duplicate || outcome.ignored || outcome.testMode) return undefined;
      return outcome.applied ? outcome.state : undefined;
    });
    if (outcome?.duplicate) return { ok: true, duplicate: true };
    if (outcome?.ignored) return { ok: true, ignored: true };
    if (outcome?.testMode) return { ok: true, testMode: true };
    if (!result.committed) return { ok: false, error: outcome?.error || "人生すごろくを進められませんでした。" };
    this.lifeBoardState = clone(result.value);
    this.bridge.applyLifeBoardSnapshot?.(this.lifeBoardState);
    return { ok: true, die: outcome.die, landing: clone(outcome.landing), events: clone(outcome.events) };
  }

  async adminResetLifeBoard(target = "all") {
    if (!LIFE_BOARD_SYSTEM || !this.backend || !this.isAdminMode()) return { ok: false, error: "ADMIN ONLY" };
    if (!await this.verifyAdminSession()) return { ok: false, error: "管理者セッションを確認できません。" };
    const now = this.backend.serverNow();
    const result = await this.backend.transaction(this.path("life/current"), (current) => {
      return resetLifeBoardState(current, target, now) || undefined;
    });
    if (!result.committed) return { ok: false, error: "人生データをリセットできませんでした。" };
    this.lifeBoardState = clone(result.value);
    this.bridge.applyLifeBoardSnapshot?.(this.lifeBoardState);
    return { ok: true, state: clone(this.lifeBoardState) };
  }

  async adminImportLifeBoard(value) {
    if (!LIFE_BOARD_SYSTEM || !this.backend || !this.isAdminMode()) return { ok: false, error: "ADMIN ONLY" };
    if (!await this.verifyAdminSession()) return { ok: false, error: "管理者セッションを確認できません。" };
    if (!value || typeof value !== "object" || !value.players || Number(value.version) > LIFE_BOARD_SYSTEM.VERSION) {
      return { ok: false, error: "対応していない人生データです。" };
    }
    const now = this.backend.serverNow();
    const imported = LIFE_BOARD_SYSTEM.normalizeState(value, now);
    imported.revision = Math.max(Number(imported.revision) || 0, Number(this.lifeBoardState?.revision) || 0) + 1;
    imported.updatedAt = now;
    const result = await this.backend.set(this.path("life/current"), imported);
    this.lifeBoardState = clone(result || imported);
    this.bridge.applyLifeBoardSnapshot?.(this.lifeBoardState);
    return { ok: true, state: clone(this.lifeBoardState) };
  }

  async ensureTowerState() {
    if (!TOWER_SYSTEM || !this.backend) return null;
    if (this.towerInitPromise) return this.towerInitPromise;
    const now = this.backend.serverNow();
    this.towerInitPromise = this.backend.transaction(this.path("tower/current"), (current) => (
      Number(current?.version) === Number(TOWER_SYSTEM.VERSION)
        ? TOWER_SYSTEM.normalizeState(current, this.globalStatsSnapshot?.playerStats, now)
        : TOWER_SYSTEM.createInitialState(this.globalStatsSnapshot?.playerStats, now)
    )).then((result) => {
      this.towerState = clone(result.value || null);
      if (this.towerState) this.bridge.applyTowerSnapshot?.(this.towerState);
      return this.towerState;
    }).finally(() => { this.towerInitPromise = null; });
    return this.towerInitPromise;
  }

  async settleTower(force = false) {
    if (!TOWER_SYSTEM || !this.backend) return null;
    if (this.towerSettlePromise) return this.towerSettlePromise;
    const now = this.backend.serverNow();
    this.towerSettlePromise = this.backend.transaction(this.path("tower/current"), (current) => {
      const result = TOWER_SYSTEM.advanceState(current, this.globalStatsSnapshot?.playerStats, now, { maxTicks: 1440 });
      if (!force && current && !result.processed && Number(current.version) === Number(TOWER_SYSTEM.VERSION)) return undefined;
      return result.state;
    }).then((result) => {
      if (result.value) {
        this.towerState = clone(result.value);
        this.bridge.applyTowerSnapshot?.(this.towerState);
      }
      return this.towerState;
    }).finally(() => { this.towerSettlePromise = null; });
    return this.towerSettlePromise;
  }

  async settleCityAutoDevelopment() {
    if (!CITY_SYSTEM || !this.backend) return null;
    if (this.cityAutoDevelopmentPromise) return this.cityAutoDevelopmentPromise;
    const now = this.backend.serverNow();
    this.cityAutoDevelopmentPromise = this.backend.transaction(this.path("cities/current"), (current) => {
      const previousSchema = Number(current?.mapSchema) || 0;
      const previousTerrainRevision = Number(current?.terrainRevision) || 0;
      const previousFeatureRevision = Number(current?.featureRevision) || 0;
      const state = CITY_SYSTEM.normalizeState(current, now);
      let placed = 0;
      Object.values(state.players || {}).forEach((city) => { placed += CITY_SYSTEM.autoDevelopCity(city, now, 12); });
      const alreadyCurrent = previousSchema >= Number(CITY_SYSTEM.MAP_SCHEMA)
        && previousTerrainRevision >= Number(CITY_SYSTEM.TERRAIN_REVISION)
        && previousFeatureRevision >= Number(CITY_SYSTEM.FEATURE_REVISION);
      if (!placed && alreadyCurrent) return undefined;
      state.revision = (Number(state.revision) || 0) + 1;
      state.updatedAt = Number(now);
      return state;
    }).then((result) => {
      if (result.committed && result.value) {
        this.cityState = clone(result.value);
        this.bridge.applyCitySnapshot?.(this.cityState);
      }
      return this.cityState;
    }).finally(() => { this.cityAutoDevelopmentPromise = null; });
    return this.cityAutoDevelopmentPromise;
  }

  async ensureCityState() {
    if (!CITY_SYSTEM || !this.backend) return null;
    if (this.cityInitPromise) return this.cityInitPromise;
    this.cityInitPromise = this.backend.transaction(this.path("cities/current"), (current) => (
      current?.version === CITY_SYSTEM.VERSION ? current : CITY_SYSTEM.createInitialState(this.backend.serverNow())
    )).then((result) => {
      this.cityState = clone(result.value || null);
      if (this.cityState) this.bridge.applyCitySnapshot?.(this.cityState);
      return this.cityState;
    }).finally(() => { this.cityInitPromise = null; });
    return this.cityInitPromise;
  }

  async applyCityCommand(command = {}) {
    if (!CITY_SYSTEM || !this.backend) return { ok: false, error: "都市サーバーへ接続できません。" };
    if (this.roomId) {
      if (this.role === "spectator") return { ok: false, error: "観戦者は都市を編集できません。" };
      const ownPlayerId = CITY_SYSTEM.PLAYERS?.find((player) => playerKey(player.name) === playerKey(this.memberName))?.id || "";
      if (!ownPlayerId || command.playerId !== ownPlayerId) {
        return { ok: false, error: "自分の都市だけ編集できます。" };
      }
    }
    let outcome = null;
    const now = this.backend.serverNow();
    const result = await this.backend.transaction(this.path("cities/current"), (current) => {
      outcome = CITY_SYSTEM.applyCommand(current, command, now);
      if (outcome.duplicate) return undefined;
      return outcome.applied ? outcome.state : undefined;
    });
    if (outcome?.duplicate) return { ok: true, duplicate: true };
    if (!result.committed) return { ok: false, error: outcome?.error || "ほかの都市操作と競合しました。もう一度操作してください。" };
    this.cityState = clone(result.value);
    this.bridge.applyCitySnapshot?.(this.cityState);
    return { ok: true, state: clone(this.cityState) };
  }

  async awardCityMatchRewards(payload = {}) {
    if (!CITY_SYSTEM || !this.backend || !payload?.id) return { ok: false };
    let outcome = null;
    const now = this.backend.serverNow();
    const result = await this.backend.transaction(this.path("cities/current"), (current) => {
      outcome = CITY_SYSTEM.applyMatchReward(current, payload, now);
      if (outcome.duplicate) return undefined;
      return outcome.applied ? outcome.state : undefined;
    });
    if (outcome?.duplicate) return { ok: true, duplicate: true };
    if (outcome?.testMode) return { ok: true, testMode: true };
    if (!result.committed) return { ok: false, error: outcome?.error || "都市報酬を保存できませんでした。" };
    this.cityState = clone(result.value);
    this.bridge.applyCitySnapshot?.(this.cityState);
    return { ok: true, rewards: clone(outcome?.rewards || {}) };
  }

  subscribeWorldTournamentRooms(callback) {
    if (!this.backend || typeof callback !== "function") return () => {};
    return this.backend.subscribe(this.worldTournamentPath(), (snapshot) => {
      callback(Object.values(clone(snapshot || {})).filter((room) => room?.id));
    });
  }

  async mergeWorldTournamentRooms(localRooms = []) {
    if (!this.backend) return [];
    const incoming = (Array.isArray(localRooms) ? localRooms : []).filter((room) => room?.id);
    const result = await this.backend.transaction(this.worldTournamentPath(), (current) => {
      const next = { ...(current || {}) };
      incoming.forEach((room) => {
        const existing = next[room.id];
        const localTime = Date.parse(room.updatedAt || room.createdAt || "") || 0;
        const remoteTime = Date.parse(existing?.updatedAt || existing?.createdAt || "") || 0;
        if (!existing || localTime > remoteTime) next[room.id] = clone(room);
      });
      return next;
    });
    return Object.values(clone(result.value || {})).filter((room) => room?.id);
  }

  async saveWorldTournamentRoom(room) {
    if (!this.backend || !room?.id) return false;
    await this.backend.set(this.worldTournamentPath(room.id), clone(room));
    return true;
  }

  async deleteWorldTournamentRoom(roomId) {
    if (!this.backend || !roomId) return false;
    await this.backend.set(this.worldTournamentPath(roomId), null);
    return true;
  }

  syncStandaloneStats(snapshot) {
    if (!this.enabled || !this.backend || this.isOnline() || this.applyingRemote || !snapshot) return false;
    const before = clone(this.standaloneStatsBaseline || this.globalStatsSnapshot || this.legacyStats || {});
    const after = clone(snapshot);
    const delta = createStatsDelta(before, after);
    this.standaloneStatsBaseline = after;
    if (!hasStatsDelta(delta)) return false;
    const actionId = randomId("standalone-stats");
    this.standaloneStatsSyncPromise = this.commitOrQueueStatsDelta(actionId, delta, "__standalone__", this.backend.serverNow())
      .catch((error) => console.warn("Standalone stats sync failed", error));
    return this.standaloneStatsSyncPromise;
  }

  async recoverRoomStats(room = this.room) {
    if (!this.isOnline() || !this.isMaster() || this.statsRecoveryPromise) return false;
    const roomId = this.roomId;
    const events = Object.entries(room?.events || {})
      .map(([sequence, event]) => ({ ...event, sequence: Number(sequence) || 0 }))
      .filter((event) => event?.actionId && hasStatsDelta(event.statsDelta))
      .sort((a, b) => a.sequence - b.sequence);
    if (!events.length) return false;
    this.statsRecoveryPromise = (async () => {
      let recovered = false;
      for (const event of events) {
        if (this.roomId !== roomId || !this.isMaster() || this.globalProcessedActions.has(event.actionId)) continue;
        let committedStats = null;
        try {
          committedStats = await this.commitStatsDelta(event.actionId, event.statsDelta, event.statsOccurredAt || event.createdAt);
        } catch (error) {
          console.warn("Room stats recovery retry failed", error);
        }
        if (!committedStats) {
          this.queueStatsDelta(event.actionId, roomId, event.statsDelta, event.statsOccurredAt || event.createdAt);
          continue;
        }
        this.globalProcessedActions.add(event.actionId);
        this.removePendingStats(event.actionId);
        this.globalStatsSnapshot = committedStats;
        this.bridge.applyOnlineStatsSnapshot?.(committedStats);
        recovered = true;
      }
      return recovered;
    })();
    try {
      return await this.statsRecoveryPromise;
    } finally {
      this.statsRecoveryPromise = null;
    }
  }

  async commitStatsDelta(actionId, delta, occurredAt = this.backend?.serverNow?.() || Date.now(), writerRoomId = this.roomId) {
    if (!actionId || !delta) return null;
    if (!await this.ensureStatsWriter(writerRoomId)) return null;
    const result = await this.backend.transaction(this.path("globalStats"), (stats) => {
      stats ||= { ranking: {}, playerStats: { players: {}, rivalries: {}, recentMatches: [] }, processedActions: {} };
      stats.processedActions ||= {};
      if (stats.processedActions[actionId]) return stats;
      const effectiveDelta = filterStatsDeltaAfterReset(delta, stats, occurredAt);
      const next = applyStatsDelta(stats, effectiveDelta);
      const updatedAt = this.backend.serverNow();
      next.processedActions[actionId] = updatedAt;
      if (Object.keys(effectiveDelta.ranking || {}).length) next.rankingUpdatedAt = updatedAt;
      next.processedActions = Object.fromEntries(Object.entries(next.processedActions).sort(([, a], [, b]) => Number(b) - Number(a)).slice(0, 500));
      return next;
    });
    if (!result.committed || !result.value) return null;
    return {
      ranking: clone(result.value.ranking || {}),
      playerStats: copyPlayerStats(result.value),
      rankingResetAt: Number(result.value.rankingResetAt) || 0,
      playerStatsResetAt: Number(result.value.playerStatsResetAt) || 0
    };
  }

  async ensureStatsWriter(roomId = this.roomId) {
    if (!roomId || !this.backend?.uid) return false;
    try {
      const writer = {
        uid: this.backend.uid,
        updatedAt: this.backend.serverNow()
      };
      if (roomId === "__standalone__") writer.mode = "standalone";
      else writer.roomId = roomId;
      await this.backend.set(this.path(`statsWriters/${this.backend.uid}`), writer);
      return true;
    } catch {
      return false;
    }
  }

  async clearStatsWriter(roomId = this.roomId) {
    if (!this.backend?.uid) return false;
    try {
      const path = this.path(`statsWriters/${this.backend.uid}`);
      const current = await this.backend.get(path);
      if (!current || (roomId && current.roomId !== roomId)) return true;
      await this.backend.set(path, null);
      return true;
    } catch {
      return false;
    }
  }

  async importLegacyStats() {
    if (!this.isMaster() || !this.legacyStats) return;
    if (localStorage.getItem("teamBingo.onlineStatsImported.v1") === "1") return;
    const adminResult = await this.backend.transaction(this.path("adminUid"), (current) => {
      if (!current || current === this.backend.uid) return this.backend.uid;
      return undefined;
    });
    const adminUid = adminResult.value || await this.backend.get(this.path("adminUid"));
    if (adminUid !== this.backend.uid) return;
    const importKey = playerKey(this.deviceId);
    const existingImport = await this.backend.get(this.path(`legacyImports/${importKey}`));
    if (existingImport) {
      localStorage.setItem("teamBingo.onlineStatsImported.v1", "1");
      return;
    }
    if (!await this.ensureStatsWriter()) return;
    const statsResult = await this.backend.transaction(this.path("globalStats"), (stats) => {
      stats ||= {};
      stats.legacyImports ||= {};
      if (stats.legacyImports[importKey]) return stats;
      const merged = mergeLegacyStats(stats, this.legacyStats);
      merged.legacyImports = { ...(merged.legacyImports || {}), [importKey]: this.backend.serverNow() };
      return merged;
    });
    if (!statsResult.committed) return;
    await this.backend.set(this.path(`legacyImports/${importKey}`), {
      importedAt: this.backend.serverNow(),
      uid: this.backend.uid
    });
    if (statsResult.value?.legacyImports?.[importKey]) {
      localStorage.setItem("teamBingo.onlineStatsImported.v1", "1");
      this.bridge.showOnlineMessage?.("STATS IMPORTED", "この端末の旧戦績をオンライン戦績へ統合しました。");
    }
  }

  isAdminMode() {
    return Boolean(this.adminMode && Number(this.adminExpiresAt) > this.backend.serverNow());
  }

  expireAdminMode(message = "管理者モードの有効期限が切れました。") {
    this.adminMode = false;
    this.adminExpiresAt = 0;
    window.clearTimeout(this.adminExpiryTimer);
    this.adminExpiryTimer = 0;
    if (this.ui?.adminMode) this.ui.adminMode.textContent = "ADMIN";
    this.bridge.onAdminModeChanged?.(false);
    this.hideAdminPage();
    this.showLobby();
    this.renderRooms();
    if (message) this.bridge.showOnlineMessage?.("ADMIN EXPIRED", message);
  }

  async verifyAdminSession() {
    if (!this.isAdminMode()) {
      this.expireAdminMode();
      return false;
    }
    try {
      const adminSession = await this.backend.get(this.path(`adminSessions/${this.backend.uid}`));
      if (
        adminSession?.pinHash === ADMIN_PIN_HASH &&
        Number(adminSession?.expiresAt) > this.backend.serverNow()
      ) return true;
    } catch (error) {
      this.showError("ADMIN VERIFY ERROR", error);
      return false;
    }
    this.expireAdminMode();
    return false;
  }

  async exportCountData() {
    if (!this.enabled || !this.isAdminMode()) return false;
    if (!await this.verifyAdminSession()) return false;
    try {
      const current = await this.backend.get(this.path("globalStats")) || {};
      const local = clone(this.bridge.getOnlineStatsSnapshot?.() || this.legacyStats || {});
      const payload = createCountBackupPayload(current, local, this.legacyStats);
      const rankingEntries = payload.summary.cellRankingEntries;
      const rankingTotal = payload.summary.totalCellOpens;
      const playerCount = payload.summary.players;
      const blob = new Blob([`${JSON.stringify(payload, null, 2)}\n`], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `team-bingo-counts-${nowIso().slice(0, 10)}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      this.ui.adminResult.textContent = `エクスポート完了: マスランキング ${rankingEntries}種 / 合計 ${rankingTotal} OPEN / プレイヤー ${playerCount}人`;
      return true;
    } catch (error) {
      this.ui.adminResult.textContent = `EXPORT ERROR: ${String(error?.message || error)}`;
      return false;
    }
  }

  async importCountData(file) {
    if (!this.enabled || !this.isAdminMode() || !file) return false;
    this.ui.adminExportCounts.disabled = true;
    this.ui.adminImportCounts.disabled = true;
    try {
      if (Number(file.size) > 5 * 1024 * 1024) throw new Error("ファイルサイズは5MB以下にしてください");
      const imported = normalizeCountBackup(JSON.parse(await file.text()));
      const rankingCount = Object.keys(imported.ranking).length;
      const playerCount = Object.keys(imported.playerStats.players || {}).length;
      if (!window.confirm(`現在のカウントデータを上書きします。\nランキング ${rankingCount}件 / プレイヤー ${playerCount}人\n実行しますか？`)) {
        this.ui.adminResult.textContent = "インポートをキャンセルしました。";
        return false;
      }
      if (!await this.verifyAdminSession()) throw new Error("管理者モードの有効期限が切れました");
      const actionId = randomId("stats-import");
      const result = await this.backend.transaction(this.path("globalStats"), (stats) => {
        const next = isPlainObject(stats) ? stats : {};
        const updatedAt = this.backend.serverNow();
        next.ranking = clone(imported.ranking);
        next.rankingUpdatedAt = updatedAt;
        next.rankingResetAt = updatedAt;
        next.playerStats = clone(imported.playerStats);
        next.playerStatsResetAt = updatedAt;
        writeMatchHistory(next, next.playerStats.matchHistory);
        delete next.playerStats.matchHistory;
        next.processedActions ||= {};
        next.processedActions[actionId] = updatedAt;
        next.processedActions = Object.fromEntries(
          Object.entries(next.processedActions).sort(([, a], [, b]) => Number(b) - Number(a)).slice(0, 500)
        );
        return next;
      });
      if (!result.committed) throw new Error("データベースを更新できませんでした");
      this.globalStatsSnapshot = {
        ...clone(imported),
        rankingResetAt: Number(result.value?.rankingResetAt) || 0,
        playerStatsResetAt: Number(result.value?.playerStatsResetAt) || 0
      };
      this.bridge.applyOnlineStatsSnapshot?.(this.globalStatsSnapshot);
      this.ui.adminResult.textContent = `インポート完了: ランキング ${rankingCount}件 / プレイヤー ${playerCount}人`;
      this.bridge.showOnlineMessage?.("COUNT DATA IMPORTED", "ランキングとプレイヤー戦績を復元しました。");
      return true;
    } catch (error) {
      this.ui.adminResult.textContent = `IMPORT ERROR: ${String(error?.message || error)}`;
      return false;
    } finally {
      this.ui.adminImportFile.value = "";
      this.ui.adminExportCounts.disabled = false;
      this.ui.adminImportCounts.disabled = false;
    }
  }

  renderAdminPlayerCountEditor() {
    if (!this.ui?.adminCountPlayer || !this.ui?.adminCountCharacter || !this.ui?.adminCountValue) return;
    const name = ADMIN_COUNT_PLAYERS.includes(this.ui.adminCountPlayer.value)
      ? this.ui.adminCountPlayer.value
      : ADMIN_COUNT_PLAYERS[0];
    const characterId = Math.max(1, Math.min(ADMIN_CHARACTER_COUNT, Number(this.ui.adminCountCharacter.value) || 1));
    const record = this.globalStatsSnapshot?.playerStats?.players?.[playerKey(name)] || {};
    const countDelta = this.getAdminPlayerOpenCountDraft(name, characterId);
    const count = Math.max(0, (Number(record.openedCharacters?.[characterId]) || 0) + countDelta);
    const totalDelta = this.getAdminPlayerOpenCountDraftTotal(name);
    const total = Math.max(0, (Number(record.opens) || 0) + totalDelta);
    this.ui.adminCountPlayer.value = name;
    this.ui.adminCountCharacter.value = String(characterId);
    this.ui.adminCountValue.textContent = `No.${String(characterId).padStart(2, "0")} / ${count} OPEN / TOTAL ${total}${countDelta ? ` / PENDING ${countDelta > 0 ? "+" : ""}${countDelta}` : ""}`;
    if (this.ui.adminCountCharacterGrid) {
      this.ui.adminCountCharacterGrid.innerHTML = Array.from({ length: ADMIN_CHARACTER_COUNT }, (_, index) => {
        const id = index + 1;
        const delta = this.getAdminPlayerOpenCountDraft(name, id);
        const cellCount = Math.max(0, (Number(record.openedCharacters?.[id]) || 0) + delta);
        const image = this.bridge.getCharacterImage?.(id) || `images/characters/${id}.png`;
        return `<button type="button" class="online-admin-character${id === characterId ? " selected" : ""}${cellCount > 0 ? " has-count" : ""}${delta ? " pending" : ""}" data-admin-count-character="${id}" aria-label="No.${id} ${cellCount}回開封${delta ? " 未確定" : ""}">
          <img src="${escapeHtml(image)}" alt="" loading="lazy" />
          <b>${cellCount}${delta ? `<i>${delta > 0 ? "+" : ""}${delta}</i>` : ""}</b>
        </button>`;
      }).join("");
    }
    if (this.ui.adminCountMinus) this.ui.adminCountMinus.disabled = count <= 0;
    const pendingCount = this.adminCountDraft.size;
    const pendingTotal = [...this.adminCountDraft.values()].reduce((sum, entry) => sum + entry.delta, 0);
    if (this.ui.adminCountPending) this.ui.adminCountPending.textContent = pendingCount
      ? `${pendingCount} CHANGES / TOTAL ${pendingTotal > 0 ? "+" : ""}${pendingTotal}`
      : "NO PENDING CHANGES";
    if (this.ui.adminCountCancel) this.ui.adminCountCancel.disabled = pendingCount === 0;
    if (this.ui.adminCountConfirm) {
      this.ui.adminCountConfirm.disabled = pendingCount === 0;
      this.ui.adminCountConfirm.textContent = pendingCount ? `CONFIRM (${pendingCount})` : "CONFIRM";
    }
  }

  adminPlayerOpenCountDraftKey(name, characterId) {
    return `${playerKey(name)}:${characterId}`;
  }

  getAdminPlayerOpenCountDraft(name, characterId) {
    return Number(this.adminCountDraft.get(this.adminPlayerOpenCountDraftKey(name, characterId))?.delta) || 0;
  }

  getAdminPlayerOpenCountDraftTotal(name) {
    const key = playerKey(name);
    return [...this.adminCountDraft.values()].reduce((sum, entry) => entry.playerKey === key ? sum + entry.delta : sum, 0);
  }

  adjustAdminPlayerOpenCount(direction) {
    if (!this.enabled || !this.isAdminMode() || ![-1, 1].includes(Number(direction))) return false;
    const name = normalizeName(this.ui?.adminCountPlayer?.value);
    const characterId = Math.max(1, Math.min(ADMIN_CHARACTER_COUNT, Number(this.ui?.adminCountCharacter?.value) || 0));
    if (!ADMIN_COUNT_PLAYERS.includes(name) || !characterId) return false;
    const delta = Number(direction) < 0 ? -1 : 1;
    const key = this.adminPlayerOpenCountDraftKey(name, characterId);
    const record = this.globalStatsSnapshot?.playerStats?.players?.[playerKey(name)] || {};
    const current = Math.max(0, Number(record.openedCharacters?.[characterId]) || 0);
    const staged = this.getAdminPlayerOpenCountDraft(name, characterId);
    if (current + staged + delta < 0) {
      if (this.ui?.adminResult) this.ui.adminResult.textContent = `${name} / No.${characterId} は 0 OPEN より減らせません。`;
      return false;
    }
    const nextDelta = staged + delta;
    if (nextDelta) this.adminCountDraft.set(key, { playerKey: playerKey(name), name, characterId, delta: nextDelta });
    else this.adminCountDraft.delete(key);
    this.renderAdminPlayerCountEditor();
    if (this.ui?.adminResult) this.ui.adminResult.textContent = `${name} / No.${characterId} を ${delta > 0 ? "+1" : "-1"} 仮変更しました。CONFIRMまで保存されません。`;
    return true;
  }

  discardAdminPlayerOpenCountDraft() {
    if (!this.adminCountDraft.size) return false;
    this.adminCountDraft.clear();
    this.renderAdminPlayerCountEditor();
    if (this.ui?.adminResult) this.ui.adminResult.textContent = "未確定の開封数変更を破棄しました。";
    return true;
  }

  async confirmAdminPlayerOpenCounts() {
    if (!this.enabled || !this.isAdminMode() || !this.adminCountDraft.size) return false;
    if (!await this.verifyAdminSession()) return false;
    const changes = [...this.adminCountDraft.values()].map((entry) => ({ ...entry }));
    const actionId = randomId("admin-open-count");
    [this.ui?.adminCountMinus, this.ui?.adminCountPlus, this.ui?.adminCountCancel, this.ui?.adminCountConfirm]
      .filter(Boolean).forEach((button) => { button.disabled = true; });
    try {
      const result = await this.backend.transaction(this.path("globalStats"), (stats) => {
        const next = isPlainObject(stats) ? stats : {};
        next.ranking ||= {};
        next.playerStats ||= { players: {}, rivalries: {}, recentMatches: [] };
        next.playerStats.players ||= {};
        next.playerStats.rivalries ||= {};
        next.playerStats.recentMatches ||= [];
        for (const change of changes) {
          const record = isPlainObject(next.playerStats.players[change.playerKey])
            ? next.playerStats.players[change.playerKey]
            : { name: change.name };
          record.name = change.name;
          record.openedCharacters = normalizeNumberMap(record.openedCharacters);
          const current = Math.max(0, Number(record.openedCharacters[change.characterId]) || 0);
          const updated = current + change.delta;
          if (updated < 0) return undefined;
          if (updated) record.openedCharacters[change.characterId] = updated;
          else delete record.openedCharacters[change.characterId];
          record.opens = Math.max(0, (Number(record.opens) || 0) + change.delta);
          next.playerStats.players[change.playerKey] = record;
        }
        const updatedAt = this.backend.serverNow();
        next.playerStatsUpdatedAt = updatedAt;
        next.processedActions ||= {};
        next.processedActions[actionId] = updatedAt;
        next.processedActions = Object.fromEntries(
          Object.entries(next.processedActions).sort(([, a], [, b]) => Number(b) - Number(a)).slice(0, 500)
        );
        return next;
      });
      if (!result.committed) {
        this.ui.adminResult.textContent = "サーバー側の値が変わったため確定できませんでした。表示を確認して再調整してください。";
        this.renderAdminPlayerCountEditor();
        return false;
      }
      this.globalStatsSnapshot = {
        ranking: clone(result.value?.ranking || {}),
        playerStats: copyPlayerStats(result.value),
        rankingResetAt: Number(result.value?.rankingResetAt) || 0,
        playerStatsResetAt: Number(result.value?.playerStatsResetAt) || 0
      };
      this.standaloneStatsBaseline = clone(this.globalStatsSnapshot);
      this.bridge.applyOnlineStatsSnapshot?.(this.globalStatsSnapshot);
      this.adminCountDraft.clear();
      this.renderAdminPlayerCountEditor();
      const totalDelta = changes.reduce((sum, change) => sum + change.delta, 0);
      this.ui.adminResult.textContent = `${changes.length}件の開封数変更を確定しました。TOTAL OPEN ${totalDelta > 0 ? "+" : ""}${totalDelta}。`;
      return true;
    } catch (error) {
      this.ui.adminResult.textContent = `COUNT EDIT ERROR: ${String(error?.message || error)}`;
      return false;
    } finally {
      this.renderAdminPlayerCountEditor();
    }
  }

  async resetGlobalStats(kind) {
    if (!this.enabled) return false;
    if (!this.isAdminMode()) {
      this.bridge.showOnlineMessage?.("ADMIN ONLY", "ランキングと戦績のリセットは管理者のみ実行できます。");
      return false;
    }
    if (!["ranking", "playerStats"].includes(kind)) return false;
    if (!await this.verifyAdminSession()) return false;
    const actionId = randomId("stats-reset");
    const result = await this.backend.transaction(this.path("globalStats"), (stats) => {
      stats ||= { ranking: {}, playerStats: { players: {}, rivalries: {}, recentMatches: [] }, processedActions: {} };
      const updatedAt = this.backend.serverNow();
      if (kind === "ranking") {
        stats.ranking = {};
        stats.rankingUpdatedAt = updatedAt;
        stats.rankingResetAt = updatedAt;
      }
      if (kind === "playerStats") {
        stats.playerStats = { players: {}, rivalries: {}, recentMatches: [] };
        stats.playerStatsResetAt = updatedAt;
        writeMatchHistory(stats);
      }
      stats.processedActions ||= {};
      stats.processedActions[actionId] = updatedAt;
      stats.processedActions = Object.fromEntries(
        Object.entries(stats.processedActions).sort(([, a], [, b]) => Number(b) - Number(a)).slice(0, 500)
      );
      return stats;
    });
    if (!result.committed) return false;
    this.globalStatsSnapshot = {
      ranking: clone(result.value?.ranking || {}),
      playerStats: copyPlayerStats(result.value),
      rankingResetAt: Number(result.value?.rankingResetAt) || 0,
      playerStatsResetAt: Number(result.value?.playerStatsResetAt) || 0
    };
    this.bridge.applyOnlineStatsSnapshot?.(this.globalStatsSnapshot);
    if (this.ui.adminResult) {
      this.ui.adminResult.textContent = kind === "ranking"
        ? "開封ランキングをリセットしました。"
        : "プレイヤー戦績をリセットしました。";
    }
    this.bridge.showOnlineMessage?.("GLOBAL STATS RESET", kind === "ranking" ? "共通ランキングをリセットしました。" : "共通プレイヤー戦績をリセットしました。");
    return true;
  }

  async resetTerritorySeason() {
    if (!this.enabled || !this.isAdminMode()) return false;
    if (!await this.verifyAdminSession()) return false;
    const initial = this.bridge.createTerritoryInitialState?.();
    if (!initial) {
      if (this.ui.adminResult) this.ui.adminResult.textContent = "六王領土戦の初期化に失敗しました。";
      return false;
    }
    try {
      await this.backend.set(this.path("frontier/current"), initial);
      this.territoryState = clone(initial);
      this.bridge.applyTerritorySnapshot?.(initial);
      if (this.ui.adminResult) this.ui.adminResult.textContent = "六王領土戦の今シーズンを初期化しました。";
      return true;
    } catch (error) {
      if (this.ui.adminResult) this.ui.adminResult.textContent = `六王領土戦 RESET ERROR: ${String(error?.message || error)}`;
      return false;
    }
  }

  async deleteGhostRooms(options = {}) {
    if (!this.backend || this.cleanupInFlight) return 0;
    if (options.requireAdmin) {
      if (!this.isAdminMode()) {
        this.bridge.showOnlineMessage?.("ADMIN ONLY", "GHOST部屋の一括削除は管理者のみ実行できます。");
        return 0;
      }
      if (!await this.verifyAdminSession()) return 0;
    }
    const ghosts = this.getGhostRooms();
    if (!ghosts.length) {
      this.syncAdminGhostControls();
      return 0;
    }
    const updates = {};
    ghosts.forEach(([id]) => {
      updates[this.lobbyPath(id)] = null;
      updates[this.roomPath(id)] = null;
      if (options.requireAdmin) updates[this.reactionPath(id)] = null;
    });
    this.cleanupInFlight = true;
    try {
      await this.backend.update(updates);
      ghosts.forEach(([id]) => { delete this.rooms[id]; });
      this.renderRooms();
      if (options.requireAdmin && this.ui.adminResult) {
        this.ui.adminResult.textContent = `GHOST部屋 ${ghosts.length}件を削除しました。`;
      }
      return ghosts.length;
    } catch (error) {
      if (options.requireAdmin) this.showError("GHOST CLEANUP ERROR", error);
      return 0;
    } finally {
      this.cleanupInFlight = false;
    }
  }

  async cleanupStaleRooms() {
    if (!this.backend || this.busy || this.cleanupInFlight) return;
    await this.deleteGhostRooms({ requireAdmin: false });
    const now = this.backend.serverNow();
    if (now < (Number(this.nextOrphanRoomCleanupAt) || 0)) return;
    this.nextOrphanRoomCleanupAt = now + ORPHAN_ROOM_CLEANUP_INTERVAL;
    await this.deleteOrphanedGhostRooms();
  }

  async deleteOrphanedGhostRooms() {
    if (!this.backend || this.cleanupInFlight) return 0;
    let roomRecords = null;
    try {
      roomRecords = await this.backend.get(this.path("rooms"));
    } catch {
      return 0;
    }
    const now = this.backend.serverNow();
    const inactiveMs = Math.max(1, Number(this.config.roomInactiveMinutes) || 10) * 60000;
    const orphanIds = Object.entries(roomRecords || {})
      .filter(([id, room]) => (
        !this.rooms?.[id] &&
        room?.meta?.active !== false &&
        now - (Number(room?.meta?.updatedAt) || 0) > inactiveMs
      ))
      .map(([id]) => id);
    if (!orphanIds.length) return 0;
    const updates = {};
    orphanIds.forEach((id) => {
      updates[this.roomPath(id)] = null;
      updates[this.lobbyPath(id)] = null;
    });
    this.cleanupInFlight = true;
    try {
      await this.backend.update(updates);
      return orphanIds.length;
    } catch {
      return 0;
    } finally {
      this.cleanupInFlight = false;
    }
  }

  startGhostCleanupTimer() {
    window.clearInterval(this.ghostCleanupTimer);
    this.ghostCleanupTimer = window.setInterval(() => {
      this.cleanupStaleRooms().catch(() => {});
    }, 60000);
  }

  setBusy(busy) {
    this.busy = Boolean(busy);
    globalThis.document?.body?.classList?.toggle?.("online-sync-busy", this.busy);
    this.bridge.onOnlineBusyChanged?.(this.busy);
  }
}

export async function initOnlineRoom(bridge) {
  const config = window.TEAM_BINGO_ONLINE_CONFIG || DEFAULT_CONFIG;
  const coordinator = new OnlineCoordinator(bridge, config);
  window.TeamBingoOnline = coordinator;
  await coordinator.init();
  return coordinator;
}
