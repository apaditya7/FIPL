import fs from 'node:fs';
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { appConfig } from './config.js';

const transactionStorage = new AsyncLocalStorage();
const dbProvider = process.env.DB_PROVIDER || (process.env.POSTGRES_URL || process.env.DATABASE_URL ? 'postgres' : 'sqlite');
const sqlitePath = path.resolve(appConfig.rootDir, process.env.DB_PATH || './fantasy_league.db');

let sqliteDb = null;
let pgPool = null;

function isNamedBinding(args) {
  return args.length === 1 && args[0] && typeof args[0] === 'object' && !Array.isArray(args[0]);
}

function translateSql(sql, args) {
  if (isNamedBinding(args)) {
    const params = args[0];
    const values = [];
    let index = 0;
    const text = sql.replace(/@([a-zA-Z_][a-zA-Z0-9_]*)/g, (_match, key) => {
      index += 1;
      values.push(params[key] ?? null);
      return `$${index}`;
    });
    return { text, values };
  }

  const values = [...args];
  let index = 0;
  const text = sql.replace(/\?/g, () => {
    index += 1;
    return `$${index}`;
  });
  return { text, values };
}

async function getSqliteDb() {
  if (!sqliteDb) {
    const { default: Database } = await import('better-sqlite3');
    fs.mkdirSync(path.dirname(sqlitePath), { recursive: true });
    sqliteDb = new Database(sqlitePath);
    sqliteDb.pragma('journal_mode = WAL');
  }

  return sqliteDb;
}

async function getPgPool() {
  if (!pgPool) {
    const { Pool } = await import('pg');
    const connectionString = process.env.POSTGRES_URL || process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error('POSTGRES_URL or DATABASE_URL is required for postgres mode.');
    }

    pgPool = new Pool({
      connectionString,
      ssl: connectionString.includes('localhost') ? false : { rejectUnauthorized: false },
    });
  }

  return pgPool;
}

async function getPgExecutor() {
  const txClient = transactionStorage.getStore();
  if (txClient) {
    return txClient;
  }

  return getPgPool();
}

async function execSql(sql) {
  if (dbProvider === 'postgres') {
    const executor = await getPgExecutor();
    await executor.query(sql);
    return;
  }

  const sqlite = await getSqliteDb();
  sqlite.exec(sql);
}

function normalizeSqliteArgs(args) {
  if (!args.length) {
    return [];
  }

  if (isNamedBinding(args)) {
    return [args[0]];
  }

  return args;
}

async function runGet(sql, ...args) {
  if (dbProvider === 'postgres') {
    const executor = await getPgExecutor();
    const { text, values } = translateSql(sql, args);
    const result = await executor.query(text, values);
    return result.rows[0];
  }

  const sqlite = await getSqliteDb();
  return sqlite.prepare(sql).get(...normalizeSqliteArgs(args));
}

async function runAll(sql, ...args) {
  if (dbProvider === 'postgres') {
    const executor = await getPgExecutor();
    const { text, values } = translateSql(sql, args);
    const result = await executor.query(text, values);
    return result.rows;
  }

  const sqlite = await getSqliteDb();
  return sqlite.prepare(sql).all(...normalizeSqliteArgs(args));
}

async function runExec(sql, ...args) {
  if (dbProvider === 'postgres') {
    const executor = await getPgExecutor();
    const { text, values } = translateSql(sql, args);
    const result = await executor.query(text, values);
    return {
      changes: result.rowCount ?? 0,
      lastInsertRowid: null,
    };
  }

  const sqlite = await getSqliteDb();
  return sqlite.prepare(sql).run(...normalizeSqliteArgs(args));
}

export const db = {
  provider: dbProvider,
  prepare(sql) {
    return {
      get: (...args) => runGet(sql, ...args),
      all: (...args) => runAll(sql, ...args),
      run: (...args) => runExec(sql, ...args),
    };
  },
  exec: execSql,
  transaction(fn) {
    if (dbProvider === 'postgres') {
      return async (...args) => {
        const pool = await getPgPool();
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const result = await transactionStorage.run(client, () => fn(...args));
          await client.query('COMMIT');
          return result;
        } catch (error) {
          await client.query('ROLLBACK');
          throw error;
        } finally {
          client.release();
        }
      };
    }

    return async (...args) => {
      const sqlite = await getSqliteDb();
      sqlite.exec('BEGIN');
      try {
        const result = await fn(...args);
        sqlite.exec('COMMIT');
        return result;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    };
  },
  async close() {
    if (pgPool) {
      await pgPool.end();
      pgPool = null;
    }

    if (sqliteDb) {
      sqliteDb.close();
      sqliteDb = null;
    }
  },
};

export async function initDb() {
  if (dbProvider === 'postgres') {
    await db.exec(`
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
        id BIGSERIAL PRIMARY KEY,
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
        id BIGSERIAL PRIMARY KEY,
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
    return;
  }

  await db.exec(`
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

export async function seedDbFromConfig() {
  const clear = db.transaction(async () => {
    await db.prepare('DELETE FROM captain_selections').run();
    await db.prepare('DELETE FROM points_log').run();
    await db.prepare('DELETE FROM rosters').run();
    await db.prepare('DELETE FROM matches').run();
    await db.prepare('DELETE FROM users').run();
  });

  const insert = db.transaction(async () => {
    const insertUser = db.prepare(`
      INSERT INTO users (id, username, password, team_name, total_points, is_admin)
      VALUES (@id, @username, @password, @team_name, 0, @is_admin)
    `);

    const insertRoster = db.prepare(`
      INSERT INTO rosters (user_id, player_id, player_name, ipl_team, is_captain)
      VALUES (@user_id, @player_id, @player_name, @ipl_team, 0)
    `);

    for (const user of appConfig.users.users) {
      await insertUser.run({
        id: user.id,
        username: user.username,
        password: user.password,
        team_name: user.team_name,
        is_admin: user.is_admin ? 1 : 0,
      });

      for (const player of user.roster) {
        await insertRoster.run({
          user_id: user.id,
          player_id: player.player_id,
          player_name: player.player_name,
          ipl_team: player.ipl_team || null,
        });
      }
    }
  });

  await clear();
  await insert();
}

export async function ensureSeeded() {
  const row = await db.prepare('SELECT COUNT(*) AS count FROM users').get();
  if (!Number(row?.count || 0)) {
    await seedDbFromConfig();
  }
}
