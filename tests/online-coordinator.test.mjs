import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  applyMockPresenceDisconnect,
  buildOnlineConnectionRows,
  FirebaseBackend,
  MockBackend,
  normalizeOnlineReactionType,
  ONLINE_REACTIONS,
  OnlineCoordinator
} from "../online/online-room.js";

const clone = (value) => value === undefined ? undefined : JSON.parse(JSON.stringify(value));

function getAtPath(source, path) {
  return String(path || "").split("/").filter(Boolean).reduce((value, key) => value?.[key], source);
}

function setAtPath(source, path, value) {
  const keys = String(path || "").split("/").filter(Boolean);
  if (!keys.length) return clone(value);
  let parent = source;
  keys.slice(0, -1).forEach((key) => {
    parent[key] ||= {};
    parent = parent[key];
  });
  if (value === null || value === undefined) delete parent[keys.at(-1)];
  else parent[keys.at(-1)] = clone(value);
  return source;
}

class MemoryBackend {
  constructor(store, uid) {
    this.store = store;
    this.uid = uid;
    this.connectionCallback = null;
    this.presenceArms = [];
    this.presenceClearCount = 0;
  }

  serverNow() {
    return Date.now();
  }

  async get(path) {
    return clone(getAtPath(this.store.value, path));
  }

  async set(path, value) {
    this.store.value = setAtPath(this.store.value, path, value);
    return true;
  }

  async update(updates) {
    Object.entries(updates || {}).forEach(([path, value]) => {
      this.store.value = setAtPath(this.store.value, path, value);
    });
    return true;
  }

  subscribe(path, callback) {
    callback(clone(getAtPath(this.store.value, path)));
    return () => {};
  }

  subscribeConnection(callback) {
    this.connectionCallback = callback;
    return () => {
      if (this.connectionCallback === callback) this.connectionCallback = null;
    };
  }

  async setPresenceDisconnect(participantPath, seatPath = "") {
    this.presenceArms.push({ participantPath, seatPath });
  }

  async clearPresenceDisconnect() {
    this.presenceClearCount += 1;
    return true;
  }

  async transaction(path, updater) {
    if ((Number(this.failTransactions?.[path]) || 0) > 0) {
      this.failTransactions[path] -= 1;
      throw new Error(`transient transaction failure: ${path}`);
    }
    const current = clone(getAtPath(this.store.value, path));
    const next = updater(current);
    if (next === undefined) return { committed: false, value: current };
    this.store.value = setAtPath(this.store.value, path, next);
    return { committed: true, value: clone(next) };
  }
}

function emptyStats() {
  return {
    ranking: {},
    playerStats: { players: {}, rivalries: {}, recentMatches: [] },
    processedActions: {}
  };
}

function createRoom() {
  return {
    meta: {
      id: "ROOM",
      masterUid: "master",
      revision: 0,
      eventSeq: 0,
      active: true,
      phase: "playing",
      updatedAt: Date.now()
    },
    setup: {
      redMembers: ["Master"],
      blueMembers: ["Guest"]
    },
    participants: {
      master: { uid: "master", role: "master", team: "red", memberName: "Master", online: true },
      guest: { uid: "guest", role: "player", team: "blue", memberName: "Guest", online: true }
    },
    game: {
      gameStarted: true,
      inputLocked: false,
      winner: null,
      red: { marked: [false, false] },
      blue: { marked: [false, false] }
    },
    events: {},
    processedActions: {}
  };
}

function createCoordinator(store, uid, role, team) {
  const coordinator = Object.create(OnlineCoordinator.prototype);
  const backend = new MemoryBackend(store, uid);
  const local = {
    game: clone(store.value.teamBingoV1.rooms.ROOM.game),
    stats: emptyStats()
  };
  coordinator.enabled = true;
  coordinator.backend = backend;
  coordinator.config = { databaseRoot: "teamBingoV1", actionLockSeconds: 1 };
  coordinator.root = "teamBingoV1";
  coordinator.roomId = "ROOM";
  coordinator.room = clone(store.value.teamBingoV1.rooms.ROOM);
  coordinator.role = role;
  coordinator.team = team;
  coordinator.memberName = uid;
  coordinator.applyingRemote = false;
  coordinator.busy = false;
  coordinator.pendingRoom = null;
  coordinator.statsFlushPromise = null;
  coordinator.statsFlushTimer = 0;
  coordinator.statsRecoveryPromise = null;
  coordinator.localActionIds = new Set();
  coordinator.globalStatsSnapshot = emptyStats();
  coordinator.globalProcessedActions = new Set();
  coordinator.lastMasterLobbySyncKey = "";
  coordinator.setBusy = (busy) => { coordinator.busy = Boolean(busy); };
  coordinator.showError = (title, error) => { coordinator.lastError = `${title}: ${error?.message || error}`; };
  coordinator.applyRoom = (room) => { coordinator.room = clone(room); };
  coordinator.createLobbySummary = (room) => ({
    active: room.meta.active,
    phase: room.meta.phase,
    updatedAt: room.meta.updatedAt
  });
  coordinator.bridge = {
    applyOnlineSetupSnapshot() {},
    applyOnlineGameSnapshot(snapshot) { local.game = clone(snapshot); },
    applyOnlineStatsSnapshot(snapshot) { local.stats = clone(snapshot); },
    getOnlineGameSnapshot() { return clone(local.game); },
    getOnlineStatsSnapshot() { return clone(local.stats); },
    createOnlineEvent(action) { return { type: action.type, payload: clone(action.payload || {}), effects: [] }; }
  };
  coordinator.testState = local;
  return coordinator;
}

test("六王領土戦の共有状態を購読して観戦ブリッジへ渡す", () => {
  const store = {
    value: {
      teamBingoV1: {
        rooms: { ROOM: createRoom() },
        frontier: { current: { version: 1, revision: 7, season: { id: "2026-07-20" } } }
      }
    }
  };
  const viewer = createCoordinator(store, "guest", "player", "blue");
  viewer.territoryUnsubscribe = null;
  let received = null;
  viewer.bridge.applyTerritorySnapshot = (snapshot) => { received = clone(snapshot); };

  viewer.subscribeTerritory();

  assert.equal(viewer.territoryState.revision, 7);
  assert.equal(received.season.id, "2026-07-20");
  assert.equal(typeof viewer.territoryUnsubscribe, "function");
});

test("六王領土戦のアーカイブから直近結果と全シーズンを結果画面へ渡す", () => {
  const store = {
    value: {
      teamBingoV1: {
        rooms: { ROOM: createRoom() },
        frontier: {
          archive: {
            "2026-07-06": {
              version: 4,
              archivedAt: 100,
              season: { id: "2026-07-06", endsAt: 100 }
            },
            "2026-07-13": {
              version: 4,
              archivedAt: 200,
              season: { id: "2026-07-13", endsAt: 200 }
            }
          }
        }
      }
    }
  };
  const viewer = createCoordinator(store, "guest", "player", "blue");
  viewer.territoryArchiveUnsubscribe = null;
  let received = null;
  let receivedArchive = null;
  viewer.bridge.applyTerritoryPreviousSnapshot = (snapshot) => { received = clone(snapshot); };
  viewer.bridge.applyTerritoryArchive = (archive) => { receivedArchive = clone(archive); };

  viewer.subscribeTerritoryArchive();

  assert.equal(viewer.previousTerritoryState.season.id, "2026-07-13");
  assert.equal(received.season.id, "2026-07-13");
  assert.deepEqual(Object.keys(viewer.getTerritoryArchive()).sort(), ["2026-07-06", "2026-07-13"]);
  assert.deepEqual(Object.keys(receivedArchive).sort(), ["2026-07-06", "2026-07-13"]);
  assert.equal(typeof viewer.territoryArchiveUnsubscribe, "function");
});

test("世界大会のローカル部屋を共通保存へ統合して端末をまたいで更新・削除できる", async () => {
  const remoteOld = {
    id: "world-1-remote",
    version: 1,
    name: "REMOTE OLD",
    createdAt: "2026-07-29T00:00:00.000Z",
    updatedAt: "2026-07-29T01:00:00.000Z"
  };
  const remoteOnly = {
    id: "world-2-remote",
    version: 1,
    name: "REMOTE ONLY",
    createdAt: "2026-07-29T00:00:00.000Z",
    updatedAt: "2026-07-29T02:00:00.000Z"
  };
  const store = {
    value: {
      teamBingoV1: {
        rooms: { ROOM: createRoom() },
        worldTournaments: {
          rooms: {
            [remoteOld.id]: remoteOld,
            [remoteOnly.id]: remoteOnly
          }
        }
      }
    }
  };
  const coordinator = createCoordinator(store, "master", "master", "red");
  const localNewer = {
    ...remoteOld,
    name: "LOCAL NEWER",
    updatedAt: "2026-07-30T01:00:00.000Z"
  };

  const merged = await coordinator.mergeWorldTournamentRooms([localNewer]);
  assert.equal(merged.length, 2);
  assert.equal(store.value.teamBingoV1.worldTournaments.rooms[remoteOld.id].name, "LOCAL NEWER");
  assert.equal(store.value.teamBingoV1.worldTournaments.rooms[remoteOnly.id].name, "REMOTE ONLY");

  await coordinator.saveWorldTournamentRoom({ ...localNewer, name: "SHARED RESULT" });
  assert.equal(store.value.teamBingoV1.worldTournaments.rooms[remoteOld.id].name, "SHARED RESULT");

  let received = null;
  coordinator.subscribeWorldTournamentRooms((rooms) => { received = rooms; });
  assert.equal(received.length, 2);

  await coordinator.deleteWorldTournamentRoom(remoteOnly.id);
  assert.equal(store.value.teamBingoV1.worldTournaments.rooms[remoteOnly.id], undefined);
});

test("六王領土戦の初期化は有効な管理者セッションだけが実行できる", async () => {
  const expiresAt = Date.now() + 300000;
  const store = {
    value: {
      teamBingoV1: {
        rooms: { ROOM: createRoom() },
        adminSessions: {
          master: {
            pinHash: "6440e6a91202aeddb45b070a80533f65a689c37d0cf1842ab2bd962e33377880",
            expiresAt
          }
        }
      }
    }
  };
  const admin = createCoordinator(store, "master", "master", "red");
  admin.adminMode = true;
  admin.adminExpiresAt = expiresAt;
  admin.territoryState = null;
  admin.ui = { adminResult: { textContent: "" } };
  admin.bridge.createTerritoryInitialState = () => ({
    version: 3,
    revision: 0,
    season: { id: "2026-07-20" }
  });
  admin.bridge.applyTerritorySnapshot = () => {};

  assert.equal(await admin.resetTerritorySeason(), true);
  assert.equal(store.value.teamBingoV1.frontier.current.version, 3);
  assert.match(admin.ui.adminResult.textContent, /初期化/);
});

function createStore() {
  return {
    value: {
      teamBingoV1: {
        rooms: { ROOM: createRoom() },
        lobby: {},
        globalStats: emptyStats()
      }
    }
  };
}

test("mock disconnect marks only the reserved presence records offline", () => {
  const root = {
    rooms: {
      ROOM: {
        participants: { master: { online: true } },
        seats: { red0: { online: true }, blue0: { online: true } }
      }
    }
  };

  const changed = applyMockPresenceDisconnect(root, [
    "rooms/ROOM/participants/master",
    "rooms/ROOM/seats/red0",
    "rooms/ROOM/missing"
  ], 1234);

  assert.deepEqual(changed, ["rooms/ROOM/participants/master", "rooms/ROOM/seats/red0"]);
  assert.deepEqual(root.rooms.ROOM.participants.master, { online: false, disconnectedAt: 1234 });
  assert.deepEqual(root.rooms.ROOM.seats.red0, { online: false, disconnectedAt: 1234 });
  assert.deepEqual(root.rooms.ROOM.seats.blue0, { online: true });
});

test("online busy state notifies the app bridge", () => {
  const coordinator = Object.create(OnlineCoordinator.prototype);
  const changes = [];
  coordinator.bridge = { onOnlineBusyChanged: (busy) => changes.push(busy) };

  coordinator.setBusy(true);
  assert.equal(coordinator.isBusy(), true);
  coordinator.setBusy(false);

  assert.equal(coordinator.isBusy(), false);
  assert.deepEqual(changes, [true, false]);
});

test("a cell click waits for a short in-flight sync instead of being dropped", async () => {
  const store = createStore();
  const guest = createCoordinator(store, "guest", "player", "blue");
  guest.setBusy(true);
  const queued = guest.requestAction(
    { type: "toggle-cell", payload: { team: "blue", index: 0, expectedMarked: false } },
    () => { guest.testState.game.blue.marked[0] = true; }
  );
  setTimeout(() => guest.setBusy(false), 90);
  assert.equal(await queued, true);
  assert.equal(store.value.teamBingoV1.rooms.ROOM.game.blue.marked[0], true);
  assert.equal(guest.pendingCellActions.size, 0);
});

test("online reaction types are a closed allowlist", () => {
  assert.equal(ONLINE_REACTIONS.length, 32);
  assert.equal(new Set(ONLINE_REACTIONS.map(({ id }) => id)).size, 32);
  assert.equal(normalizeOnlineReactionType("HYPE"), "hype");
  assert.equal(normalizeOnlineReactionType("RAMEN"), "ramen");
  assert.equal(normalizeOnlineReactionType("unknown"), "");
});

test("online menus start collapsed and reaction sends keep the palette open", () => {
  const source = readFileSync(new URL("../online/online-room.js", import.meta.url), "utf8");
  const reactionHandler = source.match(/reactionMenu\.addEventListener\("click", \(event\) => \{([\s\S]*?)\n\s*\}\);/);

  assert.match(source, /id="onlineSessionMenu" hidden/);
  assert.match(source, /id="onlineReactionMenu" hidden/);
  assert.ok(reactionHandler, "Reaction click handler was not found");
  assert.match(reactionHandler[1], /this\.sendReaction/);
  assert.doesNotMatch(reactionHandler[1], /setReactionMenuOpen\(false\)|reactionMenu\.hidden\s*=\s*true/);
});

test("connection rows put online participants and the master first", () => {
  const now = 100000;
  const rows = buildOnlineConnectionRows({
    meta: { masterUid: "master" },
    participants: {
      offline: { uid: "offline", role: "player", team: "blue", memberName: "Old", online: false, lastSeenAt: 40000 },
      guest: { uid: "guest", role: "spectator", memberName: "観戦", online: true, lastSeenAt: 99000 },
      master: { uid: "master", role: "master", team: "red", memberName: "Host", online: true, lastSeenAt: 100000 }
    }
  }, now);

  assert.deepEqual(rows.map((row) => row.uid), ["master", "guest", "offline"]);
  assert.equal(rows[0].role, "master");
  assert.equal(rows[2].lastSeenMs, 60000);
});

test("lobby summaries expose the names of participants who are online now", () => {
  const coordinator = Object.create(OnlineCoordinator.prototype);
  coordinator.backend = { serverNow: () => 100000 };
  const room = createRoom();
  room.participants.master.memberName = "JAN";
  room.participants.guest.memberName = "EDA";
  room.participants.offline = { uid: "offline", role: "player", memberName: "Kento", online: false };

  const summary = coordinator.createLobbySummary(room);

  assert.equal(summary.onlineCount, 2);
  assert.deepEqual(summary.onlineMembers, ["EDA", "JAN"]);
});

test("spectators can send allowlisted reactions without mutating the room", async () => {
  const store = createStore();
  store.value.teamBingoV1.rooms.ROOM.participants.guest.role = "spectator";
  store.value.teamBingoV1.rooms.ROOM.participants.guest.team = "";
  const spectator = createCoordinator(store, "guest", "spectator", "");
  spectator.memberName = "観戦";
  spectator.seenReactionIds = new Set();
  spectator.lastReactionSentAt = 0;
  spectator.showReaction = (reaction) => { spectator.lastReaction = clone(reaction); };

  const sent = await spectator.sendReaction("nice");
  const reactions = store.value.teamBingoV1.reactions.ROOM;

  assert.equal(sent, true);
  assert.equal(Object.values(reactions)[0].type, "nice");
  assert.equal(Object.values(reactions)[0].role, "spectator");
  assert.equal(spectator.lastReaction.actorName, "観戦");
  assert.equal(store.value.teamBingoV1.rooms.ROOM.meta.revision, 0);
});

test("unknown reactions are rejected before any database write", async () => {
  const store = createStore();
  const player = createCoordinator(store, "guest", "player", "blue");
  player.seenReactionIds = new Set();
  assert.equal(await player.sendReaction("DROP TABLE"), false);
  assert.equal(store.value.teamBingoV1.reactions, undefined);
});

function prepareJoinCoordinator(store, uid, deviceId) {
  const coordinator = createCoordinator(store, uid, "", "");
  coordinator.deviceId = deviceId;
  coordinator.config.seatHoldSeconds = 60;
  coordinator.ui = { seatDialog: { close() {} } };
  coordinator.hideLobby = () => {};
  coordinator.openSeatDialog = () => {};
  coordinator.setStatus = () => {};
  coordinator.saveSession = () => {};
  coordinator.enterRoom = async (roomId, room) => {
    coordinator.roomId = roomId;
    coordinator.room = clone(room);
  };
  return coordinator;
}

function adjustFixedTestOpen(stats, characterId, delta, name = "ジャン") {
  const key = name.toLocaleLowerCase("ja-JP");
  const record = stats.playerStats.players[key] || { name, opens: 0, openedCharacters: {} };
  record.opens = Math.max(0, (Number(record.opens) || 0) + delta);
  const next = Math.max(0, (Number(record.openedCharacters[characterId]) || 0) + delta);
  if (next) record.openedCharacters[characterId] = next;
  else delete record.openedCharacters[characterId];
  stats.playerStats.players[key] = record;
}

function prepareAdminCoordinator(store, uid = "master") {
  const coordinator = createCoordinator(store, uid, "master", "red");
  coordinator.adminMode = true;
  coordinator.adminExpiresAt = Date.now() + 10 * 60 * 1000;
  coordinator.adminExpiryTimer = 0;
  coordinator.adminCountDraft = new Map();
  coordinator.ui = {
    adminMode: { textContent: "ADMIN ON" },
    adminResult: { textContent: "" },
    adminExportCounts: { disabled: false },
    adminImportCounts: { disabled: false },
    adminImportFile: { value: "" },
    adminCountPlayer: { value: "ジャン" },
    adminCountCharacter: { value: "53" },
    adminCountValue: { textContent: "" },
    adminCountMinus: { disabled: false },
    adminCountPlus: { disabled: false },
    adminCountPending: { textContent: "" },
    adminCountCancel: { disabled: false },
    adminCountConfirm: { disabled: false, textContent: "CONFIRM" }
  };
  coordinator.hideAdminPage = () => {};
  coordinator.showLobby = () => {};
  coordinator.renderRooms = () => {};
  coordinator.bridge.onAdminModeChanged = () => {};
  coordinator.bridge.showOnlineMessage = (title, message) => {
    coordinator.lastAdminMessage = `${title}: ${message}`;
  };
  store.value.teamBingoV1.adminSessions ||= {};
  store.value.teamBingoV1.adminSessions[uid] = {
    pinHash: "6440e6a91202aeddb45b070a80533f65a689c37d0cf1842ab2bd962e33377880",
    expiresAt: coordinator.adminExpiresAt
  };
  return coordinator;
}

globalThis.window ||= { setTimeout, clearTimeout };
globalThis.document ||= { body: { classList: { remove() {} } } };

const sessionValues = new Map();
globalThis.sessionStorage = {
  getItem(key) { return sessionValues.has(key) ? sessionValues.get(key) : null; },
  setItem(key, value) { sessionValues.set(key, String(value)); },
  removeItem(key) { sessionValues.delete(key); },
  clear() { sessionValues.clear(); }
};

const localValues = new Map();
globalThis.localStorage = {
  getItem(key) { return localValues.has(key) ? localValues.get(key) : null; },
  setItem(key, value) { localValues.set(key, String(value)); },
  removeItem(key) { localValues.delete(key); },
  clear() { localValues.clear(); }
};

test("Firebase presence operations are queued and canceled for both participant and seat", async () => {
  const backend = new FirebaseBackend({});
  const operations = [];
  backend.db = {};
  backend.api = {
    serverTimestamp: () => 12345,
    ref: (_database, path) => path,
    onDisconnect(path) {
      const operation = {
        path,
        payload: null,
        canceled: false,
        async update(payload) { this.payload = payload; },
        async cancel() { this.canceled = true; }
      };
      operations.push(operation);
      return operation;
    }
  };

  await backend.setPresenceDisconnect("rooms/ROOM/participants/guest", "rooms/ROOM/seats/blue0");

  assert.equal(operations.length, 2);
  assert.deepEqual(operations[0].payload, { online: false, disconnectedAt: 12345 });
  assert.deepEqual(operations[1].payload, { online: false, disconnectedAt: 12345 });
  assert.equal(backend.disconnectOperations.size, 2);

  const cleared = await backend.clearPresenceDisconnect();

  assert.equal(cleared, true);
  assert.equal(operations.every((operation) => operation.canceled), true);
  assert.equal(backend.disconnectOperations.size, 0);
});

test("a failed Firebase presence cancellation remains queued for retry", async () => {
  const backend = new FirebaseBackend({});
  backend.disconnectOperations.set("participant", { cancel: async () => { throw new Error("offline"); } });

  const cleared = await backend.clearPresenceDisconnect();

  assert.equal(cleared, false);
  assert.equal(backend.disconnectOperations.has("participant"), true);
});

test("mock subscriptions ignore unrelated database paths", async () => {
  localStorage.clear();
  const previousLocation = globalThis.location;
  const previousBroadcastChannel = globalThis.BroadcastChannel;
  const previousAddEventListener = window.addEventListener;
  globalThis.location = { search: "?onlineMockUser=path-test" };
  globalThis.BroadcastChannel = undefined;
  window.addEventListener = () => {};
  try {
    const backend = new MockBackend({});
    let roomUpdates = 0;
    let lobbyUpdates = 0;
    backend.subscribe("rooms/ROOM", () => { roomUpdates += 1; });
    backend.subscribe("lobby/ROOM", () => { lobbyUpdates += 1; });

    await backend.set("lobby/ROOM", { onlineCount: 1 });
    assert.equal(roomUpdates, 1);
    assert.equal(lobbyUpdates, 2);

    await backend.set("rooms/ROOM", { game: { gameStarted: true } });
    assert.equal(roomUpdates, 2);
    assert.equal(lobbyUpdates, 2);
  } finally {
    globalThis.location = previousLocation;
    globalThis.BroadcastChannel = previousBroadcastChannel;
    window.addEventListener = previousAddEventListener;
    localStorage.clear();
  }
});

test("mock subscriptions fall back to storage updates even when BroadcastChannel exists", () => {
  localStorage.clear();
  const previousLocation = globalThis.location;
  const previousBroadcastChannel = globalThis.BroadcastChannel;
  const previousAddEventListener = window.addEventListener;
  const listeners = new Map();
  globalThis.location = { search: "?onlineMockUser=storage-fallback" };
  globalThis.BroadcastChannel = class {
    addEventListener() {}
    postMessage() {}
  };
  window.addEventListener = (type, callback) => listeners.set(type, callback);
  try {
    const backend = new MockBackend({});
    let roomUpdates = 0;
    backend.subscribe("rooms/ROOM", () => { roomUpdates += 1; });

    listeners.get("storage")?.({ key: "teamBingo.online.mock.v1" });

    assert.equal(roomUpdates, 2);
  } finally {
    globalThis.location = previousLocation;
    globalThis.BroadcastChannel = previousBroadcastChannel;
    window.addEventListener = previousAddEventListener;
    localStorage.clear();
  }
});

test("a delayed lobby summary cannot overwrite a newer room status", async () => {
  const store = createStore();
  const master = createCoordinator(store, "master", "master", "red");
  master.createLobbySummary = OnlineCoordinator.prototype.createLobbySummary.bind(master);
  const newerRoom = createRoom();
  newerRoom.meta.updatedAt = 200;
  newerRoom.meta.revision = 2;
  newerRoom.meta.eventSeq = 2;
  newerRoom.meta.phase = "finished";
  newerRoom.game.winner = "red";
  store.value.teamBingoV1.lobby.ROOM = master.createLobbySummary(newerRoom);
  const staleRoom = createRoom();
  staleRoom.meta.updatedAt = 100;
  staleRoom.meta.revision = 1;
  staleRoom.meta.eventSeq = 1;
  staleRoom.meta.phase = "playing";

  await master.publishLobbySummary(staleRoom, "ROOM");

  assert.equal(store.value.teamBingoV1.lobby.ROOM.phase, "finished");
  assert.equal(store.value.teamBingoV1.lobby.ROOM.updatedAt, 200);
  assert.equal(store.value.teamBingoV1.lobby.ROOM.eventSeq, 2);

  const latestRoom = createRoom();
  latestRoom.meta.updatedAt = 300;
  latestRoom.meta.revision = 3;
  latestRoom.meta.eventSeq = 3;
  latestRoom.participants.guest.online = false;
  await master.publishLobbySummary(latestRoom, "ROOM");

  assert.equal(store.value.teamBingoV1.lobby.ROOM.phase, "playing");
  assert.equal(store.value.teamBingoV1.lobby.ROOM.updatedAt, 300);
  assert.equal(store.value.teamBingoV1.lobby.ROOM.onlineCount, 1);
});

test("the master refreshes the lobby summary as soon as a participant leaves", async () => {
  const store = createStore();
  const master = createCoordinator(store, "master", "master", "red");
  master.createLobbySummary = OnlineCoordinator.prototype.createLobbySummary.bind(master);
  master.updateSessionUi = () => {};
  master.scheduleMasterHandover = () => {};
  master.bridge.applyOnlineSetupSnapshot = () => {};
  master.bridge.applyOnlineGameSnapshot = () => {};
  await master.publishLobbySummary(store.value.teamBingoV1.rooms.ROOM);
  assert.equal(store.value.teamBingoV1.lobby.ROOM.onlineCount, 2);

  const afterLeave = clone(store.value.teamBingoV1.rooms.ROOM);
  delete afterLeave.participants.guest;
  afterLeave.meta.updatedAt += 1;
  master.onRoomValue(afterLeave);
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(store.value.teamBingoV1.lobby.ROOM.onlineCount, 1);
  assert.equal(store.value.teamBingoV1.lobby.ROOM.roomRevision, 0);
});

test("the master publishes a room snapshot to the lobby only once", async () => {
  const store = createStore();
  const master = createCoordinator(store, "master", "master", "red");
  master.createLobbySummary = OnlineCoordinator.prototype.createLobbySummary.bind(master);
  let published = 0;
  master.publishLobbySummary = async () => { published += 1; return true; };

  master.syncLobbyFromMasterRoom(store.value.teamBingoV1.rooms.ROOM);
  master.syncLobbyFromMasterRoom(store.value.teamBingoV1.rooms.ROOM);
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(published, 1);
});

test("a failed master lobby refresh is eligible for retry on the next room update", async () => {
  const store = createStore();
  const master = createCoordinator(store, "master", "master", "red");
  master.createLobbySummary = OnlineCoordinator.prototype.createLobbySummary.bind(master);
  let attempts = 0;
  master.publishLobbySummary = async () => {
    attempts += 1;
    return attempts > 1;
  };

  const room = store.value.teamBingoV1.rooms.ROOM;
  master.syncLobbyFromMasterRoom(room);
  await new Promise((resolve) => setTimeout(resolve, 0));
  master.syncLobbyFromMasterRoom(room);
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(attempts, 2);
});

test("automatic ghost cleanup removes only inactive room summaries", async () => {
  const store = createStore();
  const master = createCoordinator(store, "master", "master", "red");
  const now = 10_000_000;
  master.config.roomInactiveMinutes = 10;
  master.backend.serverNow = () => now;
  master.rooms = {
    FRESH: { active: true, updatedAt: now - 2 * 60 * 1000 },
    GHOST: { active: true, updatedAt: now - 11 * 60 * 1000 },
    CLOSED: { active: false, updatedAt: now - 11 * 60 * 1000 }
  };
  store.value.teamBingoV1.rooms.FRESH = createRoom();
  store.value.teamBingoV1.rooms.GHOST = createRoom();
  store.value.teamBingoV1.rooms.CLOSED = createRoom();
  store.value.teamBingoV1.reactions = { GHOST: { old: { type: "nice" } } };
  store.value.teamBingoV1.lobby = clone(master.rooms);
  master.renderRooms = () => {};
  master.syncAdminGhostControls = () => {};

  const removed = await master.deleteGhostRooms();

  assert.equal(removed, 1);
  assert.ok(store.value.teamBingoV1.rooms.FRESH);
  assert.ok(store.value.teamBingoV1.lobby.FRESH);
  assert.equal(store.value.teamBingoV1.rooms.GHOST, undefined);
  assert.equal(store.value.teamBingoV1.lobby.GHOST, undefined);
  assert.ok(store.value.teamBingoV1.reactions.GHOST, "non-admin cleanup must not request a forbidden reaction delete");
  assert.ok(store.value.teamBingoV1.rooms.CLOSED);
  assert.ok(store.value.teamBingoV1.lobby.CLOSED);
  assert.deepEqual(Object.keys(master.rooms).sort(), ["CLOSED", "FRESH"]);
});

test("automatic cleanup removes a stale room that no longer has a lobby summary", async () => {
  const store = createStore();
  const master = createCoordinator(store, "master", "master", "red");
  const now = 10_000_000;
  master.config.roomInactiveMinutes = 10;
  master.backend.serverNow = () => now;
  master.rooms = {
    FRESH: { active: true, updatedAt: now - 2 * 60 * 1000 }
  };
  const orphan = createRoom();
  orphan.meta.active = true;
  orphan.meta.updatedAt = now - 11 * 60 * 1000;
  const closed = createRoom();
  closed.meta.active = false;
  closed.meta.updatedAt = now - 11 * 60 * 1000;
  store.value.teamBingoV1.rooms.ORPHAN = orphan;
  store.value.teamBingoV1.rooms.CLOSED_ORPHAN = closed;
  store.value.teamBingoV1.reactions = { ORPHAN: { old: { type: "nice" } } };
  store.value.teamBingoV1.lobby = clone(master.rooms);

  const removed = await master.deleteOrphanedGhostRooms();

  assert.equal(removed, 1);
  assert.equal(store.value.teamBingoV1.rooms.ORPHAN, undefined);
  assert.equal(store.value.teamBingoV1.lobby.ORPHAN, undefined);
  assert.ok(store.value.teamBingoV1.reactions.ORPHAN, "orphan cleanup must leave reaction removal to admin");
  assert.ok(store.value.teamBingoV1.rooms.CLOSED_ORPHAN);
  assert.ok(store.value.teamBingoV1.lobby.FRESH);
});

test("orphan room scans are rate limited while lobby cleanup stays immediate", async () => {
  const store = createStore();
  const master = createCoordinator(store, "master", "master", "red");
  let now = 10_000_000;
  let lobbyScans = 0;
  let orphanScans = 0;
  master.backend.serverNow = () => now;
  master.cleanupInFlight = false;
  master.nextOrphanRoomCleanupAt = 0;
  master.deleteGhostRooms = async () => { lobbyScans += 1; return 0; };
  master.deleteOrphanedGhostRooms = async () => { orphanScans += 1; return 0; };

  await master.cleanupStaleRooms();
  await master.cleanupStaleRooms();
  now += 5 * 60 * 1000 - 1;
  await master.cleanupStaleRooms();
  now += 1;
  await master.cleanupStaleRooms();

  assert.equal(lobbyScans, 4);
  assert.equal(orphanScans, 2);
});

test("ranking mutations persist an authoritative timestamp even when the map becomes empty", async () => {
  const store = createStore();
  const master = createCoordinator(store, "master", "master", "red");

  await master.commitStatsDelta("ranking-open", {
    ranking: { 53: 1 },
    players: {},
    rivalries: {},
    recentMatches: []
  });
  const firstUpdatedAt = store.value.teamBingoV1.globalStats.rankingUpdatedAt;
  assert.equal(store.value.teamBingoV1.globalStats.ranking[53], 1);
  assert.equal(Number(firstUpdatedAt) > 0, true);
  assert.equal(store.value.teamBingoV1.statsWriters.master.roomId, "ROOM");

  await master.commitStatsDelta("ranking-close", {
    ranking: { 53: -1 },
    players: {},
    rivalries: {},
    recentMatches: []
  });

  assert.deepEqual(store.value.teamBingoV1.globalStats.ranking, {});
  assert.equal(Number(store.value.teamBingoV1.globalStats.rankingUpdatedAt) >= Number(firstUpdatedAt), true);
});

test("standalone browsers merge local-match stats into one server-authoritative snapshot", async () => {
  const store = createStore();
  const first = createCoordinator(store, "first-browser", "", "");
  const second = createCoordinator(store, "second-browser", "", "");
  [first, second].forEach((coordinator) => {
    coordinator.roomId = "";
    coordinator.room = null;
    coordinator.standaloneStatsBaseline = emptyStats();
  });

  await Promise.all([
    first.syncStandaloneStats({
      ranking: { 53: 1 },
      playerStats: {
        players: { jan: { name: "ジャン", opens: 1, openedCharacters: { 53: 1 } } },
        rivalries: {},
        recentMatches: []
      }
    }),
    second.syncStandaloneStats({
      ranking: { 69: 1 },
      playerStats: {
        players: { eda: { name: "えだ", opens: 1, openedCharacters: { 69: 1 } } },
        rivalries: {},
        recentMatches: []
      }
    })
  ]);

  const shared = store.value.teamBingoV1.globalStats;
  assert.deepEqual(shared.ranking, { 53: 1, 69: 1 });
  assert.equal(shared.playerStats.players.jan.opens, 1);
  assert.equal(shared.playerStats.players.eda.opens, 1);
  assert.equal(store.value.teamBingoV1.statsWriters["first-browser"].mode, "standalone");
  assert.equal(store.value.teamBingoV1.statsWriters["second-browser"].mode, "standalone");

  const viewer = createCoordinator(store, "viewer-browser", "", "");
  viewer.roomId = "";
  viewer.room = null;
  viewer.statsUnsubscribe = null;
  viewer.subscribeGlobalStats();
  assert.deepEqual(viewer.testState.stats.ranking, { 53: 1, 69: 1 });
  assert.equal(viewer.testState.stats.playerStats.players.jan.opens, 1);
  assert.equal(viewer.testState.stats.playerStats.players.eda.opens, 1);
});

test("consecutive room actions survive transient stats failures and retry exactly once after reload", async () => {
  localStorage.clear();
  const store = createStore();
  const master = createCoordinator(store, "master", "master", "red");
  master.backend.failTransactions = { "teamBingoV1/globalStats": 1 };
  const originalWarn = console.warn;
  console.warn = () => {};

  try {
    const firstChanged = await master.requestAction(
      { type: "toggle-cell", payload: { team: "red", index: 0, expectedMarked: false } },
      () => {
        master.testState.game.red.marked[0] = true;
        master.testState.stats.ranking[53] = 1;
        adjustFixedTestOpen(master.testState.stats, 53, 1);
      }
    );
    master.backend.failTransactions["teamBingoV1/globalStats"] = 1;
    const secondChanged = await master.requestAction(
      { type: "toggle-cell", payload: { team: "red", index: 1, expectedMarked: false } },
      () => {
        master.testState.game.red.marked[1] = true;
        master.testState.stats.ranking[54] = 1;
        adjustFixedTestOpen(master.testState.stats, 54, 1);
      }
    );

    assert.equal(firstChanged, true);
    assert.equal(secondChanged, true);
    assert.deepEqual(store.value.teamBingoV1.rooms.ROOM.game.red.marked, [true, true]);
    assert.equal(store.value.teamBingoV1.globalStats.ranking[53], undefined);
    assert.equal(store.value.teamBingoV1.globalStats.ranking[54], undefined);
    assert.equal(master.lastError, undefined);
    assert.equal(master.readPendingStats().length, 2);

    window.clearTimeout(master.statsFlushTimer);
    master.statsFlushTimer = 0;
    const reloadedMaster = createCoordinator(store, "master", "master", "red");
    assert.equal(await reloadedMaster.flushPendingStats({ scheduleRetry: false }), true);
    assert.deepEqual(store.value.teamBingoV1.globalStats.ranking, { 53: 1, 54: 1 });
    assert.equal(reloadedMaster.readPendingStats().length, 0);

    assert.equal(await reloadedMaster.flushPendingStats({ scheduleRetry: false }), true);
    assert.deepEqual(store.value.teamBingoV1.globalStats.ranking, { 53: 1, 54: 1 });
  } finally {
    console.warn = originalWarn;
    localStorage.clear();
  }
});

test("the active master recovers a committed action's stats after its actor loses the seat", async () => {
  localStorage.clear();
  const store = createStore();
  const master = createCoordinator(store, "master", "master", "red");
  const guest = createCoordinator(store, "guest", "player", "blue");
  guest.backend.failTransactions = { "teamBingoV1/globalStats": 1 };
  const originalWarn = console.warn;
  console.warn = () => {};

  try {
    assert.equal(await guest.requestAction(
      { type: "toggle-cell", payload: { team: "blue", index: 0, expectedMarked: false } },
      () => {
        guest.testState.game.blue.marked[0] = true;
        guest.testState.stats.ranking[53] = 1;
        adjustFixedTestOpen(guest.testState.stats, 53, 1, "えだ");
      }
    ), true);
    const event = store.value.teamBingoV1.rooms.ROOM.events[1];
    assert.deepEqual(event.statsDelta.ranking, { 53: 1 });
    assert.equal(store.value.teamBingoV1.globalStats.ranking[53], undefined);
    delete store.value.teamBingoV1.rooms.ROOM.participants.guest;

    assert.equal(await master.recoverRoomStats(store.value.teamBingoV1.rooms.ROOM), true);
    assert.deepEqual(store.value.teamBingoV1.globalStats.ranking, { 53: 1 });
    assert.ok(store.value.teamBingoV1.globalStats.processedActions[event.actionId]);
    assert.equal(master.readPendingStats().length, 0);
  } finally {
    console.warn = originalWarn;
    window.clearTimeout(guest.statsFlushTimer);
    localStorage.clear();
  }
});

test("a replacement master recovers stats left behind by the former master", async () => {
  localStorage.clear();
  const store = createStore();
  const formerMaster = createCoordinator(store, "master", "master", "red");
  const replacement = createCoordinator(store, "guest", "player", "blue");
  formerMaster.backend.failTransactions = { "teamBingoV1/globalStats": 1 };
  formerMaster.roomUnsubscribe = () => {};
  formerMaster.stopHeartbeat = () => {};
  formerMaster.updateSessionUi = () => {};
  formerMaster.showLobby = () => {};
  formerMaster.bridge.onRoomLeft = () => {};
  const originalWarn = console.warn;
  console.warn = () => {};

  try {
    assert.equal(await formerMaster.requestAction(
      { type: "toggle-cell", payload: { team: "red", index: 0, expectedMarked: false } },
      () => {
        formerMaster.testState.game.red.marked[0] = true;
        formerMaster.testState.stats.ranking[69] = 1;
        adjustFixedTestOpen(formerMaster.testState.stats, 69, 1);
      }
    ), true);
    const event = store.value.teamBingoV1.rooms.ROOM.events[1];
    assert.deepEqual(event.statsDelta.ranking, { 69: 1 });
    assert.equal(await formerMaster.leaveRoom({ switching: true }), true);

    replacement.applyRoom(store.value.teamBingoV1.rooms.ROOM);
    assert.equal(replacement.isMaster(), true);
    assert.equal(await replacement.recoverRoomStats(store.value.teamBingoV1.rooms.ROOM), true);
    assert.deepEqual(store.value.teamBingoV1.globalStats.ranking, { 69: 1 });
    assert.ok(store.value.teamBingoV1.globalStats.processedActions[event.actionId]);
  } finally {
    console.warn = originalWarn;
    window.clearTimeout(formerMaster.statsFlushTimer);
    localStorage.clear();
  }
});

test("closing a room retries its master's committed but unsynced stats before deletion", async () => {
  localStorage.clear();
  const store = createStore();
  const master = createCoordinator(store, "master", "master", "red");
  master.backend.failTransactions = { "teamBingoV1/globalStats": 1 };
  master.leaveRoom = async () => true;
  const originalWarn = console.warn;
  console.warn = () => {};

  try {
    assert.equal(await master.requestAction(
      { type: "toggle-cell", payload: { team: "red", index: 0, expectedMarked: false } },
      () => {
        master.testState.game.red.marked[0] = true;
        master.testState.stats.ranking[84] = 1;
        adjustFixedTestOpen(master.testState.stats, 84, 1);
      }
    ), true);
    assert.equal(store.value.teamBingoV1.globalStats.ranking[84], undefined);

    assert.equal(await master.closeRoom(), true);
    assert.deepEqual(store.value.teamBingoV1.globalStats.ranking, { 84: 1 });
    assert.equal(store.value.teamBingoV1.rooms.ROOM, undefined);
    assert.equal(master.readPendingStats().length, 0);
  } finally {
    console.warn = originalWarn;
    window.clearTimeout(master.statsFlushTimer);
    localStorage.clear();
  }
});

test("admin ranking reset preserves player stats and bounds processed action history", async () => {
  const store = createStore();
  const stats = store.value.teamBingoV1.globalStats;
  stats.ranking = { 53: 7, 69: 4 };
  stats.playerStats.players.jan = { name: "JAN", games: 3, wins: 2 };
  stats.processedActions = Object.fromEntries(
    Array.from({ length: 510 }, (_, index) => [`old-${index}`, index + 1])
  );
  const admin = prepareAdminCoordinator(store);

  const reset = await admin.resetGlobalStats("ranking");

  assert.equal(reset, true);
  assert.deepEqual(store.value.teamBingoV1.globalStats.ranking, {});
  assert.equal(Number(store.value.teamBingoV1.globalStats.rankingUpdatedAt) > 0, true);
  assert.equal(Number(store.value.teamBingoV1.globalStats.rankingResetAt) > 0, true);
  assert.equal(store.value.teamBingoV1.globalStats.playerStats.players.jan.games, 3);
  assert.equal(Object.keys(store.value.teamBingoV1.globalStats.processedActions).length, 500);
});

test("admin can correct one player's per-cell opens without changing the shared cell ranking", async () => {
  const store = createStore();
  const stats = store.value.teamBingoV1.globalStats;
  stats.ranking = { 53: 9 };
  stats.playerStats.players["ジャン"] = {
    name: "ジャン",
    opens: 3,
    openedCharacters: { 53: 2, 69: 1 }
  };
  const admin = prepareAdminCoordinator(store);
  admin.globalStatsSnapshot = clone(stats);

  assert.equal(admin.adjustAdminPlayerOpenCount(-1), true);
  assert.equal(store.value.teamBingoV1.globalStats.playerStats.players["ジャン"].opens, 3);
  assert.equal(store.value.teamBingoV1.globalStats.playerStats.players["ジャン"].openedCharacters[53], 2);
  assert.match(admin.ui.adminCountValue.textContent, /1 OPEN \/ TOTAL 2 \/ PENDING -1/);
  assert.match(admin.ui.adminResult.textContent, /CONFIRM/);

  assert.equal(await admin.confirmAdminPlayerOpenCounts(), true);
  assert.equal(store.value.teamBingoV1.globalStats.playerStats.players["ジャン"].opens, 2);
  assert.deepEqual(store.value.teamBingoV1.globalStats.playerStats.players["ジャン"].openedCharacters, { 53: 1, 69: 1 });
  assert.deepEqual(store.value.teamBingoV1.globalStats.ranking, { 53: 9 });
  assert.match(admin.ui.adminResult.textContent, /-1/);

  assert.equal(admin.adjustAdminPlayerOpenCount(1), true);
  assert.equal(admin.discardAdminPlayerOpenCountDraft(), true);
  assert.equal(store.value.teamBingoV1.globalStats.playerStats.players["ジャン"].opens, 2);
  assert.equal(admin.adjustAdminPlayerOpenCount(1), true);
  assert.equal(await admin.confirmAdminPlayerOpenCounts(), true);
  assert.equal(store.value.teamBingoV1.globalStats.playerStats.players["ジャン"].opens, 3);
  assert.equal(store.value.teamBingoV1.globalStats.playerStats.players["ジャン"].openedCharacters[53], 2);
});

test("admin count correction preserves dense Firebase array maps", async () => {
  const store = createStore();
  const openedCharacters = Array(88).fill(null);
  openedCharacters[1] = 2;
  openedCharacters[53] = 4;
  openedCharacters[87] = 3;
  store.value.teamBingoV1.globalStats.ranking = { 53: 12 };
  store.value.teamBingoV1.globalStats.playerStats.players["ジャン"] = {
    name: "ジャン",
    opens: 9,
    openedCharacters
  };
  const admin = prepareAdminCoordinator(store);
  admin.globalStatsSnapshot = clone(store.value.teamBingoV1.globalStats);

  assert.equal(admin.adjustAdminPlayerOpenCount(-1), true);
  assert.equal(store.value.teamBingoV1.globalStats.playerStats.players["ジャン"].opens, 9);
  assert.equal(await admin.confirmAdminPlayerOpenCounts(), true);
  const record = store.value.teamBingoV1.globalStats.playerStats.players["ジャン"];
  assert.equal(record.opens, 8);
  assert.equal(record.openedCharacters[1], 2);
  assert.equal(record.openedCharacters[53], 3);
  assert.equal(record.openedCharacters[87], 3);
  assert.deepEqual(store.value.teamBingoV1.globalStats.ranking, { 53: 12 });
});

test("admin restores only one player's open counts from a selected backup", async () => {
  const store = createStore();
  const stats = store.value.teamBingoV1.globalStats;
  stats.ranking = { 53: 99 };
  stats.playerStats.players["おいしいとうふ"] = {
    name: "おいしいとうふ",
    opens: 157,
    wins: 12,
    openedCharacters: { 23: 1 }
  };
  stats.playerStats.players["ジャン"] = { name: "ジャン", opens: 56, openedCharacters: { 53: 56 } };
  const backup = {
    id: "before-corruption",
    createdAt: "2026-08-17T01:00:00.000Z",
    data: {
      ranking: { 53: 80 },
      playerStats: {
        players: {
          "おいしいとうふ": { name: "おいしいとうふ", opens: 156, wins: 10, openedCharacters: { 1: 50, 23: 40, 87: 66 } },
          "ジャン": { name: "ジャン", opens: 40, openedCharacters: { 53: 40 } }
        },
        rivalries: {},
        recentMatches: []
      }
    }
  };
  const admin = prepareAdminCoordinator(store);
  admin.globalStatsSnapshot = clone(stats);
  admin.ui.adminCountPlayer.value = "おいしいとうふ";
  admin.ui.adminBackupGeneration = { value: backup.id };
  admin.ui.adminBackupPlayerRestore = { disabled: false };
  admin.bridge.getAutoBackupById = () => clone(backup);
  const previousConfirm = window.confirm;
  window.confirm = () => true;

  try {
    assert.equal(await admin.restoreAdminPlayerBackup(), true);
    const restored = store.value.teamBingoV1.globalStats;
    assert.deepEqual(restored.ranking, { 53: 99 });
    assert.equal(restored.playerStats.players["おいしいとうふ"].opens, 156);
    assert.equal(restored.playerStats.players["おいしいとうふ"].wins, 12);
    assert.deepEqual(restored.playerStats.players["おいしいとうふ"].openedCharacters, { 1: 50, 23: 40, 87: 66 });
    assert.equal(restored.playerStats.players["ジャン"].opens, 56);
    assert.match(admin.ui.adminResult.textContent, /開封記録だけを復元/);
  } finally {
    window.confirm = previousConfirm;
  }
});

test("delayed stats queued before an admin reset cannot restore cleared counts", async () => {
  localStorage.clear();
  const store = createStore();
  const admin = prepareAdminCoordinator(store);
  let now = 1_000;
  admin.backend.serverNow = () => now;

  try {
    assert.equal(await admin.resetGlobalStats("ranking"), true);
    now = 2_000;
    assert.equal(await admin.resetGlobalStats("playerStats"), true);

    const guest = createCoordinator(store, "guest", "player", "blue");
    const staleDelta = {
      ranking: { 53: 1 },
      players: {
        jan: {
          name: "JAN",
          numeric: { opens: 1 },
          maps: { openedCharacters: { 53: 1 } }
        }
      },
      rivalries: { "jan-vs-eda": { games: 1, wins: {}, players: { jan: "JAN", eda: "EDA" } } },
      recentMatches: [{ id: "stale-match" }]
    };
    const freshDelta = {
      ranking: { 69: 1 },
      players: {
        jan: {
          name: "JAN",
          numeric: { opens: 1 },
          maps: { openedCharacters: { 69: 1 } }
        }
      },
      rivalries: {},
      recentMatches: []
    };

    guest.queueStatsDelta("stale-before-reset", "ROOM", staleDelta, 500);
    guest.queueStatsDelta("fresh-after-reset", "ROOM", freshDelta, 3_000);
    window.clearTimeout(guest.statsFlushTimer);
    guest.statsFlushTimer = 0;

    assert.equal(await guest.flushPendingStats({ scheduleRetry: false }), true);
    const stats = store.value.teamBingoV1.globalStats;
    assert.deepEqual(stats.ranking, { 69: 1 });
    assert.equal(stats.playerStats.players.jan.opens, 1);
    assert.deepEqual(stats.playerStats.players.jan.openedCharacters, { 69: 1 });
    assert.equal(stats.playerStats.rivalries["jan-vs-eda"], undefined);
    assert.deepEqual(stats.playerStats.recentMatches, []);
    assert.ok(stats.processedActions["stale-before-reset"]);
    assert.ok(stats.processedActions["fresh-after-reset"]);
    assert.equal(guest.readPendingStats().length, 0);
  } finally {
    localStorage.clear();
  }
});

test("invalid reset kinds and expired server admin sessions cannot mutate shared data", async () => {
  const store = createStore();
  store.value.teamBingoV1.globalStats.ranking = { 53: 5 };
  const admin = prepareAdminCoordinator(store);

  assert.equal(await admin.resetGlobalStats("everything"), false);
  assert.deepEqual(store.value.teamBingoV1.globalStats.ranking, { 53: 5 });

  store.value.teamBingoV1.adminSessions.master.expiresAt = Date.now() - 1;
  const deleted = await admin.adminDeleteRoom("ROOM");

  assert.equal(deleted, false);
  assert.ok(store.value.teamBingoV1.rooms.ROOM);
  assert.equal(admin.adminMode, false);
  assert.match(admin.lastAdminMessage, /^ADMIN EXPIRED:/);
});

test("an expired server admin session cannot export shared count data", async () => {
  const store = createStore();
  const admin = prepareAdminCoordinator(store);
  store.value.teamBingoV1.adminSessions.master.expiresAt = Date.now() - 1;

  const exported = await admin.exportCountData();

  assert.equal(exported, false);
  assert.equal(admin.adminMode, false);
  assert.match(admin.lastAdminMessage, /^ADMIN EXPIRED:/);
});

test("admin count import atomically replaces ranking and player stats", async () => {
  const store = createStore();
  store.value.teamBingoV1.globalStats.ranking = { 1: 99 };
  store.value.teamBingoV1.globalStats.playerStats.players.old = { name: "OLD", games: 8 };
  const admin = prepareAdminCoordinator(store);
  const previousConfirm = window.confirm;
  window.confirm = () => true;
  const file = {
    size: 1024,
    async text() {
      return JSON.stringify({
        version: 2,
        cellRanking: { 53: 7, 69: 4 },
        playerStats: {
          players: {
            jan: { name: "JAN", games: 5, wins: 3, losses: 2, mvps: 1 }
          },
          rivalries: {},
          recentMatches: [{ id: "match-imported", winner: "red" }]
        }
      });
    }
  };

  try {
    const imported = await admin.importCountData(file);

    assert.equal(imported, true);
    const stats = store.value.teamBingoV1.globalStats;
    assert.deepEqual(stats.ranking, { 53: 7, 69: 4 });
    assert.equal(stats.playerStats.players.old, undefined);
    assert.equal(stats.playerStats.players.jan.games, 5);
    assert.equal(stats.playerStats.players.jan.mvps, 1);
    assert.equal(stats.playerStats.recentMatches[0].id, "match-imported");
    assert.equal(Object.keys(stats.processedActions).length, 1);
    assert.equal(admin.ui.adminExportCounts.disabled, false);
    assert.equal(admin.ui.adminImportCounts.disabled, false);
    assert.equal(admin.ui.adminImportFile.value, "");
  } finally {
    window.confirm = previousConfirm;
  }
});

test("admin auto backup restore atomically restores shared stats and local settings", async () => {
  const store = createStore();
  store.value.teamBingoV1.globalStats.ranking = { 1: 99 };
  store.value.teamBingoV1.globalStats.playerStats.players.old = { name: "OLD", games: 8 };
  const admin = prepareAdminCoordinator(store);
  const backup = {
    id: "backup-verified",
    createdAt: "2026-07-18T03:00:00.000Z",
    reason: "admin-manual",
    data: {
      ranking: { 53: 12, 69: 5 },
      playerStats: {
        players: { jan: { name: "JAN", games: 4, wins: 3, losses: 1, mvps: 2 } },
        rivalries: {},
        recentMatches: [{ id: "restored-match", winnerTeam: "red" }]
      },
      settings: { gridSize: 7, randomEventsEnabled: false }
    }
  };
  let restoredId = "";
  admin.ui.adminBackupRestore = { disabled: false };
  admin.ui.adminBackupExport = { disabled: false };
  admin.ui.adminBackupSummary = { textContent: "" };
  admin.bridge.getLatestAutoBackup = () => clone(backup);
  admin.bridge.getAutoBackups = () => [{ id: backup.id, createdAt: backup.createdAt, reason: backup.reason }];
  admin.bridge.restoreAutoBackup = (id) => { restoredId = id; return clone(backup); };
  const previousConfirm = window.confirm;
  window.confirm = () => true;

  try {
    const restored = await admin.restoreAdminBackup();

    assert.equal(restored, true);
    assert.equal(restoredId, backup.id);
    const stats = store.value.teamBingoV1.globalStats;
    assert.deepEqual(stats.ranking, backup.data.ranking);
    assert.equal(stats.playerStats.players.old, undefined);
    assert.equal(stats.playerStats.players.jan.mvps, 2);
    assert.equal(stats.playerStats.recentMatches[0].id, "restored-match");
    assert.deepEqual(admin.testState.stats.ranking, backup.data.ranking);
    assert.equal(admin.ui.adminBackupRestore.disabled, false);
    assert.match(admin.ui.adminResult.textContent, /復元しました/);
  } finally {
    window.confirm = previousConfirm;
  }
});

test("delayed stats queued before an import cannot contaminate restored counts", async () => {
  localStorage.clear();
  const store = createStore();
  const admin = prepareAdminCoordinator(store);
  let now = 2_000;
  admin.backend.serverNow = () => now;
  const previousConfirm = window.confirm;
  window.confirm = () => true;
  const file = {
    size: 512,
    async text() {
      return JSON.stringify({
        version: 2,
        cellRanking: { 84: 7 },
        playerStats: {
          players: { eda: { name: "EDA", opens: 2 } },
          rivalries: {},
          recentMatches: []
        }
      });
    }
  };

  try {
    assert.equal(await admin.importCountData(file), true);
    const guest = createCoordinator(store, "guest", "player", "blue");
    guest.queueStatsDelta("stale-before-import", "ROOM", {
      ranking: { 53: 1 },
      players: { jan: { name: "JAN", numeric: { opens: 1 }, maps: {} } },
      rivalries: {},
      recentMatches: []
    }, 1_000);
    guest.queueStatsDelta("fresh-after-import", "ROOM", {
      ranking: { 69: 1 },
      players: { jan: { name: "JAN", numeric: { opens: 1 }, maps: {} } },
      rivalries: {},
      recentMatches: []
    }, 3_000);
    window.clearTimeout(guest.statsFlushTimer);
    guest.statsFlushTimer = 0;

    assert.equal(await guest.flushPendingStats({ scheduleRetry: false }), true);
    const stats = store.value.teamBingoV1.globalStats;
    assert.deepEqual(stats.ranking, { 69: 1, 84: 7 });
    assert.equal(stats.playerStats.players.eda.opens, 2);
    assert.equal(stats.playerStats.players.jan.opens, 1);
    assert.equal(guest.readPendingStats().length, 0);
  } finally {
    window.confirm = previousConfirm;
    localStorage.clear();
  }
});

test("simultaneous actions on both teams preserve both room and ranking updates", async () => {
  const store = createStore();
  const master = createCoordinator(store, "master", "master", "red");
  const guest = createCoordinator(store, "guest", "player", "blue");

  const open = (coordinator, team, index, characterId) => coordinator.requestAction(
    { type: "toggle-cell", payload: { team, index, expectedMarked: false } },
    () => {
      coordinator.testState.game[team].marked[index] = true;
      coordinator.testState.stats.ranking[characterId] = 1;
      adjustFixedTestOpen(coordinator.testState.stats, characterId, 1, team === "blue" ? "えだ" : "ジャン");
    }
  );

  const [masterResult, guestResult] = await Promise.all([
    open(master, "red", 0, 53),
    open(guest, "blue", 1, 69)
  ]);

  assert.equal(masterResult, true);
  assert.equal(guestResult, true);
  const room = store.value.teamBingoV1.rooms.ROOM;
  assert.equal(room.meta.revision, 2);
  assert.equal(room.game.red.marked[0], true);
  assert.equal(room.game.blue.marked[1], true);
  assert.deepEqual(store.value.teamBingoV1.globalStats.ranking, { 53: 1, 69: 1 });
});

test("simultaneous teammates can open different cells without losing either update", async () => {
  const store = createStore();
  store.value.teamBingoV1.rooms.ROOM.participants.guest.team = "red";
  const first = createCoordinator(store, "master", "master", "red");
  const second = createCoordinator(store, "guest", "player", "red");

  const open = (coordinator, index, characterId) => coordinator.requestAction(
    { type: "toggle-cell", payload: { team: "red", index, expectedMarked: false } },
    () => {
      coordinator.testState.game.red.marked[index] = true;
      coordinator.testState.stats.ranking[characterId] = 1;
      adjustFixedTestOpen(coordinator.testState.stats, characterId, 1);
    }
  );

  const results = await Promise.all([
    open(first, 0, 53),
    open(second, 1, 69)
  ]);

  assert.deepEqual(results, [true, true]);
  const room = store.value.teamBingoV1.rooms.ROOM;
  assert.equal(room.meta.revision, 2);
  assert.deepEqual(room.game.red.marked, [true, true]);
  assert.deepEqual(store.value.teamBingoV1.globalStats.ranking, { 53: 1, 69: 1 });
});

test("four online players can alternate cell opens and team skills without losing shared state", async () => {
  const store = createStore();
  const room = store.value.teamBingoV1.rooms.ROOM;
  room.setup = { redMembers: ["master", "red-player"], blueMembers: ["blue-player", "blue-player-2"] };
  room.participants = {
    master: { uid: "master", role: "master", team: "red", memberName: "master", online: true },
    "red-player": { uid: "red-player", role: "player", team: "red", memberName: "red-player", online: true },
    "blue-player": { uid: "blue-player", role: "player", team: "blue", memberName: "blue-player", online: true },
    "blue-player-2": { uid: "blue-player-2", role: "player", team: "blue", memberName: "blue-player-2", online: true }
  };
  room.game.red.marked = [false, false, false, false];
  room.game.blue.marked = [false, false, false, false];

  const players = [
    createCoordinator(store, "master", "master", "red"),
    createCoordinator(store, "red-player", "player", "red"),
    createCoordinator(store, "blue-player", "player", "blue"),
    createCoordinator(store, "blue-player-2", "player", "blue")
  ];
  const open = (coordinator, team, index) => coordinator.requestAction(
    {
      type: "toggle-cell",
      payload: { team, index, expectedMarked: false, openerName: coordinator.memberName }
    },
    () => { coordinator.testState.game[team].marked[index] = true; }
  );
  const useSkill = (coordinator, team, skillId) => coordinator.requestAction(
    { type: "activate-skill", payload: { team, skillId } },
    () => {
      coordinator.testState.game.skillEffects ||= {};
      coordinator.testState.game.skillEffects[skillId] = { team, active: true };
    }
  );

  assert.deepEqual(await Promise.all([
    open(players[0], "red", 0),
    open(players[1], "red", 1),
    open(players[2], "blue", 0),
    open(players[3], "blue", 1)
  ]), [true, true, true, true]);
  assert.deepEqual(await Promise.all([
    useSkill(players[0], "red", "jan"),
    useSkill(players[1], "red", "eda"),
    useSkill(players[2], "blue", "lickey"),
    useSkill(players[3], "blue", "kento")
  ]), [true, true, true, true]);

  const finalRoom = store.value.teamBingoV1.rooms.ROOM;
  assert.deepEqual(finalRoom.game.red.marked, [true, true, false, false]);
  assert.deepEqual(finalRoom.game.blue.marked, [true, true, false, false]);
  assert.deepEqual(Object.keys(finalRoom.game.skillEffects).sort(), ["eda", "jan", "kento", "lickey"]);
  assert.equal(finalRoom.meta.revision, 8);
  assert.equal(Object.keys(finalRoom.events).length, 8);
  assert.equal(finalRoom.lock, undefined);
});

test("spectators cannot submit HYPE or any other game action", async () => {
  const store = createStore();
  const spectator = createCoordinator(store, "guest", "spectator", "");
  store.value.teamBingoV1.rooms.ROOM.participants.guest.role = "spectator";
  store.value.teamBingoV1.rooms.ROOM.participants.guest.team = "";
  let localCalls = 0;

  const changed = await spectator.requestAction(
    { type: "hype-voice", payload: {} },
    () => { localCalls += 1; }
  );

  assert.equal(changed, false);
  assert.equal(localCalls, 0);
  assert.equal(store.value.teamBingoV1.rooms.ROOM.meta.revision, 0);
});

test("online participants can operate only their own player-name controls", () => {
  const store = createStore();
  const room = store.value.teamBingoV1.rooms.ROOM;
  const guest = createCoordinator(store, "guest", "player", "blue");

  assert.equal(
    guest.canPerformAuthoritativeAction(room, {
      type: "toggle-cell-player",
      payload: { team: "blue", index: 0, openerName: "Guest" }
    }),
    true
  );
  assert.equal(
    guest.canPerformAuthoritativeAction(room, {
      type: "toggle-cell-player",
      payload: { team: "blue", index: 0, openerName: "Master" }
    }),
    false
  );
});

test("player controls follow the authoritative room identity after a team remap", () => {
  const store = createStore();
  const guest = createCoordinator(store, "guest", "player", "red");
  guest.team = "red";
  guest.memberName = "stale-name";
  guest.room.participants.guest = {
    uid: "guest",
    role: "player",
    team: "blue",
    memberName: "Player 3",
    online: true
  };

  assert.equal(guest.canEditTeam("red"), false);
  assert.equal(guest.canEditTeam("blue"), true);
  assert.equal(guest.canOperatePlayer("blue", "Player 3"), true);
  assert.equal(guest.canOperatePlayer("blue", "Player 4"), false);
  assert.equal(guest.currentMemberName(), "Player 3");
});

test("rejected skill requests leave no activation event or room revision", async () => {
  const store = createStore();
  const room = store.value.teamBingoV1.rooms.ROOM;
  const master = createCoordinator(store, "master", "master", "red");
  const action = { type: "activate-skill", payload: { team: "red", skillId: "kento" } };

  room.game.inputLocked = true;
  assert.equal(master.canPerformAuthoritativeAction(room, action), false);
  room.game.inputLocked = false;
  room.game.pendingSkill = { team: "red", skillId: "jan" };
  assert.equal(master.canPerformAuthoritativeAction(room, action), false);
  const messages = [];
  master.bridge.showOnlineMessage = (title) => messages.push(title);
  assert.equal(await master.requestAction(action, () => assert.fail("skill selected while Jan is pending")), false);
  assert.deepEqual(messages, ["SKILL TARGET SELECT"]);
  delete room.game.pendingSkill;
  room.game.usedSkillIds = ["kento"];
  assert.equal(master.canPerformAuthoritativeAction(room, action), false);
  room.game.usedSkillIds = [];

  assert.equal(await master.requestAction(action, () => false), false);
  const latest = store.value.teamBingoV1.rooms.ROOM;
  assert.equal(latest.meta.revision, 0);
  assert.deepEqual(latest.events, {});
  assert.equal(latest.lock, undefined);
});

test("only Jan can commit a new skill target without overwriting another skill", async () => {
  const store = createStore();
  const room = store.value.teamBingoV1.rooms.ROOM;
  room.participants.master.team = "blue";
  room.participants.jan = { uid: "jan", role: "player", team: "blue", memberName: "ジャン", online: true };
  room.game.blue.card = [{ id: 53 }, { id: 69 }];
  room.game.blue.specialCells = { 1: "eda" };
  room.game.pendingSkill = { team: "blue", skillId: "jan", member: "ジャン" };
  const jan = createCoordinator(store, "jan", "player", "blue");
  const guest = createCoordinator(store, "guest", "player", "blue");
  const master = createCoordinator(store, "master", "master", "blue");
  const target = { type: "apply-skill-target", payload: { team: "blue", index: 0, skillId: "jan" } };

  assert.equal(guest.canPerformAuthoritativeAction(room, target), false);
  assert.equal(master.canPerformAuthoritativeAction(room, target), false);
  assert.equal(guest.canPerformAuthoritativeAction(room, { ...target, type: "toggle-cell-player" }), false);
  assert.equal(jan.canPerformAuthoritativeAction(room, { ...target, payload: { ...target.payload, index: 1 } }), false);
  assert.equal(jan.canPerformAuthoritativeAction(room, { ...target, payload: { ...target.payload, index: 2 } }), false);
  assert.equal(await jan.requestAction(target, () => false), false);
  assert.equal(store.value.teamBingoV1.rooms.ROOM.meta.revision, 0);

  const selectTarget = () => {
    jan.testState.game.blue.specialCells[0] = "jan";
    jan.testState.game.pendingSkill = null;
  };
  assert.equal(await jan.requestAction(target, selectTarget), true);

  const sharedRoom = await guest.backend.get(guest.roomPath());
  assert.equal(sharedRoom.game.pendingSkill, null);
  assert.deepEqual(sharedRoom.game.blue.specialCells, { 0: "jan", 1: "eda" });
  assert.equal(sharedRoom.events[1].type, "apply-skill-target");
  assert.equal(jan.canPerformAuthoritativeAction(sharedRoom, target), false);
  assert.equal(guest.canPerformAuthoritativeAction(sharedRoom, { ...target, type: "toggle-cell" }), true);
});

test("players can still submit teamless HYPE actions", async () => {
  const store = createStore();
  const player = createCoordinator(store, "guest", "player", "blue");
  let localCalls = 0;

  const changed = await player.requestAction(
    { type: "hype-voice", payload: {} },
    () => { localCalls += 1; }
  );

  assert.equal(changed, true);
  assert.equal(localCalls, 1);
  assert.equal(store.value.teamBingoV1.rooms.ROOM.meta.revision, 1);
  assert.equal(store.value.teamBingoV1.rooms.ROOM.events[1].type, "hype-voice");
});

test("an expired action lock is reclaimed by the next eligible participant", async () => {
  const store = createStore();
  const room = store.value.teamBingoV1.rooms.ROOM;
  room.lock = {
    actionId: "abandoned-action",
    uid: "disconnected-player",
    expiresAt: Date.now() - 1
  };
  const guest = createCoordinator(store, "guest", "player", "blue");

  const changed = await guest.requestAction(
    { type: "toggle-cell", payload: { team: "blue", index: 0, expectedMarked: false } },
    () => { guest.testState.game.blue.marked[0] = true; }
  );

  assert.equal(changed, true);
  assert.equal(store.value.teamBingoV1.rooms.ROOM.game.blue.marked[0], true);
  assert.equal(store.value.teamBingoV1.rooms.ROOM.lock, undefined);
  assert.equal(store.value.teamBingoV1.rooms.ROOM.events[1].actorUid, "guest");
});

test("same-cell races reject the stale second action without double counting", async () => {
  const store = createStore();
  store.value.teamBingoV1.rooms.ROOM.participants.guest.team = "red";
  const first = createCoordinator(store, "master", "master", "red");
  const second = createCoordinator(store, "guest", "player", "red");
  const originalError = console.error;
  console.error = () => {};

  try {
    const open = (coordinator) => coordinator.requestAction(
      { type: "toggle-cell", payload: { team: "red", index: 0, expectedMarked: false } },
      () => {
        coordinator.testState.game.red.marked[0] = true;
        coordinator.testState.stats.ranking[53] = 1;
        adjustFixedTestOpen(coordinator.testState.stats, 53, 1);
      }
    );
    const [firstResult, secondResult] = await Promise.all([open(first), open(second)]);
    assert.equal(firstResult, true);
    assert.equal(secondResult, false);
    assert.equal(store.value.teamBingoV1.rooms.ROOM.game.red.marked[0], true);
    assert.deepEqual(store.value.teamBingoV1.globalStats.ranking, { 53: 1 });
    assert.match(second.lastError, /^SYNC RETRY:/);
  } finally {
    console.error = originalError;
  }
});

test("an offline action failure restores the local game and stats snapshots", async () => {
  const store = createStore();
  const master = createCoordinator(store, "master", "master", "red");
  master.backend.failTransactions = { "teamBingoV1/rooms/ROOM": 1 };
  const originalGet = master.backend.get.bind(master.backend);
  let roomReads = 0;
  master.backend.get = async (path) => {
    if (path === "teamBingoV1/rooms/ROOM") {
      roomReads += 1;
      if (roomReads >= 2) throw new Error("offline");
    }
    return originalGet(path);
  };
  let discardedPresentations = 0;
  master.bridge.discardOnlineActionPresentation = () => { discardedPresentations += 1; };
  const originalError = console.error;
  console.error = () => {};

  try {
    const changed = await master.requestAction(
      { type: "toggle-cell", payload: { team: "red", index: 0, expectedMarked: false } },
      () => {
        master.testState.game.red.marked[0] = true;
        master.testState.stats.ranking[53] = 1;
        adjustFixedTestOpen(master.testState.stats, 53, 1);
      }
    );

    assert.equal(changed, false);
    assert.equal(discardedPresentations, 1);
    assert.equal(master.testState.game.red.marked[0], false);
    assert.deepEqual(master.testState.stats.ranking, {});
    assert.equal(store.value.teamBingoV1.rooms.ROOM.game.red.marked[0], false);
    assert.match(master.lastError, /^SYNC RETRY:/);
  } finally {
    console.error = originalError;
  }
});

test("a second opener on the same cell persists the shared player attribution", async () => {
  const store = createStore();
  const room = store.value.teamBingoV1.rooms.ROOM;
  room.game.red.marked[0] = true;
  room.game.red.openedBy = { 0: ["master"] };
  const master = createCoordinator(store, "master", "master", "red");

  const changed = await master.requestAction(
    {
      type: "toggle-cell-player",
      payload: { team: "red", index: 0, memberIndex: 1, openerName: "Guest", expectedMarked: true }
    },
    () => {
      master.testState.game.red.openedBy[0] = ["master", "guest"];
    }
  );

  assert.equal(changed, true);
  assert.deepEqual(store.value.teamBingoV1.rooms.ROOM.game.red.openedBy[0], ["master", "guest"]);
  assert.equal(store.value.teamBingoV1.rooms.ROOM.meta.revision, 1);
  assert.equal(store.value.teamBingoV1.rooms.ROOM.events[1].type, "toggle-cell-player");
});

test("concurrent fixed-member secondary openers add each attribution to rankings", async () => {
  const store = createStore();
  const room = store.value.teamBingoV1.rooms.ROOM;
  room.participants.guest.team = "red";
  room.participants.master.memberName = "ジャン";
  room.participants.guest.memberName = "えだ";
  room.game.red.marked[0] = true;
  room.game.red.openedBy = { 0: ["master"] };
  store.value.teamBingoV1.globalStats.ranking = { 53: 1 };
  const master = createCoordinator(store, "master", "master", "red");
  const guest = createCoordinator(store, "guest", "player", "red");
  master.memberName = "ジャン";
  guest.memberName = "えだ";
  master.testState.game.red.openedBy = { 0: ["master"] };
  guest.testState.game.red.openedBy = { 0: ["master"] };
  const addOpener = (coordinator, playerKey, openerName) => coordinator.requestAction(
    {
      type: "toggle-cell-player",
      payload: { team: "red", index: 0, memberIndex: 0, openerName, expectedMarked: true }
    },
    () => {
      const current = coordinator.testState.game.red.openedBy[0] || [];
      coordinator.testState.game.red.openedBy[0] = [...new Set([...current, playerKey])];
      coordinator.testState.stats.ranking[53] = (coordinator.testState.stats.ranking[53] || 0) + 1;
      adjustFixedTestOpen(coordinator.testState.stats, 53, 1, openerName);
    }
  );

  const [first, second] = await Promise.all([
    addOpener(master, "ジャン", "ジャン"),
    addOpener(guest, "えだ", "えだ")
  ]);

  assert.deepEqual([first, second], [true, true]);
  assert.deepEqual(
    new Set(store.value.teamBingoV1.rooms.ROOM.game.red.openedBy[0]),
    new Set(["master", "ジャン", "えだ"])
  );
  assert.deepEqual(store.value.teamBingoV1.globalStats.ranking, { 53: 3 });
});

test("a replaced stale tab cannot submit actions for its former seat", async () => {
  const store = createStore();
  const staleGuest = createCoordinator(store, "guest", "player", "blue");
  staleGuest.seatKey = "guest";
  const room = store.value.teamBingoV1.rooms.ROOM;
  delete room.participants.guest;
  room.participants["guest-new"] = {
    uid: "guest-new",
    role: "player",
    team: "blue",
    memberName: "Guest",
    online: true
  };
  room.seats = {
    guest: { uid: "guest-new", team: "blue", online: true }
  };
  const originalError = console.error;
  console.error = () => {};

  try {
    const changed = await staleGuest.requestAction(
      { type: "toggle-cell", payload: { team: "blue", index: 0, expectedMarked: false } },
      () => { staleGuest.testState.game.blue.marked[0] = true; }
    );

    assert.equal(changed, false);
    assert.equal(store.value.teamBingoV1.rooms.ROOM.game.blue.marked[0], false);
    assert.match(staleGuest.lastError, /^SYNC RETRY:/);
  } finally {
    console.error = originalError;
  }
});

test("a stale former master cannot submit master-only actions after handover", async () => {
  const store = createStore();
  const staleMaster = createCoordinator(store, "master", "master", "red");
  const room = store.value.teamBingoV1.rooms.ROOM;
  room.meta.masterUid = "guest";
  room.participants.master.role = "player";
  room.participants.guest.role = "master";
  const originalError = console.error;
  console.error = () => {};

  try {
    const changed = await staleMaster.requestAction(
      { type: "shuffle-teams", masterOnly: true, payload: {} },
      () => { staleMaster.testState.game.gameStarted = false; }
    );

    assert.equal(changed, false);
    assert.equal(store.value.teamBingoV1.rooms.ROOM.game.gameStarted, true);
    assert.match(staleMaster.lastError, /^SYNC RETRY:/);
  } finally {
    console.error = originalError;
  }
});

test("a participant reload restores its seat and online presence", async () => {
  const store = createStore();
  const room = store.value.teamBingoV1.rooms.ROOM;
  room.seats = {
    blue0: {
      uid: "guest",
      deviceId: "device-guest",
      online: false,
      disconnectedAt: Date.now() - 1000
    }
  };
  room.participants.guest.online = false;
  room.participants.guest.disconnectedAt = Date.now() - 1000;
  const guest = createCoordinator(store, "guest", "player", "blue");
  guest.deviceId = "device-guest";
  guest.updateSessionUi = () => {};
  guest.hideLobby = () => {};
  guest.enterRoom = async (roomId, restoredRoom) => {
    guest.enteredRoomId = roomId;
    guest.room = clone(restoredRoom);
  };
  sessionStorage.clear();
  sessionStorage.setItem("teamBingo.onlineSession.v1", JSON.stringify({
    roomId: "ROOM",
    role: "player",
    team: "blue",
    memberName: "Guest",
    seatKey: "blue0"
  }));

  const restored = await guest.restoreSession();
  assert.equal(restored, true);
  assert.equal(guest.enteredRoomId, "ROOM");
  assert.equal(guest.role, "player");
  assert.equal(guest.team, "blue");
  assert.equal(guest.memberName, "Guest");
  assert.equal(store.value.teamBingoV1.rooms.ROOM.participants.guest.online, true);
  assert.equal(store.value.teamBingoV1.rooms.ROOM.seats.blue0.online, true);
  assert.equal(store.value.teamBingoV1.rooms.ROOM.seats.blue0.deviceId, "device-guest");
});

test("a reconnect re-arms disconnect tracking before restoring participant and seat presence", async () => {
  const store = createStore();
  const room = store.value.teamBingoV1.rooms.ROOM;
  room.seats = {
    blue0: {
      uid: "guest",
      deviceId: "device-guest",
      team: "blue",
      online: false,
      disconnectedAt: Date.now() - 1000
    }
  };
  room.participants.guest.online = false;
  room.participants.guest.disconnectedAt = Date.now() - 1000;
  const guest = createCoordinator(store, "guest", "player", "blue");
  guest.deviceId = "device-guest";
  guest.seatKey = "blue0";
  guest.connectionUnsubscribe = null;
  guest.presenceRefreshPromise = null;
  const order = [];
  const armPresence = guest.backend.setPresenceDisconnect.bind(guest.backend);
  guest.backend.setPresenceDisconnect = async (...args) => {
    order.push("arm");
    return armPresence(...args);
  };
  const transact = guest.backend.transaction.bind(guest.backend);
  guest.backend.transaction = async (...args) => {
    order.push("online");
    return transact(...args);
  };

  guest.startConnectionMonitor();
  guest.backend.connectionCallback(true);
  await guest.presenceRefreshPromise;

  assert.deepEqual(order.slice(0, 2), ["arm", "online"]);
  assert.equal(guest.backend.presenceArms.length, 1);
  assert.match(guest.backend.presenceArms[0].participantPath, /participants\/guest$/);
  assert.match(guest.backend.presenceArms[0].seatPath, /seats\/blue0$/);
  assert.equal(store.value.teamBingoV1.rooms.ROOM.participants.guest.online, true);
  assert.equal(store.value.teamBingoV1.rooms.ROOM.participants.guest.disconnectedAt, null);
  assert.equal(store.value.teamBingoV1.rooms.ROOM.seats.blue0.online, true);
  assert.equal(store.value.teamBingoV1.rooms.ROOM.seats.blue0.disconnectedAt, null);

  store.value.teamBingoV1.rooms.ROOM.participants.guest.online = false;
  store.value.teamBingoV1.rooms.ROOM.seats.blue0.online = false;
  guest.backend.connectionCallback(false);
  guest.backend.connectionCallback(true);
  await guest.presenceRefreshPromise;

  assert.equal(guest.backend.presenceArms.length, 2);
  assert.equal(store.value.teamBingoV1.rooms.ROOM.participants.guest.online, true);
  assert.equal(store.value.teamBingoV1.rooms.ROOM.seats.blue0.online, true);
});

test("a stale heartbeat cannot recreate a participant after its seat was reclaimed", async () => {
  const store = createStore();
  const staleGuest = createCoordinator(store, "guest", "player", "blue");
  staleGuest.seatKey = "guest";
  staleGuest.roomUnsubscribe = () => {};
  staleGuest.updateSessionUi = () => {};
  staleGuest.showLobby = () => {};
  staleGuest.bridge.onRoomLeft = () => {};
  staleGuest.storeSeatReclaimToken("ROOM", "guest", "seat-token");
  const room = store.value.teamBingoV1.rooms.ROOM;
  delete room.participants.guest;
  room.participants["guest-new"] = {
    uid: "guest-new",
    role: "player",
    team: "blue",
    memberName: "Guest",
    online: true
  };
  room.seats = {
    guest: { uid: "guest-new", team: "blue", online: true }
  };
  const previousSetInterval = window.setInterval;
  const previousClearInterval = window.clearInterval;
  let heartbeatTick = null;
  window.setInterval = (callback) => {
    heartbeatTick = callback;
    return 1;
  };
  window.clearInterval = () => {};

  try {
    staleGuest.startHeartbeat();
    assert.equal(typeof heartbeatTick, "function");
    await heartbeatTick();
    await new Promise((resolve) => setTimeout(resolve, 5));

    assert.equal(store.value.teamBingoV1.rooms.ROOM.participants.guest, undefined);
    assert.equal(store.value.teamBingoV1.rooms.ROOM.seats.guest.uid, "guest-new");
    assert.equal(staleGuest.roomId, "");
    assert.equal(staleGuest.readSeatReclaimToken("ROOM", "guest"), "seat-token");
  } finally {
    staleGuest.heartbeatTimer = 0;
    window.setInterval = previousSetInterval;
    window.clearInterval = previousClearInterval;
  }
});

test("the room master can kick a participant and block immediate re-entry", async () => {
  const store = createStore();
  store.value.teamBingoV1.rooms.ROOM.seats = {
    guest: { uid: "guest", deviceId: "device-guest", name: "Guest", team: "blue", online: true }
  };
  const master = createCoordinator(store, "master", "master", "red");
  const previousConfirm = window.confirm;
  const previousError = console.error;
  window.confirm = () => true;
  console.error = () => {};

  try {
    assert.equal(await master.kickParticipant("guest"), true);
    const room = store.value.teamBingoV1.rooms.ROOM;
    assert.equal(room.participants.guest, undefined);
    assert.equal(room.seats.guest, undefined);
    assert.equal(room.kickedUids.guest.uid, "guest");

    const kicked = prepareJoinCoordinator(store, "guest", "device-guest");
    await kicked.joinRoom("ROOM", { name: "Guest", team: "blue", spectator: false });
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(store.value.teamBingoV1.rooms.ROOM.participants.guest, undefined);
    assert.match(kicked.lastError, /^JOIN ERROR:/);
  } finally {
    window.confirm = previousConfirm;
    console.error = previousError;
  }
});

test("explicit leave cancels disconnect tracking before removing the participant", async () => {
  const store = createStore();
  const room = store.value.teamBingoV1.rooms.ROOM;
  room.seats = { blue0: { uid: "guest", online: true } };
  store.value.teamBingoV1.statsWriters = {
    guest: { uid: "guest", roomId: "ROOM", updatedAt: Date.now() }
  };
  const guest = createCoordinator(store, "guest", "player", "blue");
  guest.seatKey = "blue0";
  guest.connectionUnsubscribe = () => {};
  guest.presenceRefreshPromise = null;
  guest.roomUnsubscribe = () => {};
  guest.stopHeartbeat = () => { order.push("stop-heartbeat"); };
  guest.updateSessionUi = () => {};
  guest.showLobby = () => {};
  guest.bridge.onRoomLeft = () => {};
  const order = [];
  const clearPresence = guest.backend.clearPresenceDisconnect.bind(guest.backend);
  guest.backend.clearPresenceDisconnect = async () => {
    order.push("clear");
    return clearPresence();
  };
  const transact = guest.backend.transaction.bind(guest.backend);
  guest.backend.transaction = async (...args) => {
    order.push("transaction");
    return transact(...args);
  };

  const left = await guest.leaveRoom();

  assert.equal(left, true);
  assert.ok(order.indexOf("stop-heartbeat") < order.indexOf("transaction"));
  assert.ok(order.indexOf("clear") < order.indexOf("transaction"));
  assert.equal(guest.backend.presenceClearCount, 1);
  assert.equal(store.value.teamBingoV1.rooms.ROOM.participants.guest, undefined);
  assert.equal(store.value.teamBingoV1.rooms.ROOM.seats.blue0, undefined);
  assert.equal(store.value.teamBingoV1.statsWriters.guest, undefined);
});

test("duplicate leave requests share no overlapping room cleanup", async () => {
  const store = createStore();
  const guest = createCoordinator(store, "guest", "player", "blue");
  let releaseCleanup = null;
  let cleanupCalls = 0;
  guest.leaveRoomInternal = async () => {
    cleanupCalls += 1;
    return new Promise((resolve) => { releaseCleanup = resolve; });
  };

  const firstLeave = guest.leaveRoom();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const secondLeave = await guest.leaveRoom();

  assert.equal(secondLeave, false);
  assert.equal(cleanupCalls, 1);
  releaseCleanup(true);
  assert.equal(await firstLeave, true);
  assert.equal(guest.leavingRoom, false);
});

test("a failed leave keeps the session and re-enables reconnect tracking", async () => {
  const store = createStore();
  const guest = createCoordinator(store, "guest", "player", "blue");
  guest.connectionUnsubscribe = () => {};
  guest.presenceRefreshPromise = null;
  let heartbeatRestarted = false;
  guest.stopHeartbeat = () => {};
  guest.startHeartbeat = () => { heartbeatRestarted = true; };
  guest.backend.transaction = async () => { throw new Error("network unavailable"); };

  const left = await guest.leaveRoom();

  assert.equal(left, false);
  assert.equal(guest.roomId, "ROOM");
  assert.equal(typeof guest.backend.connectionCallback, "function");
  assert.equal(heartbeatRestarted, true);
  assert.match(guest.lastError, /^LEAVE ERROR: network unavailable$/);
  assert.equal(store.value.teamBingoV1.rooms.ROOM.participants.guest.online, true);
});

test("a leave is aborted when disconnect reservations cannot be canceled", async () => {
  const store = createStore();
  const guest = createCoordinator(store, "guest", "player", "blue");
  guest.connectionUnsubscribe = () => {};
  guest.presenceRefreshPromise = null;
  let heartbeatRestarted = false;
  let transactionCalled = false;
  guest.stopHeartbeat = () => {};
  guest.startHeartbeat = () => { heartbeatRestarted = true; };
  guest.backend.clearPresenceDisconnect = async () => false;
  guest.backend.transaction = async () => {
    transactionCalled = true;
    return { committed: true, value: null };
  };

  const left = await guest.leaveRoom();

  assert.equal(left, false);
  assert.equal(transactionCalled, false);
  assert.equal(heartbeatRestarted, true);
  assert.equal(guest.roomId, "ROOM");
  assert.match(guest.lastError, /^LEAVE ERROR: 接続状態の解除に失敗しました/);
});

test("a failed room close keeps the master attached and reconnectable", async () => {
  const store = createStore();
  const master = createCoordinator(store, "master", "master", "red");
  master.connectionUnsubscribe = () => {};
  master.presenceRefreshPromise = null;
  let heartbeatRestarted = false;
  master.stopHeartbeat = () => {};
  master.startHeartbeat = () => { heartbeatRestarted = true; };
  master.backend.update = async () => { throw new Error("close denied"); };

  const closed = await master.closeRoom();

  assert.equal(closed, false);
  assert.equal(master.roomId, "ROOM");
  assert.equal(typeof master.backend.connectionCallback, "function");
  assert.equal(heartbeatRestarted, true);
  assert.match(master.lastError, /^ROOM CLOSE ERROR: close denied$/);
  assert.ok(store.value.teamBingoV1.rooms.ROOM);
});

test("a former master restores as a player when handover wins the reload race", async () => {
  const store = createStore();
  const room = store.value.teamBingoV1.rooms.ROOM;
  room.seats = { red0: { uid: "master", deviceId: "device-master", team: "red", online: false } };
  room.participants.master.online = false;
  const formerMaster = createCoordinator(store, "master", "master", "red");
  formerMaster.deviceId = "device-master";
  formerMaster.updateSessionUi = () => {};
  formerMaster.hideLobby = () => {};
  formerMaster.enterRoom = async (roomId, restoredRoom) => {
    formerMaster.roomId = roomId;
    formerMaster.room = clone(restoredRoom);
  };
  const transact = formerMaster.backend.transaction.bind(formerMaster.backend);
  let handoverApplied = false;
  formerMaster.backend.transaction = async (path, updater) => {
    if (!handoverApplied && path.endsWith("/rooms/ROOM")) {
      handoverApplied = true;
      store.value.teamBingoV1.rooms.ROOM.meta.masterUid = "guest";
      store.value.teamBingoV1.rooms.ROOM.participants.guest.role = "master";
    }
    return transact(path, updater);
  };
  sessionStorage.clear();
  sessionStorage.setItem("teamBingo.onlineSession.v1", JSON.stringify({
    roomId: "ROOM",
    role: "master",
    team: "red",
    memberName: "Master",
    seatKey: "red0"
  }));

  const restored = await formerMaster.restoreSession();

  assert.equal(restored, true);
  assert.equal(formerMaster.role, "player");
  assert.equal(store.value.teamBingoV1.rooms.ROOM.meta.masterUid, "guest");
  assert.equal(store.value.teamBingoV1.rooms.ROOM.participants.master.role, "player");
});

test("an online participant takes over after the master disconnect grace period", async () => {
  const store = createStore();
  const room = store.value.teamBingoV1.rooms.ROOM;
  room.participants.master.online = false;
  room.participants.master.disconnectedAt = Date.now() - 31_000;
  room.participants.guest.joinedAt = Date.now() - 20_000;
  const guest = createCoordinator(store, "guest", "player", "blue");
  guest.config.masterHandoverSeconds = 30;

  await guest.tryMasterHandover();

  assert.equal(store.value.teamBingoV1.rooms.ROOM.meta.masterUid, "guest");
  assert.equal(store.value.teamBingoV1.rooms.ROOM.participants.master.role, "player");
  assert.equal(store.value.teamBingoV1.rooms.ROOM.participants.guest.role, "master");
  assert.equal(store.value.teamBingoV1.lobby.ROOM.phase, "playing");
});

test("remote presentation events play once in sequence and skip the local echo", () => {
  const store = createStore();
  const guest = createCoordinator(store, "guest", "player", "blue");
  const played = [];
  guest.lastEventSeq = 0;
  guest.localActionIds.add("local-action");
  guest.applyRoom = OnlineCoordinator.prototype.applyRoom.bind(guest);
  guest.updateSessionUi = () => {};
  guest.scheduleMasterHandover = () => {};
  guest.bridge.applyOnlineSetupSnapshot = () => {};
  guest.bridge.applyOnlineGameSnapshot = () => {};
  guest.bridge.playOnlineEvent = (event) => played.push(`${event.seq}:${event.type}`);
  const room = createRoom();
  room.meta.eventSeq = 3;
  room.events = {
    3: { actionId: "remote-3", type: "victory" },
    1: { actionId: "local-action", type: "toggle-cell" },
    2: { actionId: "remote-2", type: "reach" }
  };
  sessionStorage.clear();

  guest.applyRoom(room);

  assert.deepEqual(played, ["2:reach", "3:victory"]);
  assert.equal(guest.localActionIds.has("local-action"), false);
  assert.equal(guest.lastEventSeq, 3);
  assert.equal(sessionStorage.getItem("teamBingo.lastEvent.ROOM"), "3");
});

test("presence-only room updates do not rebuild unchanged setup and game snapshots", () => {
  const store = createStore();
  const guest = createCoordinator(store, "guest", "player", "blue");
  const applied = { setup: 0, game: 0 };
  guest.applyRoom = OnlineCoordinator.prototype.applyRoom.bind(guest);
  guest.updateSessionUi = () => {};
  guest.scheduleMasterHandover = () => {};
  guest.bridge.applyOnlineSetupSnapshot = () => { applied.setup += 1; };
  guest.bridge.applyOnlineGameSnapshot = () => { applied.game += 1; };
  const room = createRoom();

  guest.applyRoom(room);
  const presenceOnlyUpdate = clone(room);
  presenceOnlyUpdate.participants.master.lastSeenAt = Date.now() + 30_000;
  guest.applyRoom(presenceOnlyUpdate);

  assert.deepEqual(applied, { setup: 1, game: 1 });
});

test("a remote HYPE event is delivered exactly once to another participant", () => {
  const store = createStore();
  const guest = createCoordinator(store, "guest", "player", "blue");
  const played = [];
  guest.applyRoom = OnlineCoordinator.prototype.applyRoom.bind(guest);
  guest.updateSessionUi = () => {};
  guest.scheduleMasterHandover = () => {};
  guest.bridge.applyOnlineSetupSnapshot = () => {};
  guest.bridge.applyOnlineGameSnapshot = () => {};
  guest.bridge.playOnlineEvent = (event) => played.push(event.type);
  guest.lastEventSeq = 0;
  const room = createRoom();
  room.meta.eventSeq = 1;
  room.events = {
    1: { actionId: "master-hype", type: "hype-voice", effects: ["hype-voice"] }
  };

  assert.equal(guest.localActionIds.has("master-hype"), false);
  guest.applyRoom(room);
  guest.applyRoom(room);

  assert.deepEqual(played, ["hype-voice"]);
  assert.equal(guest.lastEventSeq, 1);
});

test("a remote victory event is delivered once with its authoritative snapshot", () => {
  const store = createStore();
  const guest = createCoordinator(store, "guest", "player", "blue");
  const played = [];
  guest.applyRoom = OnlineCoordinator.prototype.applyRoom.bind(guest);
  guest.updateSessionUi = () => {};
  guest.scheduleMasterHandover = () => {};
  guest.bridge.applyOnlineSetupSnapshot = () => {};
  guest.bridge.applyOnlineGameSnapshot = () => {};
  guest.bridge.playOnlineEvent = (event) => played.push(clone(event));
  guest.lastEventSeq = 0;
  const room = createRoom();
  const victory = {
    team: "red",
    victoryKind: "comeback",
    mvp: { name: "Master", imageId: 53, playerKey: "master" },
    presentation: { timeline: [{ kind: "commentary", main: "VICTORY!", sub: "COMEBACK", duration: 12000 }] }
  };
  room.game.gameStarted = true;
  room.game.winner = "red";
  room.lastVictory = clone(victory);
  room.meta.eventSeq = 1;
  room.events = {
    1: {
      actionId: "master-victory",
      type: "toggle-cell",
      effects: ["victory"],
      victory: clone(victory)
    }
  };

  guest.applyRoom(room);
  guest.applyRoom(room);

  assert.equal(played.length, 1);
  assert.deepEqual(played[0].effects, ["victory"]);
  assert.deepEqual(played[0].victory, victory);
  assert.equal(guest.lastEventSeq, 1);
});

test("room updates received during an action keep the newest pending snapshot", () => {
  const store = createStore();
  const guest = createCoordinator(store, "guest", "player", "blue");
  guest.busy = true;
  const first = createRoom();
  const second = createRoom();
  first.meta.revision = 1;
  second.meta.revision = 2;

  guest.onRoomValue(first);
  guest.onRoomValue(second);

  assert.equal(guest.pendingRoom.meta.revision, 2);
  assert.equal(guest.room.meta.revision, 0);
});

test("rapid follow-up actions never subtract another client ranking entry", async () => {
  const store = createStore();
  store.value.teamBingoV1.globalStats.ranking = { 69: 1 };
  const master = createCoordinator(store, "master", "master", "red");

  const open = (index, characterId) => master.requestAction(
    { type: "toggle-cell", payload: { team: "red", index, expectedMarked: false } },
    () => {
      master.testState.game.red.marked[index] = true;
      master.testState.stats.ranking[characterId] = (master.testState.stats.ranking[characterId] || 0) + 1;
      adjustFixedTestOpen(master.testState.stats, characterId, 1);
    }
  );

  assert.equal(await open(0, 53), true);
  assert.equal(await open(1, 54), true);
  assert.deepEqual(store.value.teamBingoV1.globalStats.ranking, { 53: 1, 54: 1, 69: 1 });
});

test("a long alternating run keeps room revisions and reversible rankings consistent", async () => {
  const store = createStore();
  store.value.teamBingoV1.rooms.ROOM.game.red.marked = Array(25).fill(false);
  store.value.teamBingoV1.rooms.ROOM.game.blue.marked = Array(25).fill(false);
  const master = createCoordinator(store, "master", "master", "red");
  const guest = createCoordinator(store, "guest", "player", "blue");

  const toggle = (coordinator, team, index, characterId, opened) => coordinator.requestAction(
    { type: "toggle-cell", payload: { team, index, expectedMarked: !opened } },
    () => {
      coordinator.testState.game[team].marked[index] = opened;
      const ranking = coordinator.testState.stats.ranking;
      const next = (ranking[characterId] || 0) + (opened ? 1 : -1);
      if (next > 0) ranking[characterId] = next;
      else delete ranking[characterId];
      adjustFixedTestOpen(coordinator.testState.stats, characterId, opened ? 1 : -1, team === "blue" ? "えだ" : "ジャン");
    }
  );

  for (let index = 0; index < 20; index += 1) {
    const results = await Promise.all([
      toggle(master, "red", index, 100 + index, true),
      toggle(guest, "blue", index, 200 + index, true)
    ]);
    assert.deepEqual(results, [true, true]);
  }
  for (let index = 0; index < 10; index += 1) {
    const results = await Promise.all([
      toggle(master, "red", index, 100 + index, false),
      toggle(guest, "blue", index, 200 + index, false)
    ]);
    assert.deepEqual(results, [true, true]);
  }

  const room = store.value.teamBingoV1.rooms.ROOM;
  assert.equal(room.meta.revision, 60);
  assert.equal(room.meta.eventSeq, 60);
  assert.equal(room.game.red.marked.filter(Boolean).length, 10);
  assert.equal(room.game.blue.marked.filter(Boolean).length, 10);
  assert.equal(Object.keys(store.value.teamBingoV1.globalStats.ranking).length, 20);
  for (let index = 0; index < 10; index += 1) {
    assert.equal(store.value.teamBingoV1.globalStats.ranking[100 + index], undefined);
    assert.equal(store.value.teamBingoV1.globalStats.ranking[200 + index], undefined);
  }
  for (let index = 10; index < 20; index += 1) {
    assert.equal(store.value.teamBingoV1.globalStats.ranking[100 + index], 1);
    assert.equal(store.value.teamBingoV1.globalStats.ranking[200 + index], 1);
  }
});

test("an occupied seat is held, then becomes joinable after the disconnect timeout", async () => {
  const store = createStore();
  delete store.value.teamBingoV1.rooms.ROOM.participants.guest;
  const first = prepareJoinCoordinator(store, "guest-a", "device-a");
  const second = prepareJoinCoordinator(store, "guest-b", "device-b");
  const originalError = console.error;
  console.error = () => {};

  try {
    await first.joinRoom("ROOM", { name: "Guest", team: "blue", spectator: false });
    assert.equal(store.value.teamBingoV1.rooms.ROOM.seats.guest.uid, "guest-a");

    await second.joinRoom("ROOM", { name: "Guest", team: "blue", spectator: false });
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(store.value.teamBingoV1.rooms.ROOM.seats.guest.uid, "guest-a");
    assert.match(second.lastError, /^JOIN ERROR:/);

    const room = store.value.teamBingoV1.rooms.ROOM;
    room.seats.guest.online = false;
    room.seats.guest.disconnectedAt = Date.now() - 61_000;
    room.participants["guest-a"].online = false;
    room.participants["guest-a"].disconnectedAt = Date.now() - 61_000;
    second.lastError = "";
    await second.joinRoom("ROOM", { name: "Guest", team: "blue", spectator: false });
    assert.equal(store.value.teamBingoV1.rooms.ROOM.seats.guest.uid, "guest-b");
    assert.equal(store.value.teamBingoV1.rooms.ROOM.participants["guest-a"], undefined);
    assert.equal(second.lastError, "");
  } finally {
    console.error = originalError;
  }
});

test("the same browser can reclaim a seat after anonymous auth changes", async () => {
  const store = createStore();
  delete store.value.teamBingoV1.rooms.ROOM.participants.guest;
  const first = prepareJoinCoordinator(store, "guest-a", "shared-device");
  const replacement = prepareJoinCoordinator(store, "guest-b", "shared-device");

  await first.joinRoom("ROOM", { name: "Guest", team: "blue", spectator: false });
  await replacement.joinRoom("ROOM", { name: "Guest", team: "blue", spectator: false });

  const room = store.value.teamBingoV1.rooms.ROOM;
  assert.equal(room.seats.guest.uid, "guest-b");
  assert.equal(room.participants["guest-a"], undefined);
  assert.equal(room.participants["guest-b"].memberName, "Guest");
});

test("a reopened tab can immediately reclaim its offline seat with a seat token", async () => {
  const store = createStore();
  const room = store.value.teamBingoV1.rooms.ROOM;
  delete room.participants.guest;
  room.participants["guest-old"] = {
    uid: "guest-old",
    role: "player",
    team: "blue",
    memberName: "Guest",
    online: false,
    disconnectedAt: Date.now()
  };
  room.seats = {
    guest: {
      uid: "guest-old",
      deviceId: "closed-tab",
      name: "Guest",
      team: "blue",
      online: false,
      disconnectedAt: Date.now(),
      reclaimToken: "seat-token"
    }
  };
  const reopened = prepareJoinCoordinator(store, "guest-new", "new-tab");
  reopened.storeSeatReclaimToken("ROOM", "guest", "seat-token");

  await reopened.joinRoom("ROOM", { name: "Guest", team: "blue", spectator: false });

  const updated = store.value.teamBingoV1.rooms.ROOM;
  assert.equal(updated.seats.guest.uid, "guest-new");
  assert.equal(updated.seats.guest.reclaimToken, "seat-token");
  assert.equal(updated.participants["guest-old"], undefined);
  assert.equal(updated.participants["guest-new"].memberName, "Guest");
  assert.equal(reopened.lastError, undefined);
});

test("a seat token never steals a seat that is still online", async () => {
  const store = createStore();
  const room = store.value.teamBingoV1.rooms.ROOM;
  delete room.participants.guest;
  room.participants["guest-old"] = {
    uid: "guest-old",
    role: "player",
    team: "blue",
    memberName: "Guest",
    online: true
  };
  room.seats = {
    guest: {
      uid: "guest-old",
      deviceId: "active-tab",
      name: "Guest",
      team: "blue",
      online: true,
      reclaimToken: "seat-token"
    }
  };
  const otherTab = prepareJoinCoordinator(store, "guest-new", "new-tab");
  otherTab.storeSeatReclaimToken("ROOM", "guest", "seat-token");
  const originalError = console.error;
  console.error = () => {};

  try {
    await otherTab.joinRoom("ROOM", { name: "Guest", team: "blue", spectator: false });
    await new Promise((resolve) => setTimeout(resolve, 0));

    assert.equal(store.value.teamBingoV1.rooms.ROOM.seats.guest.uid, "guest-old");
    assert.equal(store.value.teamBingoV1.rooms.ROOM.participants["guest-new"], undefined);
    assert.match(otherTab.lastError, /^JOIN ERROR:/);
  } finally {
    console.error = originalError;
  }
});

test("reclaiming an offline master seat transfers master ownership to the new uid", async () => {
  const store = createStore();
  const room = store.value.teamBingoV1.rooms.ROOM;
  delete room.participants.master;
  room.meta.masterUid = "master-old";
  room.participants["master-old"] = {
    uid: "master-old",
    role: "master",
    team: "red",
    memberName: "Master",
    online: false,
    disconnectedAt: Date.now()
  };
  room.seats = {
    master: {
      uid: "master-old",
      deviceId: "closed-tab",
      name: "Master",
      team: "red",
      online: false,
      disconnectedAt: Date.now(),
      reclaimToken: "master-seat-token"
    }
  };
  const reopened = prepareJoinCoordinator(store, "master-new", "new-tab");
  reopened.storeSeatReclaimToken("ROOM", "master", "master-seat-token");

  await reopened.joinRoom("ROOM", { name: "Master", team: "red", spectator: false });

  const updated = store.value.teamBingoV1.rooms.ROOM;
  assert.equal(updated.meta.masterUid, "master-new");
  assert.equal(updated.participants["master-old"], undefined);
  assert.equal(updated.participants["master-new"].role, "master");
  assert.equal(updated.seats.master.uid, "master-new");
  assert.equal(reopened.role, "master");
});

test("a second tab with the same uid cannot replace the active master seat", async () => {
  const store = createStore();
  const room = store.value.teamBingoV1.rooms.ROOM;
  room.participants.master.deviceId = "shared-device";
  room.seats = {
    master: {
      uid: "master",
      deviceId: "shared-device",
      name: "Master",
      team: "red",
      online: true,
      joinedAt: Date.now(),
      lastSeenAt: Date.now()
    }
  };
  const secondTab = prepareJoinCoordinator(store, "master", "shared-device");
  const originalError = console.error;
  console.error = () => {};

  try {
    await secondTab.joinRoom("ROOM", { name: "Guest", team: "blue", spectator: false });
    await new Promise((resolve) => setTimeout(resolve, 0));

    assert.equal(room.seats.master.uid, "master");
    assert.equal(room.seats.guest, undefined);
    assert.equal(room.participants.master.role, "master");
    assert.equal(room.participants.master.memberName, "Master");
    assert.match(secondTab.lastError, /^JOIN ERROR:/);
  } finally {
    console.error = originalError;
  }
});

test("the active master can reconnect to the same seat without being demoted", async () => {
  const store = createStore();
  const room = store.value.teamBingoV1.rooms.ROOM;
  room.participants.master.deviceId = "shared-device";
  room.seats = {
    master: {
      uid: "master",
      deviceId: "shared-device",
      name: "Master",
      team: "red",
      online: true,
      joinedAt: Date.now(),
      lastSeenAt: Date.now()
    }
  };
  const secondTab = prepareJoinCoordinator(store, "master", "shared-device");

  await secondTab.joinRoom("ROOM", { name: "Master", team: "red", spectator: false });

  const updatedRoom = store.value.teamBingoV1.rooms.ROOM;
  assert.equal(updatedRoom.participants.master.role, "master");
  assert.equal(secondTab.role, "master");
  assert.equal(secondTab.memberName, "Master");
  assert.equal(updatedRoom.seats.master.uid, "master");
});

test("a delayed state sync never overwrites a newer remote action", async () => {
  const store = createStore();
  const master = createCoordinator(store, "master", "master", "red");
  const played = [];
  master.applyRoom = OnlineCoordinator.prototype.applyRoom.bind(master);
  master.updateSessionUi = () => {};
  master.scheduleMasterHandover = () => {};
  master.bridge.playOnlineEvent = (event) => played.push(event.type);
  master.lastEventSeq = 0;
  const room = store.value.teamBingoV1.rooms.ROOM;
  room.lock = { actionId: "remote-lock", uid: "guest", expiresAt: Date.now() + 5000 };

  setTimeout(() => {
    room.game.blue.marked[1] = true;
    room.meta.revision = 1;
    room.meta.eventSeq = 1;
    room.events[1] = { actionId: "remote-action", type: "toggle-cell" };
    room.lock = null;
  }, 20);

  const synced = await master.syncCurrentState("match-ready");

  assert.equal(synced, false);
  assert.equal(store.value.teamBingoV1.rooms.ROOM.meta.revision, 1);
  assert.equal(store.value.teamBingoV1.rooms.ROOM.game.blue.marked[1], true);
  assert.equal(store.value.teamBingoV1.rooms.ROOM.events[2], undefined);
  assert.deepEqual(played, ["toggle-cell"]);
});

test("rejoining a long-running room does not replay hundreds of old effects", async () => {
  const store = createStore();
  const room = store.value.teamBingoV1.rooms.ROOM;
  room.meta.eventSeq = 250;
  room.events = Object.fromEntries(
    Array.from({ length: 200 }, (_, offset) => {
      const sequence = offset + 51;
      return [sequence, {
        actionId: `action-${sequence}`,
        type: "toggle-cell",
        createdAt: Date.now(),
        presentation: sequence === 250 ? {
          timeline: [{ kind: "commentary", main: "CURRENT LIVE", sub: "RESTORED", duration: 10_000, faceIndex: 1 }]
        } : { timeline: [] }
      }];
    })
  );
  const guest = createCoordinator(store, "guest", "player", "blue");
  const played = [];
  const restoredCommentary = [];
  guest.applyRoom = OnlineCoordinator.prototype.applyRoom.bind(guest);
  guest.updateSessionUi = () => {};
  guest.scheduleMasterHandover = () => {};
  guest.subscribeGlobalStats = () => {};
  guest.startHeartbeat = () => {};
  guest.importLegacyStats = async () => {};
  guest.bridge.playOnlineEvent = (event) => played.push(event.seq);
  guest.bridge.restoreOnlineCommentary = (snapshot) => restoredCommentary.push(snapshot);
  sessionStorage.clear();
  sessionStorage.setItem("teamBingo.lastEvent.ROOM", "1");

  await guest.enterRoom("ROOM", clone(room));

  assert.equal(guest.lastEventSeq, 250);
  assert.deepEqual(played, []);
  assert.equal(restoredCommentary.length, 1);
  assert.equal(restoredCommentary[0].main, "CURRENT LIVE");
  assert.equal(restoredCommentary[0].sub, "RESTORED");
  assert.equal(restoredCommentary[0].remainingMs > 0, true);
  assert.equal(sessionStorage.getItem("teamBingo.lastEvent.ROOM"), "250");
});

test("a resumed tab skips a trimmed event backlog and restores only the current result", () => {
  const store = createStore();
  const guest = createCoordinator(store, "guest", "player", "blue");
  const played = [];
  const victories = [];
  guest.applyRoom = OnlineCoordinator.prototype.applyRoom.bind(guest);
  guest.updateSessionUi = () => {};
  guest.scheduleMasterHandover = () => {};
  guest.bridge.playOnlineEvent = (event) => played.push(event.seq);
  guest.bridge.showOnlineVictorySnapshot = (game, victory) => victories.push({ game, victory });
  guest.lastEventSeq = 1;
  const room = createRoom();
  room.meta.eventSeq = 250;
  room.game.winner = "blue";
  room.lastVictory = { team: "blue", victoryKind: "normal" };
  room.events = Object.fromEntries(
    Array.from({ length: 200 }, (_, offset) => {
      const sequence = offset + 51;
      return [sequence, { actionId: `action-${sequence}`, type: sequence === 250 ? "victory" : "toggle-cell" }];
    })
  );

  guest.applyRoom(room);

  assert.deepEqual(played, []);
  assert.equal(victories.length, 1);
  assert.equal(victories[0].victory.team, "blue");
  assert.equal(guest.lastEventSeq, 250);
});

test("joining a room in setup never restores a stale victory result", () => {
  const store = createStore();
  const guest = createCoordinator(store, "guest", "player", "blue");
  const victories = [];
  guest.applyRoom = OnlineCoordinator.prototype.applyRoom.bind(guest);
  guest.updateSessionUi = () => {};
  guest.scheduleMasterHandover = () => {};
  guest.bridge.showOnlineVictorySnapshot = (game, victory) => victories.push({ game, victory });
  const room = createRoom();
  room.game.gameStarted = false;
  room.game.winner = "red";
  room.lastVictory = { team: "red", victoryKind: "normal" };

  guest.applyRoom(room, { initial: true });

  assert.deepEqual(victories, []);
});

test("a large contiguous backlog plays only its latest live event", () => {
  const store = createStore();
  const guest = createCoordinator(store, "guest", "player", "blue");
  const played = [];
  guest.applyRoom = OnlineCoordinator.prototype.applyRoom.bind(guest);
  guest.updateSessionUi = () => {};
  guest.scheduleMasterHandover = () => {};
  guest.bridge.playOnlineEvent = (event) => played.push(event.seq);
  guest.lastEventSeq = 50;
  const room = createRoom();
  room.meta.eventSeq = 70;
  room.events = Object.fromEntries(
    Array.from({ length: 20 }, (_, offset) => {
      const sequence = offset + 51;
      return [sequence, { actionId: `action-${sequence}`, type: "toggle-cell" }];
    })
  );

  guest.applyRoom(room);

  assert.deepEqual(played, [70]);
  assert.equal(guest.lastEventSeq, 70);
});

test("a large backlog never replays the latest local action", () => {
  const store = createStore();
  const guest = createCoordinator(store, "guest", "player", "blue");
  const played = [];
  guest.applyRoom = OnlineCoordinator.prototype.applyRoom.bind(guest);
  guest.updateSessionUi = () => {};
  guest.scheduleMasterHandover = () => {};
  guest.bridge.playOnlineEvent = (event) => played.push(event.seq);
  guest.lastEventSeq = 50;
  guest.localActionIds.add("local-70");
  const room = createRoom();
  room.meta.eventSeq = 70;
  room.events = Object.fromEntries(
    Array.from({ length: 20 }, (_, offset) => {
      const sequence = offset + 51;
      return [sequence, {
        actionId: sequence === 70 ? "local-70" : `remote-${sequence}`,
        type: "toggle-cell"
      }];
    })
  );

  guest.applyRoom(room);

  assert.deepEqual(played, []);
  assert.equal(guest.localActionIds.size, 0);
  assert.equal(guest.lastEventSeq, 70);
});

test("room history retains only the newest bounded event and action windows", async () => {
  const store = createStore();
  const master = createCoordinator(store, "master", "master", "red");

  for (let sequence = 1; sequence <= 320; sequence += 1) {
    const actionId = `action-${sequence}`;
    const room = store.value.teamBingoV1.rooms.ROOM;
    room.lock = { actionId, uid: "master", expiresAt: Date.now() + 1000 };
    const committed = await master.commitAction(
      actionId,
      { type: "state-sync", payload: {} },
      room.game,
      { type: "state-sync", payload: { sequence } },
      sequence - 1
    );
    assert.equal(committed, true);
  }

  const room = store.value.teamBingoV1.rooms.ROOM;
  const eventKeys = Object.keys(room.events).map(Number).sort((a, b) => a - b);
  assert.equal(room.meta.eventSeq, 320);
  assert.equal(room.meta.revision, 320);
  assert.equal(eventKeys.length, 48);
  assert.equal(eventKeys[0], 273);
  assert.equal(eventKeys.at(-1), 320);
  assert.equal(Object.keys(room.processedActions).length, 120);
  assert.equal(room.processedActions["action-1"], undefined);
  assert.equal(typeof room.processedActions["action-320"], "number");
});

test("a departing master hands control to a player, never an older spectator", async () => {
  const store = createStore();
  const room = store.value.teamBingoV1.rooms.ROOM;
  room.participants.spectator = {
    uid: "spectator",
    role: "spectator",
    team: "",
    memberName: "",
    online: true,
    joinedAt: 1
  };
  room.participants.guest.joinedAt = 2;
  const master = createCoordinator(store, "master", "master", "red");
  master.roomUnsubscribe = () => {};
  master.stopHeartbeat = () => {};
  master.updateSessionUi = () => {};
  master.showLobby = () => {};
  master.bridge.onRoomLeft = () => {};

  await master.leaveRoom({ switching: true });

  const updated = store.value.teamBingoV1.rooms.ROOM;
  assert.equal(updated.meta.masterUid, "guest");
  assert.equal(updated.participants.guest.role, "master");
  assert.equal(updated.participants.spectator.role, "spectator");
  assert.equal(updated.participants.master, undefined);
});

test("a replacement master can start the next match after handover", async () => {
  const store = createStore();
  const master = createCoordinator(store, "master", "master", "red");
  master.roomUnsubscribe = () => {};
  master.stopHeartbeat = () => {};
  master.updateSessionUi = () => {};
  master.showLobby = () => {};
  master.bridge.onRoomLeft = () => {};

  assert.equal(await master.leaveRoom({ switching: true }), true);

  const replacement = createCoordinator(store, "guest", "player", "blue");
  replacement.applyRoom(store.value.teamBingoV1.rooms.ROOM);
  const started = await replacement.requestAction(
    { type: "start-game", masterOnly: true, payload: {} },
    () => {
      replacement.testState.game.gameStarted = true;
      replacement.testState.game.inputLocked = true;
      replacement.testState.game.winner = null;
    }
  );

  const room = store.value.teamBingoV1.rooms.ROOM;
  assert.equal(started, true);
  assert.equal(room.meta.masterUid, "guest");
  assert.equal(room.participants.guest.role, "master");
  assert.equal(room.game.gameStarted, true);
  assert.equal(room.events[1].type, "start-game");
});

test("a departing player leaves the lobby refresh to the active master", async () => {
  const store = createStore();
  const guest = createCoordinator(store, "guest", "player", "blue");
  guest.roomUnsubscribe = () => {};
  guest.stopHeartbeat = () => {};
  guest.updateSessionUi = () => {};
  guest.showLobby = () => {};
  guest.bridge.onRoomLeft = () => {};
  let published = 0;
  guest.publishLobbySummary = async () => { published += 1; };

  assert.equal(await guest.leaveRoom({ switching: true }), true);
  assert.equal(store.value.teamBingoV1.rooms.ROOM.participants.guest, undefined);
  assert.equal(published, 0);
});

test("a departing master closes the room when no player can take over", async () => {
  const store = createStore();
  const room = store.value.teamBingoV1.rooms.ROOM;
  delete room.participants.guest;
  room.participants.spectator = {
    uid: "spectator",
    role: "spectator",
    team: "",
    memberName: "",
    online: true,
    joinedAt: 1
  };
  store.value.teamBingoV1.lobby.ROOM = { active: true, phase: "playing", updatedAt: Date.now() };
  const master = createCoordinator(store, "master", "master", "red");
  master.roomUnsubscribe = () => {};
  master.stopHeartbeat = () => {};
  master.updateSessionUi = () => {};
  master.showLobby = () => {};
  master.bridge.onRoomLeft = () => {};

  await master.leaveRoom({ switching: true });

  assert.equal(store.value.teamBingoV1.rooms.ROOM, undefined);
  assert.equal(store.value.teamBingoV1.lobby.ROOM, undefined);
});

test("explicit room close removes both room data and lobby summary", async () => {
  const store = createStore();
  store.value.teamBingoV1.lobby.ROOM = { active: true, phase: "playing", updatedAt: Date.now() };
  const master = createCoordinator(store, "master", "master", "red");
  let leaveOptions = null;
  master.leaveRoom = async (options) => { leaveOptions = options; };

  await master.closeRoom();

  assert.equal(store.value.teamBingoV1.rooms.ROOM, undefined);
  assert.equal(store.value.teamBingoV1.lobby.ROOM, undefined);
  assert.deepEqual(leaveOptions, { remoteClosed: true });
});
