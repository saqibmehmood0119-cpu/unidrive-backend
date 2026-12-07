'use strict';

/**
 * Notifications controller — list, unread count, mark read.
 */
const notifications = require('../services/notifications');

function list(req, res) {
  const unreadOnly = req.query.unread === 'true' || req.query.unread === '1';
  const limit = Math.min(Number.parseInt(req.query.limit, 10) || 50, 100);
  res.json(200, {
    items: notifications.listForUser(req.user.id, { unreadOnly, limit }),
    unreadCount: notifications.unreadCount(req.user.id),
  });
}

function unreadCount(req, res) {
  res.json(200, { unreadCount: notifications.unreadCount(req.user.id) });
}

function markRead(req, res) {
  const id = req.params.id ? Number(req.params.id) : null;
  const changed = notifications.markRead(req.user.id, id);
  res.json(200, { ok: true, updated: changed, unreadCount: notifications.unreadCount(req.user.id) });
}

module.exports = { list, unreadCount, markRead };
