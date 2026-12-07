'use strict';

/**
 * Admin controller — user management, platform stats, audit trail.
 * Every route here is gated by requireAdmin in the router.
 */
const db = require('../db');
const authService = require('../services/auth');
const sessions = require('../services/sessions');
const audit = require('../services/audit');
const { errors } = require('../lib/errors');
const { validate } = require('../lib/validate');
const { parsePagination, paginationMeta } = require('../lib/pagination');

function listUsers(req, res) {
  const { page, limit, offset } = parsePagination(req.query);
  const where = [];
  const params = [];
  if (req.query.q) {
    where.push('(LOWER(name) LIKE ? OR LOWER(email) LIKE ?)');
    const s = `%${String(req.query.q).toLowerCase()}%`;
    params.push(s, s);
  }
  if (req.query.status) {
    where.push('status = ?');
    params.push(String(req.query.status));
  }
  if (req.query.role) {
    where.push('role = ?');
    params.push(String(req.query.role));
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = db.get(`SELECT COUNT(*) AS c FROM users ${whereSql}`, params).c;
  const rows = db.all(
    `SELECT id, name, email, role, status, email_verified, department,
            rating_sum, rating_count, trips_count, created_at
       FROM users ${whereSql}
      ORDER BY created_at DESC LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );
  res.json(200, {
    items: rows.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      status: u.status,
      emailVerified: !!u.email_verified,
      department: u.department,
      rating: u.rating_count ? Math.round((u.rating_sum / u.rating_count) * 10) / 10 : null,
      tripsCount: u.trips_count,
      createdAt: u.created_at,
    })),
    meta: paginationMeta({ page, limit, offset }, total),
  });
}

function getUser(req, res) {
  const user = authService.findUserById(Number(req.params.id));
  if (!user) throw errors.notFound('User');
  res.json(200, { user: authService.publicUser(user) });
}

function setUserStatus(req, res) {
  const data = validate(
    {
      status: { type: 'enum', required: true, values: ['active', 'suspended'], label: 'Status' },
    },
    req.body
  );
  const user = authService.findUserById(Number(req.params.id));
  if (!user) throw errors.notFound('User');
  if (user.id === req.user.id) throw errors.unprocessable('You cannot change your own status.', 'SELF_STATUS');
  if (user.role === 'admin') throw errors.forbidden('Administrator accounts cannot be suspended here.');

  db.run('UPDATE users SET status = ? WHERE id = ?', [data.status, user.id]);
  if (data.status === 'suspended') {
    sessions.destroyAllForUser(user.id);
  }
  audit.record({
    actorId: req.user.id,
    action: `admin.user_${data.status}`,
    entityType: 'user',
    entityId: user.id,
  });
  res.json(200, { user: authService.publicUser(authService.findUserById(user.id)) });
}

function setUserRole(req, res) {
  const data = validate(
    { role: { type: 'enum', required: true, values: ['student', 'admin'], label: 'Role' } },
    req.body
  );
  const user = authService.findUserById(Number(req.params.id));
  if (!user) throw errors.notFound('User');
  if (user.id === req.user.id) throw errors.unprocessable('You cannot change your own role.', 'SELF_ROLE');
  db.run('UPDATE users SET role = ? WHERE id = ?', [data.role, user.id]);
  audit.record({ actorId: req.user.id, action: 'admin.user_role', entityType: 'user', entityId: user.id, metadata: { role: data.role } });
  res.json(200, { user: authService.publicUser(authService.findUserById(user.id)) });
}

function stats(req, res) {
  const one = (sql) => db.get(sql).c;
  res.json(200, {
    users: one('SELECT COUNT(*) AS c FROM users'),
    verifiedUsers: one('SELECT COUNT(*) AS c FROM users WHERE email_verified = 1'),
    suspendedUsers: one('SELECT COUNT(*) AS c FROM users WHERE status = \'suspended\''),
    rides: one('SELECT COUNT(*) AS c FROM rides'),
    activeRides: one("SELECT COUNT(*) AS c FROM rides WHERE status IN ('active','full')"),
    bookings: one('SELECT COUNT(*) AS c FROM bookings'),
    pendingBookings: one("SELECT COUNT(*) AS c FROM bookings WHERE status = 'pending'"),
    openReports: one("SELECT COUNT(*) AS c FROM reports WHERE status IN ('open','reviewing')"),
    completedTrips: one("SELECT COUNT(*) AS c FROM bookings WHERE status = 'completed'"),
  });
}

function auditLogs(req, res) {
  const { page, limit, offset } = parsePagination(req.query);
  const total = db.get('SELECT COUNT(*) AS c FROM audit_logs').c;
  const rows = db.all(
    `SELECT a.id, a.action, a.entity_type, a.entity_id, a.ip, a.metadata, a.created_at,
            u.name AS actor_name, u.email AS actor_email
       FROM audit_logs a
       LEFT JOIN users u ON u.id = a.actor_id
      ORDER BY a.created_at DESC LIMIT ? OFFSET ?`,
    [limit, offset]
  );
  res.json(200, {
    items: rows.map((r) => ({
      id: r.id,
      action: r.action,
      entityType: r.entity_type,
      entityId: r.entity_id,
      ip: r.ip,
      metadata: r.metadata ? safeParse(r.metadata) : null,
      actor: r.actor_name ? { name: r.actor_name, email: r.actor_email } : null,
      createdAt: r.created_at,
    })),
    meta: paginationMeta({ page, limit, offset }, total),
  });
}

function safeParse(s) {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

module.exports = { listUsers, getUser, setUserStatus, setUserRole, stats, auditLogs };
