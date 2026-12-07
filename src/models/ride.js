'use strict';

/**
 * Ride model — SQL access + shaping only. Business rules live in
 * services/rides.js so persistence and policy stay separable.
 */
const db = require('../db');

const SELECT_BASE = `
  SELECT r.*,
         u.name        AS driver_name,
         u.department  AS driver_department,
         u.rating_sum  AS driver_rating_sum,
         u.rating_count AS driver_rating_count,
         u.trips_count AS driver_trips_count,
         u.vehicle_model AS driver_vehicle_model,
         u.vehicle_plate AS driver_vehicle_plate,
         u.phone       AS driver_phone
    FROM rides r
    JOIN users u ON u.id = r.driver_id
`;

function driverRating(row) {
  if (!row.driver_rating_count) return null;
  return Math.round((row.driver_rating_sum / row.driver_rating_count) * 10) / 10;
}

/**
 * Public representation. Contact details (phone/plate) are only included
 * when `unlockContact` is true — i.e. for the driver and confirmed passengers.
 */
function toPublic(row, { unlockContact = false } = {}) {
  if (!row) return null;
  return {
    id: row.id,
    from: row.from_location,
    to: row.to_location,
    route: `${row.from_location} to ${row.to_location}`,
    departAt: row.depart_at,
    seatsTotal: row.seats_total,
    seatsAvailable: row.seats_available,
    fare: row.fare,
    genderOnly: !!row.gender_only,
    pickupNote: row.pickup_note,
    status: row.status,
    driver: {
      id: row.driver_id,
      name: row.driver_name,
      department: row.driver_department,
      rating: driverRating(row),
      tripsCount: row.driver_trips_count,
      vehicleModel: row.driver_vehicle_model,
      vehiclePlate: unlockContact ? row.driver_vehicle_plate : null,
      phone: unlockContact ? row.driver_phone : null,
    },
    vehicle: row.vehicle_model || row.driver_vehicle_model
      ? `${row.vehicle_model || row.driver_vehicle_model}${(row.vehicle_plate || row.driver_vehicle_plate) ? ' · ' + (row.vehicle_plate || row.driver_vehicle_plate) : ''}`
      : null,
    contactUnlocked: unlockContact,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function findById(id) {
  return db.get(`${SELECT_BASE} WHERE r.id = ?`, [id]);
}

/**
 * List rides with filters. All values are parameterised; ORDER BY is
 * whitelisted by the caller.
 */
function list({ statuses = ['active', 'full'], from, to, search, genderOnly, departingAfter, departingBefore, driverId, sortSql, limit, offset }) {
  const where = [];
  const params = [];

  if (statuses && statuses.length) {
    where.push(`r.status IN (${statuses.map(() => '?').join(',')})`);
    params.push(...statuses);
  }
  if (from) {
    where.push('LOWER(r.from_location) LIKE ?');
    params.push(`%${from.toLowerCase()}%`);
  }
  if (to) {
    where.push('LOWER(r.to_location) LIKE ?');
    params.push(`%${to.toLowerCase()}%`);
  }
  if (search) {
    where.push('(LOWER(r.from_location) LIKE ? OR LOWER(r.to_location) LIKE ? OR LOWER(u.name) LIKE ?)');
    const s = `%${search.toLowerCase()}%`;
    params.push(s, s, s);
  }
  if (genderOnly === true) where.push('r.gender_only = 1');
  if (departingAfter) { where.push('r.depart_at >= ?'); params.push(departingAfter); }
  if (departingBefore) { where.push('r.depart_at <= ?'); params.push(departingBefore); }
  if (driverId) { where.push('r.driver_id = ?'); params.push(driverId); }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const totalRow = db.get(
    `SELECT COUNT(*) AS c FROM rides r JOIN users u ON u.id = r.driver_id ${whereSql}`,
    params
  );

  const rows = db.all(
    `${SELECT_BASE} ${whereSql} ORDER BY ${sortSql} LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );

  return { rows, total: totalRow ? totalRow.c : 0 };
}

function create(data) {
  const { lastInsertRowid } = db.run(
    `INSERT INTO rides
       (driver_id, from_location, to_location, depart_at, seats_total, seats_available,
        fare, gender_only, pickup_note, vehicle_model, vehicle_plate, phone)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      data.driverId,
      data.from,
      data.to,
      data.departAt,
      data.seats,
      data.seats,
      data.fare,
      data.genderOnly ? 1 : 0,
      data.pickupNote || null,
      data.vehicleModel || null,
      data.vehiclePlate || null,
      data.phone || null,
    ]
  );
  return findById(lastInsertRowid);
}

function update(id, fields) {
  const map = {
    from: 'from_location',
    to: 'to_location',
    departAt: 'depart_at',
    fare: 'fare',
    genderOnly: 'gender_only',
    pickupNote: 'pickup_note',
    vehicleModel: 'vehicle_model',
    vehiclePlate: 'vehicle_plate',
    phone: 'phone',
    status: 'status',
    seatsAvailable: 'seats_available',
  };
  const sets = [];
  const params = [];
  for (const [key, column] of Object.entries(map)) {
    if (fields[key] === undefined) continue;
    sets.push(`${column} = ?`);
    params.push(typeof fields[key] === 'boolean' ? (fields[key] ? 1 : 0) : fields[key]);
  }
  if (!sets.length) return findById(id);
  sets.push(`updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`);
  db.run(`UPDATE rides SET ${sets.join(', ')} WHERE id = ?`, [...params, id]);
  return findById(id);
}

function adjustSeats(id, delta) {
  db.run(
    `UPDATE rides
        SET seats_available = MAX(0, MIN(seats_total, seats_available + ?)),
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
      WHERE id = ?`,
    [delta, id]
  );
}

function remove(id) {
  return db.run('DELETE FROM rides WHERE id = ?', [id]).changes;
}

module.exports = { findById, list, create, update, adjustSeats, remove, toPublic, driverRating };
