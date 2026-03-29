import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ipl-sync-test-'));
const dbPath = path.join(tempDir, 'fantasy-test.db');

process.env.DB_PATH = dbPath;
process.env.API_SOURCE = 'cricapi';
process.env.API_BASE_URL = 'https://mocked.example/v1';
process.env.API_KEY = 'test-key';

const { db, initDb, seedDbFromConfig } = await import('../src/db.js');
const { runDailySync } = await import('../src/services/leagueService.js');

const targetDate = '2026-03-27';
const matchId = 'match-001';

function makeMatchResponse() {
  return {
    data: [
      {
        id: matchId,
        dateTimeGMT: `${targetDate}T14:00:00.000Z`,
        teams: ['Mumbai Indians', 'Chennai Super Kings'],
        seriesName: 'Indian Premier League 2026',
      },
    ],
  };
}

function makeScorecardResponse(version) {
  if (version === 2) {
    return {
      data: {
        players: [
          {
            id: 'p1',
            name: 'Captain One',
            batting: { runs: 100, balls: 60, fours: 8, sixes: 5, strikeRate: 166.66, dismissal: 'c long-on' },
            bowling: { wickets: 0, overs: 0, maidens: 0, economy: 0 },
            fielding: { catches: 0, stumpings: 0, directRunOuts: 0, runOutAssists: 0 },
          },
          {
            id: 'p2',
            name: 'Bowler Two',
            batting: { runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: 0, dismissal: '' },
            bowling: { wickets: 1, overs: 4, maidens: 0, economy: 9.5 },
            fielding: { catches: 0, stumpings: 0, directRunOuts: 0, runOutAssists: 0 },
          },
          {
            id: 'p3',
            name: 'Utility Three',
            batting: { runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: 0, dismissal: '' },
            bowling: { wickets: 0, overs: 0, maidens: 0, economy: 0 },
            fielding: { catches: 0, stumpings: 0, directRunOuts: 0, runOutAssists: 0 },
          },
          {
            id: 'p4',
            name: 'Fielder Four',
            batting: { runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: 0, dismissal: '' },
            bowling: { wickets: 0, overs: 0, maidens: 0, economy: 0 },
            fielding: { catches: 1, stumpings: 0, directRunOuts: 0, runOutAssists: 0 },
          },
        ],
      },
    };
  }

  return {
    data: {
      players: [
        {
          id: 'p1',
          name: 'Captain One',
          batting: { runs: 50, balls: 35, fours: 4, sixes: 2, strikeRate: 142.85, dismissal: 'c deep midwicket' },
          bowling: { wickets: 0, overs: 0, maidens: 0, economy: 0 },
          fielding: { catches: 0, stumpings: 0, directRunOuts: 0, runOutAssists: 0 },
        },
        {
          id: 'p2',
          name: 'Bowler Two',
          batting: { runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: 0, dismissal: '' },
          bowling: { wickets: 4, overs: 4, maidens: 1, economy: 4.5 },
          fielding: { catches: 0, stumpings: 0, directRunOuts: 0, runOutAssists: 0 },
        },
        {
          id: 'p3',
          name: 'Utility Three',
          batting: { runs: 0, balls: 1, fours: 0, sixes: 0, strikeRate: 0, dismissal: 'bowled' },
          bowling: { wickets: 2, overs: 4, maidens: 0, economy: 6 },
          fielding: { catches: 1, stumpings: 0, directRunOuts: 0, runOutAssists: 0 },
        },
        {
          id: 'p4',
          name: 'Bench Four',
          batting: { runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: 0, dismissal: '' },
          bowling: { wickets: 0, overs: 0, maidens: 0, economy: 0 },
          fielding: { catches: 0, stumpings: 0, directRunOuts: 0, runOutAssists: 0 },
        },
      ],
    },
  };
}

let scorecardVersion = 1;

global.fetch = async (url) => {
  if (url.includes('/matches')) {
    return { ok: true, json: async () => makeMatchResponse() };
  }

  if (url.includes('/currentMatches')) {
    return { ok: true, json: async () => ({ data: [] }) };
  }

  if (url.includes('/match_scorecard')) {
    return { ok: true, json: async () => makeScorecardResponse(scorecardVersion) };
  }

  throw new Error(`Unexpected URL: ${url}`);
};

async function resetTestData() {
  await initDb();
  await seedDbFromConfig();

  await db.prepare('DELETE FROM rosters').run();
  await db.prepare('DELETE FROM captain_selections').run();
  await db.prepare('DELETE FROM points_log').run();
  await db.prepare('DELETE FROM matches').run();
  await db.prepare('UPDATE users SET total_points = 0').run();

  const insertRoster = db.prepare(`
    INSERT INTO rosters (user_id, player_id, player_name, ipl_team, is_captain)
    VALUES (?, ?, ?, ?, 0)
  `);

  await insertRoster.run(1, 'p1', 'Captain One', 'Mumbai Indians');
  await insertRoster.run(2, 'p2', 'Bowler Two', 'Chennai Super Kings');
  await insertRoster.run(3, 'p3', 'Utility Three', 'Mumbai Indians');
  await insertRoster.run(4, 'p4', 'Bench Four', 'Chennai Super Kings');

  await db.prepare(`
    INSERT INTO matches (match_id, date, processed, home_team, away_team, starts_at_utc, raw_payload)
    VALUES (?, ?, 0, 'Mumbai Indians', 'Chennai Super Kings', ?, '{}')
  `).run(matchId, targetDate, `${targetDate}T14:00:00.000Z`);

  await db.prepare(`
    INSERT INTO captain_selections
      (user_id, match_id, selection_date, player_id, player_name, is_auto_assigned, multiplier, chip_used, created_at)
    VALUES
      (1, ?, ?, 'p1', 'Captain One', 0, 2, NULL, CURRENT_TIMESTAMP)
  `).run(matchId, targetDate);
}

test.after(() => {
  const closePromise = db.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
  return closePromise;
});

test('runDailySync applies captain multiplier and stores points once', async () => {
  scorecardVersion = 1;
  await resetTestData();

  const result = await runDailySync(targetDate);

  assert.equal(result.skipped, false);
  assert.deepEqual([...result.results].sort((a, b) => a.userId - b.userId), [
    { userId: 1, username: 'ap', points: 160 },
    { userId: 2, username: 'dhruv', points: 128 },
    { userId: 3, username: 'akshar', points: 50 },
    { userId: 4, username: 'yajat', points: 0 },
  ]);

  const totals = await db.prepare('SELECT id, total_points AS totalPoints FROM users ORDER BY id ASC').all();
  assert.deepEqual(totals, [
    { id: 1, totalPoints: 160 },
    { id: 2, totalPoints: 128 },
    { id: 3, totalPoints: 50 },
    { id: 4, totalPoints: 0 },
  ]);

  const logs = await db.prepare('SELECT user_id AS userId, points_scored AS pointsScored FROM points_log ORDER BY user_id ASC').all();
  assert.deepEqual(logs, [
    { userId: 1, pointsScored: 160 },
    { userId: 2, pointsScored: 128 },
    { userId: 3, pointsScored: 50 },
    { userId: 4, pointsScored: 0 },
  ]);
});

test('runDailySync force mode replaces prior totals instead of double-counting', async () => {
  scorecardVersion = 1;
  await resetTestData();
  await runDailySync(targetDate);

  scorecardVersion = 2;
  const result = await runDailySync(targetDate, { force: true });

  assert.equal(result.skipped, false);
  assert.deepEqual([...result.results].sort((a, b) => a.userId - b.userId), [
    { userId: 1, username: 'ap', points: 344 },
    { userId: 2, username: 'dhruv', points: 23 },
    { userId: 3, username: 'akshar', points: 0 },
    { userId: 4, username: 'yajat', points: 8 },
  ]);

  const totals = await db.prepare('SELECT id, total_points AS totalPoints FROM users ORDER BY id ASC').all();
  assert.deepEqual(totals, [
    { id: 1, totalPoints: 344 },
    { id: 2, totalPoints: 23 },
    { id: 3, totalPoints: 0 },
    { id: 4, totalPoints: 8 },
  ]);
});
