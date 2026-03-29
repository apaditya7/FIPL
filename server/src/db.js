import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { appConfig } from './config.js';

const dbPath = path.resolve(appConfig.rootDir, process.env.DB_PATH || './fantasy_league.db');
fs.mkdirSync(path.dirname(dbPath), { recursive: true });

export const db = new Database(dbPath);
db.pragma('journal_mode = WAL');

export function initDb() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      password TEXT NOT NULL,
      team_name TEXT NOT NULL,
      total_points INTEGER NOT NULL DEFAULT 0,
      is_admin INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS rosters (
      user_id INTEGER NOT NULL,
      player_id TEXT NOT NULL,
      player_name TEXT NOT NULL,
      ipl_team TEXT,
      is_captain INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, player_id),
      FOREIGN KEY (user_id) REFERENCES users (id)
    );

    CREATE TABLE IF NOT EXISTS matches (
      match_id TEXT PRIMARY KEY,
      date TEXT NOT NULL,
      processed INTEGER NOT NULL DEFAULT 0,
      home_team TEXT,
      away_team TEXT,
      starts_at_utc TEXT,
      raw_payload TEXT
    );

    CREATE TABLE IF NOT EXISTS captain_selections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      match_id TEXT NOT NULL,
      selection_date TEXT NOT NULL,
      player_id TEXT NOT NULL,
      player_name TEXT NOT NULL,
      is_auto_assigned INTEGER NOT NULL DEFAULT 0,
      multiplier INTEGER NOT NULL DEFAULT 2,
      chip_used TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (user_id, match_id),
      FOREIGN KEY (user_id) REFERENCES users (id),
      FOREIGN KEY (match_id) REFERENCES matches (match_id)
    );

    CREATE TABLE IF NOT EXISTS points_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      match_id TEXT NOT NULL,
      points_scored INTEGER NOT NULL,
      breakdown_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (user_id, match_id),
      FOREIGN KEY (user_id) REFERENCES users (id),
      FOREIGN KEY (match_id) REFERENCES matches (match_id)
    );
  `);
}

export function seedDbFromConfig() {
  const clear = db.transaction(() => {
    db.prepare('DELETE FROM captain_selections').run();
    db.prepare('DELETE FROM points_log').run();
    db.prepare('DELETE FROM rosters').run();
    db.prepare('DELETE FROM matches').run();
    db.prepare('DELETE FROM users').run();
  });

  const insert = db.transaction(() => {
    const insertUser = db.prepare(`
      INSERT INTO users (id, username, password, team_name, total_points, is_admin)
      VALUES (@id, @username, @password, @team_name, 0, @is_admin)
    `);

    const insertRoster = db.prepare(`
      INSERT INTO rosters (user_id, player_id, player_name, ipl_team, is_captain)
      VALUES (@user_id, @player_id, @player_name, @ipl_team, 0)
    `);

    for (const user of appConfig.users.users) {
      insertUser.run({
        id: user.id,
        username: user.username,
        password: user.password,
        team_name: user.team_name,
        is_admin: user.is_admin ? 1 : 0,
      });

      for (const player of user.roster) {
        insertRoster.run({
          user_id: user.id,
          player_id: player.player_id,
          player_name: player.player_name,
          ipl_team: player.ipl_team || null,
        });
      }
    }
  });

  clear();
  insert();
}

export function ensureSeeded() {
  const row = db.prepare('SELECT COUNT(*) AS count FROM users').get();
  if (!row.count) {
    seedDbFromConfig();
  }
}
