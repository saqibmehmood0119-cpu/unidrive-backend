'use strict';

/**
 * Safety reports. Any verified student can report a user or a specific ride.
 * Reports land in an admin review queue; the reporter gets a confirmation.
 */
const db = require('../db');
const audit = require('./audit');
const notifications = require('./notifications');
const { errors } = require('../lib/errors');
const { parsePagination, paginationMeta } = require('../lib/pagination');

function create(user, input) {
  let reportedUserId = input.reportedUserId || null;
  let rideId = input.rideId || null;
  let bookingId = input.bookingId || null;

  // Derive the reported user from a ride/booking when not given explicitly.
  if (rideId) {
    const ride = db.get('SELECT id, driver_id FROM rides WHERE id = ?', [rideId]);
    if (!ride) throw errors.notFound('Ride');
    if (!reportedUserId) reportedUserId = ride.driver_id;
  }
  if (bookingId) {
    const booking = db.get(
      `SELECT b.id, b.passenger_id, r.driver_id FROM bookings b
         JOIN rides r ON r.id = b.ride_id WHERE b.id = ?`,
      [bookingId]
    );
    if (!booking) throw errors.notFound('Booking');
    rideId = rideId || booking.id;
    if (!reportedUserId) {
      reportedUserId = booking.passenger_id === user.id ? booking.driver_id : booking.passenger_id;
    }
  }

  if (reportedUserId) {
    const target = db.get('SELECT id FROM users WHERE id = ?', [reportedUserId]);
    if (!target) throw errors.notFound('User');
    if (reportedUserId === user.id) {
      throw errors.unprocessable('You cannot report yourself.', 'SELF_REPORT');
    }
  }

  // Simple abuse guard: max 5 open reports per reporter.
  const open = db.get(
    `SELECT COUNT(*) AS c FROM reports WHERE reporter_id = ? AND status IN ('open','reviewing')`,
    [user.id]
  );
  if (open.c >= 5) {
    throw errors.unprocessable('You already have several reports under review.', 'REPORT_LIMIT');
  }

  const { lastInsertRowid } = db.run(
    `INSERT INTO reports (reporter_id, reported_user_id, ride_id, booking_id, category, description)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [user.id, reportedUserId, rideId, bookingId, input.category || 'other', input.description]
  );

  audit.record({
    actorId: user.id,
    action: 'report.create',
    entityType: 'report',
    entityId: lastInsertRowid,
    metadata: { reportedUserId, category: input.category },
  });

  return db.get(
    `SELECT id, category, description, status, created_at AS createdAt FROM reports WHERE id = ?`,
    [lastInsertRowid]
  );
}

function listMine(user, query) {
  const { page, limit, offset } = parsePagination(query);
  const total = db.get('SELECT COUNT(*) AS c FROM reports WHERE reporter_id = ?', [user.id]).c;
  const rows = db.all(
    `SELECT id, category, description, status, resolution_note AS resolutionNote,
            created_at AS createdAt, resolved_at AS resolvedAt
       FROM reports WHERE reporter_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?`,
    [user.id, limit, offset]
  );
  return { items: rows, meta: paginationMeta({ page, limit, offset }, total) };
}

function listAll(query) {
  const { page, limit, offset } = parsePagination(query);
  const status = query.status ? String(query.status) : null;
  const where = status ? 'WHERE rp.status = ?' : '';
  const params = status ? [status] : [];
  const total = db.get(`SELECT COUNT(*) AS c FROM reports rp ${where}`, params).c;
  const rows = db.all(
    `SELECT rp.id, rp.category, rp.description, rp.status,
            rp.resolution_note AS resolutionNote, rp.created_at AS createdAt,
            rp.resolved_at AS resolvedAt,
            reporter.name AS reporterName, reporter.id AS reporterId,
            target.name AS reportedUserName, target.id AS reportedUserId,
            rp.ride_id AS rideId, rp.booking_id AS bookingId
       FROM reports rp
       JOIN users reporter ON reporter.id = rp.reporter_id
       LEFT JOIN users target ON target.id = rp.reported_user_id
       ${where}
       ORDER BY rp.created_at DESC LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );
  return { items: rows, meta: paginationMeta({ page, limit, offset }, total) };
}

function resolve(admin, id, { status, resolutionNote }) {
  const report = db.get('SELECT * FROM reports WHERE id = ?', [id]);
  if (!report) throw errors.notFound('Report');
  db.run(
    `UPDATE reports SET status = ?, resolution_note = ?,
        resolved_at = CASE WHEN ? IN ('resolved','dismissed')
                           THEN strftime('%Y-%m-%dT%H:%M:%fZ','now') ELSE NULL END
      WHERE id = ?`,
    [status, resolutionNote || null, status, id]
  );
  notifications.create({
    userId: report.reporter_id,
    type: 'report.updated',
    title: 'Report update',
    body: `Your safety report has been marked as ${status}.`,
    data: { reportId: id },
  });
  audit.record({ actorId: admin.id, action: 'report.resolve', entityType: 'report', entityId: id, metadata: { status } });
  return db.get(
    `SELECT id, category, description, status, resolution_note AS resolutionNote,
            created_at AS createdAt, resolved_at AS resolvedAt FROM reports WHERE id = ?`,
    [id]
  );
}

module.exports = { create, listMine, listAll, resolve };
