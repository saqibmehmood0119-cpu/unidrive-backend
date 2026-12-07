'use strict';

/**
 * In-app notifications. Created as a side effect of bookings, accept/decline,
 * ride cancellations and admin actions. Polled by the frontend bell.
 */
const db = require('../db');

function create({ userId, type, title, body, data = null }) {
  const { lastInsertRowid } = db.run(
    `INSERT INTO notifications (user_id, type, title, body, data)
     VALUES (?, ?, ?, ?, ?)`,
    [userId, type, title, body, data ? JSON.stringify(data) : null]
  );
  return lastInsertRowid;
}

function createMany(items) {
  return db.transaction(() => items.map(create));
}

function listForUser(userId, { unreadOnly = false, limit = 50 } = {}) {
  const where = unreadOnly ? 'AND read_at IS NULL' : '';
  return db.all(
    `SELECT id, type, title, body, data, read_at, created_at
       FROM notifications
      WHERE user_id = ? ${where}
      ORDER BY created_at DESC
      LIMIT ?`,
    [userId, limit]
  ).map((n) => ({ ...n, data: n.data ? safeParse(n.data) : null }));
}

function unreadCount(userId) {
  const row = db.get(
    `SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND read_at IS NULL`,
    [userId]
  );
  return row ? row.c : 0;
}

function markRead(userId, id = null) {
  if (id === null) {
    return db.run(
      `UPDATE notifications SET read_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
        WHERE user_id = ? AND read_at IS NULL`,
      [userId]
    ).changes;
  }
  return db.run(
    `UPDATE notifications SET read_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
      WHERE user_id = ? AND id = ? AND read_at IS NULL`,
    [userId, id]
  ).changes;
}

function safeParse(str) {
  try {
    return JSON.parse(str);
  } catch {
    return null;
  }
}

module.exports = { create, createMany, listForUser, unreadCount, markRead };
