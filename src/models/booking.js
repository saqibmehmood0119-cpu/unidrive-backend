'use strict';

/**
 * Booking model — persistence and shaping for seat requests.
 */
const db = require('../db');

const SELECT_BASE = `
  SELECT b.*,
         p.name          AS passenger_name,
         p.department    AS passenger_department,
         p.rating_sum    AS passenger_rating_sum,
         p.rating_count  AS passenger_rating_count,
         p.trips_count   AS passenger_trips_count,
         p.phone         AS passenger_phone,
         r.from_location AS ride_from,
         r.to_location   AS ride_to,
         r.depart_at     AS ride_depart_at,
         r.fare          AS ride_fare,
         r.driver_id     AS ride_driver_id,
         d.name          AS driver_name,
         d.phone         AS driver_phone
    FROM bookings b
    JOIN users p ON p.id = b.passenger_id
    JOIN rides r ON r.id = b.ride_id
    JOIN users d ON d.id = r.driver_id
`;

function passengerRating(row) {
  if (!row.passenger_rating_count) return null;
  return Math.round((row.passenger_rating_sum / row.passenger_rating_count) * 10) / 10;
}

/**
 * Shape a booking. Contact details are unlocked only once the booking is
 * confirmed (mirrors the "phone unlocks after confirmation" UI copy).
 */
function toPublic(row, { viewerId = null } = {}) {
  if (!row) return null;
  const confirmed = row.status === 'confirmed' || row.status === 'completed';
  const viewerIsDriver = viewerId !== null && viewerId === row.ride_driver_id;
  const viewerIsPassenger = viewerId !== null && viewerId === row.passenger_id;
  const unlock = confirmed && (viewerIsDriver || viewerIsPassenger);

  return {
    id: row.id,
    rideId: row.ride_id,
    seats: row.seats,
    fareTotal: row.fare_total,
    pickupNote: row.pickup_note,
    message: row.message,
    status: row.status,
    respondedAt: row.responded_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ride: {
      id: row.ride_id,
      from: row.ride_from,
      to: row.ride_to,
      route: `${row.ride_from} to ${row.ride_to}`,
      departAt: row.ride_depart_at,
      fare: row.ride_fare,
      driverId: row.ride_driver_id,
      driverName: row.driver_name,
    },
    passenger: {
      id: row.passenger_id,
      name: row.passenger_name,
      department: row.passenger_department,
      rating: passengerRating(row),
      tripsCount: row.passenger_trips_count,
      phone: unlock && viewerIsDriver ? row.passenger_phone : null,
    },
    driverContact: unlock && viewerIsPassenger
      ? { name: row.driver_name, phone: row.driver_phone }
      : null,
    contactUnlocked: unlock,
  };
}

function findById(id) {
  return db.get(`${SELECT_BASE} WHERE b.id = ?`, [id]);
}

function findForRideAndPassenger(rideId, passengerId) {
  return db.get(
    `${SELECT_BASE} WHERE b.ride_id = ? AND b.passenger_id = ?`,
    [rideId, passengerId]
  );
}

function listByPassenger(passengerId, { statuses, limit = 50, offset = 0 }) {
  const where = ['b.passenger_id = ?'];
  const params = [passengerId];
  if (statuses && statuses.length) {
    where.push(`b.status IN (${statuses.map(() => '?').join(',')})`);
    params.push(...statuses);
  }
  const totalRow = db.get(`SELECT COUNT(*) AS c FROM bookings b WHERE ${where.join(' AND ')}`, params);
  const rows = db.all(
    `${SELECT_BASE} WHERE ${where.join(' AND ')} ORDER BY b.created_at DESC LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );
  return { rows, total: totalRow ? totalRow.c : 0 };
}

function listByDriver(driverId, { statuses, limit = 50, offset = 0 }) {
  const where = ['r.driver_id = ?'];
  const params = [driverId];
  if (statuses && statuses.length) {
    where.push(`b.status IN (${statuses.map(() => '?').join(',')})`);
    params.push(...statuses);
  }
  const totalRow = db.get(
    `SELECT COUNT(*) AS c FROM bookings b JOIN rides r ON r.id = b.ride_id WHERE ${where.join(' AND ')}`,
    params
  );
  const rows = db.all(
    `${SELECT_BASE} WHERE ${where.join(' AND ')} ORDER BY b.created_at DESC LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );
  return { rows, total: totalRow ? totalRow.c : 0 };
}

function create({ rideId, passengerId, seats, fareTotal, pickupNote, message }) {
  const { lastInsertRowid } = db.run(
    `INSERT INTO bookings (ride_id, passenger_id, seats, fare_total, pickup_note, message)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [rideId, passengerId, seats, fareTotal, pickupNote || null, message || null]
  );
  return findById(lastInsertRowid);
}

function setStatus(id, status) {
  db.run(
    `UPDATE bookings
        SET status = ?, responded_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'),
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
      WHERE id = ?`,
    [status, id]
  );
  return findById(id);
}

function pendingCountForDriver(driverId) {
  const row = db.get(
    `SELECT COUNT(*) AS c FROM bookings b
       JOIN rides r ON r.id = b.ride_id
      WHERE r.driver_id = ? AND b.status = 'pending'`,
    [driverId]
  );
  return row ? row.c : 0;
}

module.exports = {
  findById,
  findForRideAndPassenger,
  listByPassenger,
  listByDriver,
  create,
  setStatus,
  pendingCountForDriver,
  toPublic,
  passengerRating,
};
