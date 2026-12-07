'use strict';

/**
 * Ratings — either participant rates the other once per completed booking.
 * Aggregates are denormalised onto users for cheap reads.
 */
const db = require('../db');
const audit = require('./audit');
const notifications = require('./notifications');
const { errors } = require('../lib/errors');
const { parsePagination, paginationMeta } = require('../lib/pagination');

function create(user, bookingId, { score, comment }) {
  const booking = db.get(
    `SELECT b.*, r.driver_id, r.from_location, r.to_location
       FROM bookings b JOIN rides r ON r.id = b.ride_id
      WHERE b.id = ?`,
    [bookingId]
  );
  if (!booking) throw errors.notFound('Booking');

  // Check membership before status so outsiders always get 403.
  let rateeId;
  if (booking.passenger_id === user.id) rateeId = booking.driver_id;
  else if (booking.driver_id === user.id) rateeId = booking.passenger_id;
  else throw errors.forbidden('You were not part of this trip.');

  if (booking.status !== 'completed') {
    throw errors.unprocessable('You can only rate a completed trip.', 'NOT_COMPLETED');
  }

  const existing = db.get('SELECT id FROM ratings WHERE booking_id = ? AND rater_id = ?', [bookingId, user.id]);
  if (existing) {
    throw errors.conflict('You have already rated this trip.', 'ALREADY_RATED');
  }

  const inserted = db.transaction(() => {
    const res = db.run(
      `INSERT INTO ratings (booking_id, rater_id, ratee_id, score, comment) VALUES (?, ?, ?, ?, ?)`,
      [bookingId, user.id, rateeId, score, comment || null]
    );
    db.run(
      `UPDATE users SET rating_sum = rating_sum + ?, rating_count = rating_count + 1 WHERE id = ?`,
      [score, rateeId]
    );
    return res;
  });

  notifications.create({
    userId: rateeId,
    type: 'rating.received',
    title: 'New rating',
    body: `${user.name} rated your trip ${score}/5.`,
    data: { bookingId, ratingId: inserted.lastInsertRowid },
  });
  audit.record({ actorId: user.id, action: 'rating.create', entityType: 'rating', entityId: inserted.lastInsertRowid });

  return db.get(
    `SELECT id, booking_id AS bookingId, ratee_id AS rateeId, score, comment, created_at AS createdAt
       FROM ratings WHERE id = ?`,
    [inserted.lastInsertRowid]
  );
}

/**
 * Ratings the caller has written, newest first. Each row includes a small
 * snapshot of the ratee and the booking it belongs to.
 */
function listForUser(userId, query) {
  const { page, limit, offset } = parsePagination(query);
  const total = db.get('SELECT COUNT(*) AS c FROM ratings WHERE rater_id = ?', [userId]).c;
  const rows = db.all(
    `SELECT ra.id, ra.booking_id, ra.ratee_id, ra.score, ra.comment, ra.created_at,
            u.name AS ratee_name,
            b.ride_id,
            r.from_location, r.to_location, r.depart_at
       FROM ratings ra
       JOIN users u  ON u.id = ra.ratee_id
       JOIN bookings b ON b.id = ra.booking_id
       JOIN rides r   ON r.id = b.ride_id
      WHERE ra.rater_id = ?
      ORDER BY ra.created_at DESC
      LIMIT ? OFFSET ?`,
    [userId, limit, offset]
  );

  return {
    items: rows.map((r) => ({
      id: r.id,
      bookingId: r.booking_id,
      rateeId: r.ratee_id,
      rateeName: r.ratee_name,
      score: r.score,
      comment: r.comment,
      ride: { id: r.ride_id, from: r.from_location, to: r.to_location, departAt: r.depart_at },
      createdAt: r.created_at,
    })),
    meta: paginationMeta({ page, limit, offset }, total),
  };
}

module.exports = { create, listForUser };
