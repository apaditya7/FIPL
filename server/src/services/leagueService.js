import { DateTime } from 'luxon';
import { appConfig } from '../config.js';
import { db } from '../db.js';
import { fetchMatchesForDate, fetchScorecard, resolveProviderMatchId, teamPlaysToday } from './provider.js';
import { calculatePlayerPoints } from './scoring.js';
import { getLockDateTimeForDate, getYesterdayInZone, isPastLock, SGT_ZONE, todayInZone, toUtcIso } from '../utils/time.js';

const captainConfig = appConfig.rules.captain;

function normalizePlayerName(name) {
  return name?.toLowerCase().replace(/[^a-z0-9]+/g, '') || '';
}

function getUsers() {
  return db.prepare(`
    SELECT id, username, team_name, total_points, is_admin
    FROM users
    ORDER BY total_points DESC, username ASC
  `).all();
}

function getUsersInTeamOrder() {
  return db.prepare(`
    SELECT id, username, team_name, total_points, is_admin
    FROM users
    ORDER BY id ASC
  `).all();
}

function getRoster(userId) {
  return db.prepare(`
    SELECT user_id, player_id, player_name, ipl_team
    FROM rosters
    WHERE user_id = ?
    ORDER BY player_name ASC
  `).all(userId);
}

function upsertMatch(match) {
  db.prepare(`
    INSERT INTO matches (match_id, date, processed, home_team, away_team, starts_at_utc, raw_payload)
    VALUES (@matchId, @date, 0, @homeTeam, @awayTeam, @startsAtUtc, @rawPayload)
    ON CONFLICT(match_id) DO UPDATE SET
      date = excluded.date,
      home_team = excluded.home_team,
      away_team = excluded.away_team,
      starts_at_utc = excluded.starts_at_utc,
      raw_payload = excluded.raw_payload
  `).run({
    matchId: match.matchId,
    date: match.date,
    homeTeam: match.homeTeam,
    awayTeam: match.awayTeam,
    startsAtUtc: match.startsAtUtc,
    rawPayload: JSON.stringify(match.raw || match),
  });
}

function getStoredMatchByDate(date) {
  return db.prepare(`
    SELECT match_id AS matchId, date, processed, home_team AS homeTeam, away_team AS awayTeam, starts_at_utc AS startsAtUtc
    FROM matches
    WHERE date = ?
    ORDER BY starts_at_utc DESC
    LIMIT 1
  `).get(date);
}

function getStoredMatchesByDate(date) {
  return db.prepare(`
    SELECT match_id AS matchId, date, processed, home_team AS homeTeam, away_team AS awayTeam, starts_at_utc AS startsAtUtc
    FROM matches
    WHERE date = ?
    ORDER BY starts_at_utc ASC, match_id ASC
  `).all(date);
}

async function getMatchesForDate(date) {
  const matches = await fetchMatchesForDate(date);

  if (matches.length) {
    for (const match of matches) {
      upsertMatch(match);
    }
    return matches;
  }

  return getStoredMatchesByDate(date);
}

function getCaptainLockTime(matchCount) {
  return matchCount > 1
    ? captainConfig.double_header_lock_time_sgt
    : captainConfig.single_match_lock_time_sgt;
}

function getRepresentativeMatch(matches) {
  return matches[0] || null;
}

export async function refreshTodayMatch() {
  const todaySgt = todayInZone(SGT_ZONE);
  const matches = await getMatchesForDate(todaySgt);
  const match = getRepresentativeMatch(matches);
  return {
    date: todaySgt,
    matchId: match?.matchId || null,
    found: Boolean(match),
  };
}

export async function refetchTodayMatchIfMissing() {
  const todaySgt = todayInZone(SGT_ZONE);
  const existing = getStoredMatchByDate(todaySgt);
  if (existing) {
    throw new Error('Today already has a fixture.');
  }

  const result = await refreshTodayMatch();
  if (!result.found) {
    throw new Error('No fixture found for today yet.');
  }

  return result;
}

function getStoredMatch(matchId) {
  return db.prepare(`
    SELECT match_id AS matchId, date, processed, home_team AS homeTeam, away_team AS awayTeam, starts_at_utc AS startsAtUtc
    FROM matches
    WHERE match_id = ?
  `).get(matchId);
}

function getCaptainSelection(userId, matchId) {
  return db.prepare(`
    SELECT user_id AS userId, match_id AS matchId, player_id AS playerId, player_name AS playerName,
           is_auto_assigned AS isAutoAssigned, multiplier
    FROM captain_selections
    WHERE user_id = ? AND match_id = ?
  `).get(userId, matchId);
}

function getCaptainSelectionForDate(userId, selectionDate) {
  return db.prepare(`
    SELECT user_id AS userId, match_id AS matchId, selection_date AS selectionDate, player_id AS playerId, player_name AS playerName,
           is_auto_assigned AS isAutoAssigned, multiplier
    FROM captain_selections
    WHERE user_id = ? AND selection_date = ?
    ORDER BY created_at DESC
    LIMIT 1
  `).get(userId, selectionDate);
}

function clearRosterCaptainFlags(userId) {
  db.prepare('UPDATE rosters SET is_captain = 0 WHERE user_id = ?').run(userId);
}

function setRosterCaptainFlag(userId, playerId) {
  db.prepare('UPDATE rosters SET is_captain = 1 WHERE user_id = ? AND player_id = ?').run(userId, playerId);
}

function clearAllRosterCaptainFlags() {
  db.prepare('UPDATE rosters SET is_captain = 0').run();
}

function syncRosterCaptainFlags(matchId) {
  clearAllRosterCaptainFlags();

  if (!matchId) {
    return;
  }

  const selections = db.prepare(`
    SELECT user_id AS userId, player_id AS playerId
    FROM captain_selections
    WHERE match_id = ?
  `).all(matchId);

  for (const selection of selections) {
    setRosterCaptainFlag(selection.userId, selection.playerId);
  }
}

function chooseRandom(items) {
  const index = Math.floor(Math.random() * items.length);
  return items[index];
}

export async function ensureTodayCaptainsLocked() {
  const todaySgt = todayInZone(SGT_ZONE);
  const matches = await getMatchesForDate(todaySgt);
  const lockTime = getCaptainLockTime(matches.length);

  if (!matches.length) {
    return { locked: false, assignedCount: 0, reason: 'No IPL match found for today.' };
  }

  if (!isPastLock(todaySgt, lockTime, SGT_ZONE)) {
    return { locked: false, assignedCount: 0 };
  }

  const representativeMatch = getRepresentativeMatch(matches);
  const teamsPlayingToday = new Set(matches.flatMap((match) => [match.homeTeam, match.awayTeam]));

  let assignedCount = 0;
  for (const user of getUsers()) {
    const existing = getCaptainSelectionForDate(user.id, todaySgt);
    if (existing) {
      continue;
    }

    const roster = getRoster(user.id);
    const eligible = roster.filter((player) => {
      if (!captainConfig.auto_assign_only_from_playing_teams) {
        return true;
      }

      return teamsPlayingToday.has(player.ipl_team);
    });

    const pool = eligible.length ? eligible : roster;
    if (!pool.length) {
      continue;
    }

    const selected = chooseRandom(pool);
    saveCaptainSelection({
      userId: user.id,
      matchId: representativeMatch.matchId,
      selectionDate: todaySgt,
      playerId: selected.player_id,
      playerName: selected.player_name,
      isAutoAssigned: true,
      multiplier: captainConfig.default_multiplier,
    });
    assignedCount += 1;
  }

  return { locked: true, assignedCount, matchId: representativeMatch.matchId };
}

function saveCaptainSelection({
  userId,
  matchId,
  selectionDate,
  playerId,
  playerName,
  isAutoAssigned,
  multiplier,
}) {
  db.prepare(`
    INSERT INTO captain_selections
      (user_id, match_id, selection_date, player_id, player_name, is_auto_assigned, multiplier, chip_used, created_at)
    VALUES
      (@userId, @matchId, @selectionDate, @playerId, @playerName, @isAutoAssigned, @multiplier, @chipUsed, @createdAt)
    ON CONFLICT(user_id, match_id) DO UPDATE SET
      player_id = excluded.player_id,
      player_name = excluded.player_name,
      is_auto_assigned = excluded.is_auto_assigned,
      multiplier = excluded.multiplier,
      created_at = excluded.created_at
  `).run({
    userId,
    matchId,
    selectionDate,
    playerId,
    playerName,
    isAutoAssigned: isAutoAssigned ? 1 : 0,
    multiplier,
    chipUsed: null,
    createdAt: toUtcIso(DateTime.utc()),
  });

  clearRosterCaptainFlags(userId);
  setRosterCaptainFlag(userId, playerId);
}

export async function selectCaptain({ userId, playerId }) {
  const user = db.prepare('SELECT id FROM users WHERE id = ?').get(userId);
  if (!user) {
    throw new Error('User not found.');
  }

  const todaySgt = todayInZone(SGT_ZONE);
  const matches = await getMatchesForDate(todaySgt);
  if (!matches.length) {
    throw new Error('No IPL match is scheduled today.');
  }

  const lockTime = getCaptainLockTime(matches.length);
  if (isPastLock(todaySgt, lockTime, SGT_ZONE)) {
    throw new Error('Captain selection is locked for today.');
  }

  const rosterPlayer = db.prepare(`
    SELECT player_id, player_name, ipl_team
    FROM rosters
    WHERE user_id = ? AND player_id = ?
  `).get(userId, playerId);

  if (!rosterPlayer) {
    throw new Error('Player is not on this roster.');
  }

  if (!matches.some((match) => teamPlaysToday(rosterPlayer.ipl_team, match))) {
    throw new Error('Captain must be selected from today\'s fixture.');
  }

  const representativeMatch = getRepresentativeMatch(matches);
  saveCaptainSelection({
    userId,
    matchId: representativeMatch.matchId,
    selectionDate: todaySgt,
    playerId: rosterPlayer.player_id,
    playerName: rosterPlayer.player_name,
    isAutoAssigned: false,
    multiplier: captainConfig.default_multiplier,
  });

  return getCaptainSelectionForDate(userId, todaySgt);
}

function getAllSelectionsForDate(selectionDate) {
  return db.prepare(`
    SELECT cs.user_id AS userId, u.username, u.team_name AS teamName, cs.player_id AS playerId,
           cs.player_name AS playerName, cs.is_auto_assigned AS isAutoAssigned, cs.multiplier
    FROM captain_selections cs
    JOIN users u ON u.id = cs.user_id
    WHERE cs.selection_date = ?
    ORDER BY u.id ASC, cs.created_at DESC
  `).all(selectionDate);
}

function getLastProcessedLog() {
  return db.prepare(`
    SELECT pl.created_at AS createdAt, pl.match_id AS matchId, m.date
    FROM points_log pl
    JOIN matches m ON m.match_id = pl.match_id
    ORDER BY pl.created_at DESC
    LIMIT 1
  `).get();
}

function getBreakdownsForDate(date) {
  const rows = db.prepare(`
    SELECT pl.user_id AS userId, u.username, u.team_name AS teamName, pl.breakdown_json AS breakdownJson
    FROM points_log pl
    JOIN users u ON u.id = pl.user_id
    JOIN matches m ON m.match_id = pl.match_id
    WHERE m.date = ?
    ORDER BY u.id ASC, pl.created_at ASC
  `).all(date);

  const byUser = new Map();
  for (const row of rows) {
    const existing = byUser.get(row.userId) || {
      userId: row.userId,
      username: row.username,
      teamName: row.teamName,
      totalPoints: 0,
      players: new Map(),
    };

    const breakdown = JSON.parse(row.breakdownJson || '[]');
    for (const item of breakdown) {
      const current = existing.players.get(item.playerId) || {
        playerId: item.playerId,
        playerName: item.playerName,
        basePoints: 0,
        totalPoints: 0,
        multiplier: 1,
      };

      current.basePoints += Number(item.basePoints || 0);
      current.totalPoints += Number(item.totalPoints || 0);
      current.multiplier = Math.max(current.multiplier, Number(item.multiplier || 1));
      existing.totalPoints += Number(item.totalPoints || 0);
      existing.players.set(item.playerId, current);
    }

    byUser.set(row.userId, existing);
  }

  return [...byUser.values()].map((user) => ({
    userId: user.userId,
    username: user.username,
    teamName: user.teamName,
    totalPoints: user.totalPoints,
    players: [...user.players.values()].sort((a, b) => b.totalPoints - a.totalPoints || a.playerName.localeCompare(b.playerName)),
  }));
}

export async function getLeagueState() {
  await ensureTodayCaptainsLocked();
  const todaySgt = todayInZone(SGT_ZONE);
  const matches = await getMatchesForDate(todaySgt);
  const representativeMatch = getRepresentativeMatch(matches);
  const lockTime = getCaptainLockTime(matches.length || 1);
  const locked = matches.length ? isPastLock(todaySgt, lockTime, SGT_ZONE) : false;
  const selections = matches.length && locked ? getAllSelectionsForDate(todaySgt) : [];
  syncRosterCaptainFlags(representativeMatch?.matchId || null);
  const teams = getUsersInTeamOrder().map((user) => ({
    ...user,
    roster: getRoster(user.id),
    captainSelection: getCaptainSelectionForDate(user.id, todaySgt),
  }));
  const lastProcessed = getLastProcessedLog() || null;

  return {
    leaderboard: getUsers(),
    teams,
    currentMatch: representativeMatch
      ? {
          ...representativeMatch,
          matches,
          lockAtUtc: getLockDateTimeForDate(todaySgt, lockTime, SGT_ZONE).toUTC().toISO(),
          revealedSelections: selections,
          hiddenUntilLock: !locked,
        }
      : null,
    meta: {
      lockTimezone: SGT_ZONE,
      syncTimezone: SGT_ZONE,
      lastProcessed,
      lastProcessedBreakdowns: lastProcessed ? getBreakdownsForDate(lastProcessed.date) : [],
      pendingSyncDate: getYesterdayInZone(SGT_ZONE),
      todayIst: todaySgt,
    },
  };
}

export async function runPendingSync() {
  return runDailySync(getYesterdayInZone(SGT_ZONE), { force: false });
}

function getMatchToSync(targetDate) {
  const existing = getStoredMatchByDate(targetDate);

  if (existing) {
    return existing;
  }

  return null;
}

function logPoints({ userId, matchId, pointsScored, breakdown }) {
  db.prepare(`
    INSERT INTO points_log (user_id, match_id, points_scored, breakdown_json, created_at)
    VALUES (@userId, @matchId, @pointsScored, @breakdown, @createdAt)
    ON CONFLICT(user_id, match_id) DO NOTHING
  `).run({
    userId,
    matchId,
    pointsScored,
    breakdown: JSON.stringify(breakdown),
    createdAt: toUtcIso(DateTime.utc()),
  });
}

function markMatchProcessed(matchId) {
  db.prepare('UPDATE matches SET processed = 1 WHERE match_id = ?').run(matchId);
}

function addUserPoints(userId, points) {
  db.prepare('UPDATE users SET total_points = total_points + ? WHERE id = ?').run(points, userId);
}

export async function runDailySync(targetDate = getYesterdayInZone(SGT_ZONE), { force = false } = {}) {
  const matches = await getMatchesForDate(targetDate);
  const storedFallback = getMatchToSync(targetDate);
  const dailyMatches = matches.length ? matches : (storedFallback ? [storedFallback] : []);

  if (!dailyMatches.length) {
    throw new Error(`No IPL match found for ${targetDate}.`);
  }

  const preparedMatches = [];
  for (const match of dailyMatches) {
    upsertMatch(match);
    const storedMatch = getStoredMatch(match.matchId);
    if (storedMatch?.processed && !force) {
      continue;
    }

    const providerMatchId = await resolveProviderMatchId(match);
    const scorecard = await fetchScorecard(providerMatchId);
    const playerMap = new Map();
    const playerNameMap = new Map();
    for (const player of scorecard.players) {
      if (player.playerId) {
        playerMap.set(String(player.playerId), player);
      }
      if (player.playerName) {
        playerNameMap.set(normalizePlayerName(player.playerName), player);
      }
    }

    preparedMatches.push({ match, playerMap, playerNameMap });
  }

  const users = getUsers();
  const results = new Map(users.map((user) => [user.id, { userId: user.id, username: user.username, points: 0 }]));
  const transaction = db.transaction(() => {
    for (const { match, playerMap, playerNameMap } of preparedMatches) {
      for (const user of users) {
        const existingLog = db.prepare('SELECT id FROM points_log WHERE user_id = ? AND match_id = ?').get(user.id, match.matchId);
        if (existingLog && !force) {
          continue;
        }

        const roster = getRoster(user.id);
        const captain = getCaptainSelectionForDate(user.id, targetDate);
        const breakdown = [];
        let total = 0;

        for (const rosterPlayer of roster) {
          const statLine = playerMap.get(String(rosterPlayer.player_id)) || playerNameMap.get(normalizePlayerName(rosterPlayer.player_name));
          if (!statLine) {
            continue;
          }

          const score = calculatePlayerPoints(statLine);
          const multiplier = captain?.playerId === rosterPlayer.player_id ? captain.multiplier : 1;
          const points = score.total * multiplier;
          total += points;

          breakdown.push({
            playerId: rosterPlayer.player_id,
            playerName: rosterPlayer.player_name,
            basePoints: score.total,
            multiplier,
            totalPoints: points,
          });
        }

        if (force && existingLog) {
          const prior = db.prepare('SELECT points_scored AS pointsScored FROM points_log WHERE user_id = ? AND match_id = ?').get(user.id, match.matchId);
          db.prepare('DELETE FROM points_log WHERE user_id = ? AND match_id = ?').run(user.id, match.matchId);
          addUserPoints(user.id, -prior.pointsScored);
        }

        logPoints({
          userId: user.id,
          matchId: match.matchId,
          pointsScored: total,
          breakdown,
        });
        addUserPoints(user.id, total);
        results.get(user.id).points += total;
      }

      markMatchProcessed(match.matchId);
    }
  });

  transaction();
  if (!preparedMatches.length) {
    return { skipped: true, reason: 'All matches already processed.', matchIds: dailyMatches.map((match) => match.matchId), date: targetDate };
  }

  return { skipped: false, matchIds: preparedMatches.map(({ match }) => match.matchId), date: targetDate, results: [...results.values()] };
}

export async function getAdminStatus() {
  const state = await getLeagueState();
  return {
    ...state.meta,
    configSummary: {
      usersConfigured: appConfig.users.users.length,
      scoringRulesPath: 'config/rules.json',
      rosterConfigPath: 'config/users.json',
    },
  };
}
