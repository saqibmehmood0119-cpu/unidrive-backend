'use strict';

/**
 * Applies schema.sql to the configured database.
 *   npm run db:migrate            → create missing tables/indexes
 *   npm run db:migrate -- --reset → drop everything first (destructive)
 */
const fs = require('node:fs');
const path = require('node:path');
const config = require('../config');
const db = require('./index');
const logger = require('../lib/logger');

const SCHEMA_PATH = path.join(__dirname, 'schema.sql');

const TABLES = [
  'ratings',
  'audit_logs',
  'notifications',
  'reports',
  'trusted_contacts',
  'saved_routes',
  'bookings',
  'rides',
  'sessions',
  'email_verifications',
  'users',
];

function reset() {
  logger.warn('dropping all tables', { file: config.db.file });
  const conn = db.getDb();
  conn.exec('PRAGMA foreign_keys = OFF;');
  for (const table of TABLES) {
    conn.exec(`DROP TABLE IF EXISTS ${table};`);
  }
  conn.exec('PRAGMA foreign_keys = ON;');
}

function migrate({ reset: shouldReset = false } = {}) {
  const conn = db.open();
  if (shouldReset) reset();

  const sql = fs.readFileSync(SCHEMA_PATH, 'utf8');
  conn.exec(sql);

  const tables = db
    .all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .map((r) => r.name);

  logger.info('migration complete', { database: config.db.file, tables: tables.length });
  return tables;
}

if (require.main === module) {
  const shouldReset = process.argv.includes('--reset');
  try {
    const tables = migrate({ reset: shouldReset });
    console.log(`\n✓ Database ready: ${config.db.file}`);
    console.log(`  Tables (${tables.length}): ${tables.join(', ')}\n`);
    db.close();
  } catch (err) {
    console.error('Migration failed:', err.message);
    process.exitCode = 1;
  }
}

module.exports = { migrate, reset, TABLES };
