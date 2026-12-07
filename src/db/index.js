'use strict';

/**
 * SQLite access layer built on Node's built-in `node:sqlite` (Node >= 22.5).
 *
 * Design notes:
 *  - One long-lived connection per process (SQLite is embedded; this is correct).
 *  - WAL mode + foreign keys + busy timeout for concurrent reads/writes.
 *  - Thin helpers: `get`, `all`, `run`, `transaction`.
 *  - Rows come back as null-prototype objects; we normalise them to plain
 *    objects so JSON serialisation and property access behave predictably.
 */
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const config = require('../config');
const logger = require('../lib/logger');

let db = null;

function toPlain(row) {
  if (!row) return null;
  return { ...row };
}

function open() {
  if (db) return db;
  const file = config.db.file;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA synchronous = NORMAL;');
  logger.info('database opened', { file });
  return db;
}

function getDb() {
  return db || open();
}

function get(sql, params = []) {
  const stmt = getDb().prepare(sql);
  return toPlain(stmt.get(...normalise(params)));
}

function all(sql, params = []) {
  const stmt = getDb().prepare(sql);
  return stmt.all(...normalise(params)).map(toPlain);
}

function run(sql, params = []) {
  const stmt = getDb().prepare(sql);
  const result = stmt.run(...normalise(params));
  return { changes: result.changes, lastInsertRowid: Number(result.lastInsertRowid) };
}

function exec(sql) {
  getDb().exec(sql);
}

/**
 * Runs `fn` inside a transaction. Nested calls reuse the outer transaction.
 * Rolls back on any thrown error.
 */
let txDepth = 0;
function transaction(fn) {
  const conn = getDb();
  if (txDepth > 0) {
    return fn();
  }
  conn.exec('BEGIN IMMEDIATE');
  txDepth += 1;
  try {
    const result = fn();
    conn.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      conn.exec('ROLLBACK');
    } catch {
      /* ignore rollback failure */
    }
    throw err;
  } finally {
    txDepth -= 1;
  }
}

function close() {
  if (db) {
    db.close();
    db = null;
  }
}

// node:sqlite accepts only null/number/bigint/string/Uint8Array bindings.
function normalise(params) {
  if (!Array.isArray(params)) params = [params];
  return params.map((p) => {
    if (p === undefined) return null;
    if (typeof p === 'boolean') return p ? 1 : 0;
    if (p instanceof Date) return p.toISOString();
    if (p === null || typeof p === 'number' || typeof p === 'string' || typeof p === 'bigint') {
      return p;
    }
    if (p instanceof Uint8Array) return p;
    return JSON.stringify(p);
  });
}

module.exports = { open, close, get, all, run, exec, transaction, getDb };
