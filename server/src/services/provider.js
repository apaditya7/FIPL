import fs from 'node:fs';
import path from 'node:path';
import { DateTime } from 'luxon';
import { appConfig } from '../config.js';
import { normalizePersonName, personNameMatches } from '../utils/playerNames.js';

const API_BASE_URL = process.env.API_BASE_URL || 'https://api.cricapi.com/v1';
const API_SOURCE = process.env.API_SOURCE || 'cricapi';
const FIXTURES_CSV_PATH = path.resolve(appConfig.rootDir, 'fixtures.csv');

function buildHeaders() {
  if (API_SOURCE === 'cricbuzz-rapidapi') {
    return {
      'x-rapidapi-key': process.env.RAPIDAPI_KEY || '',
      'x-rapidapi-host': process.env.RAPIDAPI_HOST || 'cricbuzz-cricket.p.rapidapi.com',
      'Content-Type': 'application/json',
    };
  }

  return {};
}

async function fetchJson(url) {
  const response = await fetch(url, { headers: buildHeaders() });
  if (!response.ok) {
    throw new Error(`Provider request failed with ${response.status}`);
  }

  return response.json();
}

function normalizeTeamName(name) {
  return name?.trim()?.toLowerCase() || '';
}

function sameTeams(match, homeTeam, awayTeam) {
  const targetTeams = [normalizeTeamName(homeTeam), normalizeTeamName(awayTeam)].sort();
  const matchTeams = [normalizeTeamName(match.homeTeam), normalizeTeamName(match.awayTeam)].sort();
  return targetTeams[0] === matchTeams[0] && targetTeams[1] === matchTeams[1];
}

function parseFixtureDate(dateString) {
  return DateTime.fromFormat(dateString.trim(), 'dd-MMM-yy', { zone: 'Asia/Kolkata', locale: 'en' }).toISODate();
}

function buildFixtureMatch(line, index) {
  const [teamsPart, datePart] = line.split(',');
  const [homeTeam, awayTeam] = teamsPart.split(' vs ').map((value) => value.trim());
  const date = parseFixtureDate(datePart);

  return {
    matchId: `fixture-${date}-${index + 1}`,
    date,
    startsAtUtc: `${date}T14:30:00.000Z`,
    homeTeam,
    awayTeam,
    raw: {
      teams: teamsPart,
      date: datePart,
      source: 'fixtures.csv',
    },
  };
}

function loadFixtureMatches() {
  const raw = fs.readFileSync(FIXTURES_CSV_PATH, 'utf8').trim().split(/\r?\n/).slice(1);
  return raw.filter(Boolean).map(buildFixtureMatch);
}

function flattenCricbuzzMatches(payload) {
  const typeMatches = payload.typeMatches || [];
  const flattened = [];

  for (const typeGroup of typeMatches) {
    for (const seriesMatch of typeGroup.seriesMatches || []) {
      const wrapper = seriesMatch.seriesAdWrapper;
      if (!wrapper?.matches?.length) {
        continue;
      }

      for (const entry of wrapper.matches) {
        const info = entry.matchInfo;
        if (!info?.matchId) {
          continue;
        }

        flattened.push({
          matchId: String(info.matchId),
          date: DateTime.fromMillis(Number(info.startDate), { zone: 'utc' }).setZone('Asia/Kolkata').toISODate(),
          startsAtUtc: DateTime.fromMillis(Number(info.startDate), { zone: 'utc' }).toUTC().toISO(),
          homeTeam: info.team1?.teamName || null,
          awayTeam: info.team2?.teamName || null,
          seriesName: info.seriesName || wrapper.seriesName || '',
          matchType: typeGroup.matchType || '',
          raw: entry,
        });
      }
    }
  }

  return flattened;
}

function findPlayerByName(playerMap, rawName) {
  const normalizedTarget = normalizePersonName(rawName);
  if (!normalizedTarget) {
    return null;
  }

  for (const player of playerMap.values()) {
    if (personNameMatches(player.playerName, rawName)) {
      return player;
    }
  }

  return null;
}

function buildEmptyPlayer(name) {
  return {
    playerId: '',
    playerName: name,
    teamName: null,
    batting: { runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: 0, dismissal: '' },
    bowling: { wickets: 0, overs: 0, maidens: 0, economy: 0 },
    fielding: { catches: 0, stumpings: 0, directRunOuts: 0, runOutAssists: 0 },
  };
}

function getOrCreatePlayerByName(playerMap, rawName) {
  const playerName = rawName?.trim();
  if (!playerName) {
    return null;
  }

  const existing = findPlayerByName(playerMap, playerName);
  if (existing) {
    return existing;
  }

  const key = `name:${normalizePersonName(playerName)}`;
  const created = buildEmptyPlayer(playerName);
  playerMap.set(key, created);
  return created;
}

function applyFieldingFromDismissal(playerMap, dismissal) {
  const text = dismissal?.trim();
  if (!text) {
    return;
  }

  const caughtAndBowled = text.match(/^c\s*&\s*b\s+(.+)$/i);
  if (caughtAndBowled) {
    const bowler = getOrCreatePlayerByName(playerMap, caughtAndBowled[1]);
    if (bowler) {
      bowler.fielding.catches += 1;
    }
    return;
  }

  const caught = text.match(/^c\s+(.+?)\s+b\s+(.+)$/i);
  if (caught) {
    const fielder = getOrCreatePlayerByName(playerMap, caught[1]);
    if (fielder) {
      fielder.fielding.catches += 1;
    }
    return;
  }

  const stumped = text.match(/^st\s+(.+?)\s+b\s+(.+)$/i);
  if (stumped) {
    const keeper = getOrCreatePlayerByName(playerMap, stumped[1]);
    if (keeper) {
      keeper.fielding.stumpings += 1;
    }
    return;
  }

  const runOut = text.match(/^run out\s*\((.+)\)$/i);
  if (runOut) {
    const fielders = runOut[1]
      .split('/')
      .map((name) => name.trim())
      .filter(Boolean);

    if (fielders.length === 1) {
      const fielder = getOrCreatePlayerByName(playerMap, fielders[0]);
      if (fielder) {
        fielder.fielding.directRunOuts += 1;
      }
    } else {
      for (const fielderName of fielders) {
        const fielder = getOrCreatePlayerByName(playerMap, fielderName);
        if (fielder) {
          fielder.fielding.runOutAssists += 1;
        }
      }
    }
  }
}

function extractTeams(match) {
  const teams = match.teams || match.teamInfo?.map((team) => team.name) || [];
  return teams.slice(0, 2);
}

function normalizeProviderMatch(match) {
  const [homeTeam, awayTeam] = extractTeams(match);
  return {
    matchId: String(match.id ?? match.matchId ?? match.match_id),
    date: (match.date || match.dateTimeGMT || match.startsAt || '').slice(0, 10),
    startsAtUtc: match.dateTimeGMT || match.startsAt || match.date || null,
    homeTeam: homeTeam || null,
    awayTeam: awayTeam || null,
    raw: match,
  };
}

async function fetchProviderMatches() {
  const apiKey = process.env.API_KEY || '';
  const urls = [
    `${API_BASE_URL}/matches?apikey=${apiKey}&offset=0`,
    `${API_BASE_URL}/currentMatches?apikey=${apiKey}&offset=0`,
  ];

  let combined = [];
  for (const url of urls) {
    try {
      const json = await fetchJson(url);
      combined = combined.concat((json.data || json.matches || []).map(normalizeProviderMatch));
    } catch (_error) {
      // Best-effort. Try the next endpoint.
    }
  }

  return combined;
}

function normalizeScorecard(raw) {
  const players = raw.players || raw.player || raw.scorecard || [];
  const normalizedPlayers = players.map((player) => {
    const batting = player.batting || player.battingStats || {};
    const bowling = player.bowling || player.bowlingStats || {};
    const fielding = player.fielding || {};

    return {
      playerId: String(player.id ?? player.playerId ?? player.player_id ?? player.pid ?? ''),
      playerName: player.name ?? player.playerName ?? player.player ?? '',
      teamName: player.teamName ?? player.team ?? null,
      batting: {
        runs: Number(batting.runs ?? batting.r ?? 0),
        balls: Number(batting.balls ?? batting.b ?? 0),
        fours: Number(batting.fours ?? batting['4s'] ?? 0),
        sixes: Number(batting.sixes ?? batting['6s'] ?? 0),
        strikeRate: Number(batting.strikeRate ?? batting.sr ?? 0),
        dismissal: batting.dismissal ?? batting.howOut ?? '',
      },
      bowling: {
        wickets: Number(bowling.wickets ?? bowling.w ?? 0),
        overs: Number(bowling.overs ?? bowling.o ?? 0),
        maidens: Number(bowling.maidens ?? bowling.m ?? 0),
        economy: Number(bowling.economy ?? bowling.eco ?? 0),
      },
      fielding: {
        catches: Number(fielding.catches ?? player.catches ?? 0),
        stumpings: Number(fielding.stumpings ?? player.stumpings ?? 0),
        directRunOuts: Number(fielding.directRunOuts ?? player.directRunOuts ?? 0),
        runOutAssists: Number(fielding.runOutAssists ?? player.runOutAssists ?? 0),
      },
    };
  });
  const playerMap = new Map();

  for (const player of normalizedPlayers) {
    const key = player.playerId || `name:${normalizePersonName(player.playerName)}`;
    if (key) {
      playerMap.set(key, player);
    }
  }

  for (const player of normalizedPlayers) {
    applyFieldingFromDismissal(playerMap, player.batting.dismissal);
  }

  return {
    players: [...playerMap.values()],
    raw,
  };
}

export async function fetchMatchesForDate(dateIso) {
  const override = appConfig.rules.schedule.manual_match_overrides.find((match) => match.date === dateIso);
  if (override) {
    return [override];
  }

  return loadFixtureMatches().filter((match) => match.date === dateIso);
}

export async function resolveProviderMatchId(match) {
  if (!String(match.matchId).startsWith('fixture-')) {
    return match.matchId;
  }

  if (API_SOURCE === 'cricbuzz-rapidapi') {
    const recentUrl = 'https://cricbuzz-cricket.p.rapidapi.com/matches/v1/recent';
    const payload = await fetchJson(recentUrl);
    const providerMatches = flattenCricbuzzMatches(payload).filter((candidate) => (
      candidate.matchType === 'League' &&
      candidate.seriesName?.toLowerCase().includes('indian premier league')
    ));

    const resolved = providerMatches.find((candidate) => (
      candidate.date === match.date &&
      candidate.homeTeam &&
      candidate.awayTeam &&
      sameTeams(candidate, match.homeTeam, match.awayTeam)
    ));

    if (!resolved) {
      throw new Error(`Could not resolve provider match id for ${match.homeTeam} vs ${match.awayTeam} on ${match.date}.`);
    }

    return resolved.matchId;
  }

  const providerMatches = await fetchProviderMatches();
  const resolved = providerMatches.find((candidate) => (
    candidate.date === match.date &&
    candidate.homeTeam &&
    candidate.awayTeam &&
    sameTeams(candidate, match.homeTeam, match.awayTeam)
  ));

  if (!resolved) {
    throw new Error(`Could not resolve provider match id for ${match.homeTeam} vs ${match.awayTeam} on ${match.date}.`);
  }

  return resolved.matchId;
}

export async function fetchScorecard(matchId) {
  if (API_SOURCE === 'cricbuzz-rapidapi') {
    const url = `https://cricbuzz-cricket.p.rapidapi.com/mcenter/v1/${matchId}/scard`;
    const json = await fetchJson(url);
    const playerMap = new Map();

    for (const innings of json.scorecard || []) {
      for (const batter of innings.batsman || []) {
        const key = String(batter.id ?? batter.batId ?? batter.playerId ?? '');
        const current = playerMap.get(key) || {
          playerId: key,
          playerName: batter.name || '',
          teamName: innings.batteamname || null,
          batting: { runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: 0, dismissal: '' },
          bowling: { wickets: 0, overs: 0, maidens: 0, economy: 0 },
          fielding: { catches: 0, stumpings: 0, directRunOuts: 0, runOutAssists: 0 },
        };

        current.playerName = batter.name || current.playerName;
        current.teamName = innings.batteamname || current.teamName;
        current.batting = {
          runs: Number(batter.runs ?? 0),
          balls: Number(batter.balls ?? 0),
          fours: Number(batter.fours ?? 0),
          sixes: Number(batter.sixes ?? 0),
          strikeRate: Number(batter.strkrate ?? 0),
          dismissal: batter.outdec || '',
        };
        playerMap.set(key, current);
      }

      for (const bowler of innings.bowler || []) {
        const key = String(bowler.id ?? bowler.bowlId ?? bowler.playerId ?? '');
        const current = playerMap.get(key) || {
          playerId: key,
          playerName: bowler.name || '',
          teamName: innings.bowlteamname || null,
          batting: { runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: 0, dismissal: '' },
          bowling: { wickets: 0, overs: 0, maidens: 0, economy: 0 },
          fielding: { catches: 0, stumpings: 0, directRunOuts: 0, runOutAssists: 0 },
        };

        current.playerName = bowler.name || current.playerName;
        current.teamName = innings.bowlteamname || current.teamName;
        current.bowling = {
          wickets: Number(bowler.wickets ?? 0),
          overs: Number(bowler.overs ?? 0),
          maidens: Number(bowler.maidens ?? 0),
          economy: Number(bowler.economy ?? 0),
        };
        playerMap.set(key, current);
      }
    }

    for (const innings of json.scorecard || []) {
      for (const batter of innings.batsman || []) {
        applyFieldingFromDismissal(playerMap, batter.outdec);
      }
    }

    return {
      players: [...playerMap.values()],
      raw: json,
    };
  }

  const apiKey = process.env.API_KEY || '';
  const url = `${API_BASE_URL}/match_scorecard?apikey=${apiKey}&id=${matchId}`;

  const json = await fetchJson(url);
  const data = json.data || json;
  return normalizeScorecard(data);
}

export function teamPlaysToday(playerTeamName, match) {
  const normalizedPlayerTeam = normalizeTeamName(playerTeamName);
  const teams = [match.homeTeam, match.awayTeam].map(normalizeTeamName);
  return teams.includes(normalizedPlayerTeam);
}
