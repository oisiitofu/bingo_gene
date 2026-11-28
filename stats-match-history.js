(function (root) {
  "use strict";

  const jstDate = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit"
  });

  function dayKey(value) {
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? jstDate.format(date) : "";
  }

  function nameKey(name) {
    return name.trim().replace(/\s+/g, " ").toLocaleLowerCase("ja-JP");
  }

  function lineup(members) {
    const names = new Map();
    for (const member of Array.isArray(members) ? members : []) {
      if (typeof member !== "string" || !member.trim()) continue;
      const name = member.trim().replace(/\s+/g, " ");
      names.set(nameKey(name), name);
    }
    return [...names.keys()].sort().map((key) => names.get(key));
  }

  function merge(...sources) {
    const matches = new Map();
    for (const source of sources) {
      for (const match of Array.isArray(source) ? source : []) {
        const endedAt = match?.endedAt || match?.startedAt;
        if (!match?.id || typeof endedAt !== "string" || !Number.isFinite(Date.parse(endedAt))) continue;
        if (match.winnerTeam !== "red" && match.winnerTeam !== "blue") continue;
        const id = String(match.id);
        const previous = matches.get(id);
        const red = lineup(match.replay?.red?.members || match.red);
        const blue = lineup(match.replay?.blue?.members || match.blue);
        matches.set(id, {
          id,
          endedAt,
          winnerTeam: match.winnerTeam,
          mvpName: String(match.mvpName || previous?.mvpName || ""),
          red: red.length ? red : previous?.red || [],
          blue: blue.length ? blue : previous?.blue || [],
          fixedRoster: match.fixedRoster !== false && previous?.fixedRoster !== false
        });
      }
    }
    return [...matches.values()].sort((a, b) => Date.parse(b.endedAt) - Date.parse(a.endedAt) || a.id.localeCompare(b.id));
  }

  function restrictToFixedMembers(match, fixedMember) {
    const sourceRed = lineup(match.replay?.red?.members || match.red);
    const sourceBlue = lineup(match.replay?.blue?.members || match.blue);
    const red = lineup(sourceRed.map(fixedMember));
    const blue = lineup(sourceBlue.map(fixedMember));
    const fixedRoster = match.fixedRoster !== false && red.length > 0 && blue.length > 0 &&
      red.length === sourceRed.length && blue.length === sourceBlue.length;
    return { ...match, red, blue, fixedRoster, mvpName: fixedMember(match.mvpName) || "" };
  }

  function fixedPlayerRivalryNames(players, fixedMember) {
    const entries = Object.entries(players || {});
    if (entries.length !== 2) return null;
    const names = entries.map(([key, name]) => [key, fixedMember(name)]);
    if (!names[0][1] || !names[1][1] || names[0][1] === names[1][1]) return null;
    return Object.fromEntries(names);
  }

  function summarize(matches, fixedMember) {
    const players = new Map();
    const teams = new Map();
    const individualRivalries = new Map();
    const teamRivalries = new Map();
    let fixedRosterMatches = 0;
    for (const match of matches) {
      const playerSides = restrictToFixedMembers(match, fixedMember);
      for (const team of ["red", "blue"]) {
        const members = playerSides[team];
        const won = match.winnerTeam === team;
        for (const name of members) {
          addStanding(players, nameKey(name), name, won, playerSides.mvpName === name);
        }
        if (playerSides.fixedRoster) addStanding(teams, JSON.stringify(members.map(nameKey)), members.join(" / "), won);
      }
      if (playerSides.fixedRoster) {
        fixedRosterMatches += 1;
        addRivalry(teamRivalries, playerSides.red, playerSides.blue, match);
      }
      for (const red of playerSides.red) {
        for (const blue of playerSides.blue) addRivalry(individualRivalries, [red], [blue], match);
      }
    }
    const standings = (a, b) => b.points - a.points || b.wins - a.wins || b.plays - a.plays || a.name.localeCompare(b.name, "ja-JP");
    const rivalries = (a, b) => b.games - a.games || b.lastPlayedAt.localeCompare(a.lastPlayedAt);
    return {
      fixedRosterMatches,
      players: [...players.values()].sort(standings),
      teams: [...teams.values()].sort(standings),
      individualRivalries: [...individualRivalries.values()].sort(rivalries),
      teamRivalries: [...teamRivalries.values()].sort(rivalries)
    };
  }

  function addStanding(table, key, name, won, mvp = false) {
    const record = table.get(key) || { name, plays: 0, wins: 0, losses: 0, mvps: 0, points: 0 };
    record.plays += 1;
    record.wins += Number(won);
    record.losses += Number(!won);
    record.mvps += Number(mvp);
    record.points = record.wins * 3 + record.mvps;
    table.set(key, record);
  }

  function addRivalry(table, red, blue, match) {
    const redKey = JSON.stringify(red.map(nameKey));
    const blueKey = JSON.stringify(blue.map(nameKey));
    if (redKey === blueKey) return;
    const key = JSON.stringify([redKey, blueKey].sort());
    const record = table.get(key) || { players: {}, wins: {}, games: 0, lastWinner: "", lastPlayedAt: "" };
    record.players[redKey] = red.join(" / ");
    record.players[blueKey] = blue.join(" / ");
    const winner = match.winnerTeam === "red" ? redKey : blueKey;
    record.games += 1;
    record.wins[winner] = (record.wins[winner] || 0) + 1;
    if (!record.lastPlayedAt || Date.parse(match.endedAt) > Date.parse(record.lastPlayedAt)) {
      record.lastWinner = winner;
      record.lastPlayedAt = match.endedAt;
    }
    table.set(key, record);
  }

  root.TeamBingoStatsMatchHistory = Object.freeze({ dayKey, merge, summarize, restrictToFixedMembers, fixedPlayerRivalryNames });
})(globalThis);
