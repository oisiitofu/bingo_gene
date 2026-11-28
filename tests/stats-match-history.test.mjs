import test from "node:test";
import assert from "node:assert/strict";
import { applyStatsDelta, createCountBackupPayload } from "../online/online-room.js";

const { dayKey, merge, summarize } = globalThis.TeamBingoStatsMatchHistory;

function match(id, red, blue, winnerTeam, endedAt = "2026-11-29T03:00:00.000Z") {
  return { id, winnerTeam, endedAt, replay: { red: { members: red }, blue: { members: blue } } };
}

test("team rivalry combines reversed colors and roster order, keeping different lineups separate", () => {
  const first = match("one", ["ジャン", "えだ"], ["Kento"], "red");
  const second = match("two", ["Kento"], ["えだ", "ジャン"], "blue");
  const third = match("three", ["Kento"], ["ジャン", "えだ"], "red", "2026-11-29T04:00:00.000Z");
  const another = match("four", ["ジャン"], ["Kento"], "blue");
  const missingLineup = match("five", ["ジャン"], [], "red");
  const matches = merge([first], [first, second, third, another, missingLineup]);
  const result = summarize(matches, (name) => name);
  assert.equal(matches.length, 5);
  assert.equal(result.fixedRosterMatches, 4);
  assert.deepEqual(result.teamRivalries.map((record) => record.games), [3, 1]);
  const headToHead = result.teamRivalries[0];
  const score = Object.fromEntries(Object.entries(headToHead.players).map(([key, name]) => [name, headToHead.wins[key]]));
  assert.deepEqual(score, { "えだ / ジャン": 2, Kento: 1 });
  assert.equal(headToHead.players[headToHead.lastWinner], "Kento");
  assert.equal(result.individualRivalries.length, 2);
});

test("team rivalries exclude matches containing any non-fixed player without changing the original lineups", () => {
  const fixed = new Set(["ジャン", "えだ", "Kento"]);
  const matches = merge([
    match("fixed", ["ジャン", "えだ"], ["Kento"], "red"),
    match("mixed", ["ジャン", "Player 1"], ["Kento"], "blue"),
    match("generic", ["Player 1", "Player 4"], ["Player 2", "Player 3"], "red")
  ]);
  const result = summarize(matches, (name) => fixed.has(name) ? name : "");
  assert.equal(result.fixedRosterMatches, 1);
  assert.equal(result.teamRivalries.length, 1);
  assert.equal(result.teamRivalries[0].games, 1);
  assert.deepEqual(Object.values(result.teamRivalries[0].players), ["えだ / ジャン", "Kento"]);
  assert.equal(matches.length, 3);
});

test("archived results survive replay eviction and deduplicate by match id", () => {
  const history = Array.from({ length: 100 }, (_, index) => match(
    `old-${index}`, ["ジャン"], ["Kento"], "red",
    new Date(Date.UTC(2026, 6, 1 + index)).toISOString()
  ));
  const next = match("new", ["Kento"], ["ジャン"], "blue");
  let stats = applyStatsDelta({ playerStats: { recentMatches: history } }, { recentMatches: [next] });
  stats = applyStatsDelta(stats, { recentMatches: [next] });
  assert.equal(stats.playerStats.recentMatches.length, 100);
  assert.equal(stats.matchHistory.length, 101);
  assert.equal(summarize(stats.matchHistory, (name) => name).teamRivalries[0].games, 101);
  const exported = createCountBackupPayload(stats);
  assert.equal(exported.playerStats.matchHistory.length, 101);
  assert.equal(exported.playerStats.matchHistory.find((entry) => entry.id === "old-0")?.replay, undefined);

  const afterReset = applyStatsDelta({ ...stats, playerStatsResetAt: 99, playerStats: {} }, { recentMatches: [next] });
  assert.deepEqual(afterReset.matchHistory.map((entry) => entry.id), ["new"]);
});

test("dates switch at midnight in Japan, including the season boundary", () => {
  assert.equal(dayKey("2026-11-30T14:59:59.999Z"), "2026-11-30");
  assert.equal(dayKey("2026-11-30T15:00:00.000Z"), "2026-12-01");
  assert.equal(dayKey("invalid"), "");
});
