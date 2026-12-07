'use strict';

/**
 * Ride service — business rules for posting, editing, cancelling and
 * searching rides.
 *
 * Rules enforced here:
 *  - Only verified students may post.
 *  - Departure must be in the future (small grace window for clock skew).
 *  - Seats 1..4, fare 0..100000 (matches the schema CHECK constraints).
 *  - A driver cannot book their own ride.
 *  - Gender-only rides are a flag; eligibility is enforced at booking time.
 *  - Cancelling a ride declines all pending bookings and notifies passengers.
 */
const db = require('../db');
const rideModel = require('../models/ride');
const bookingModel = require('../models/booking');
const notifications = require('./notifications');
const audit = require('./audit');
const { errors } = require('../lib/errors');
const { parsePagination, paginationMeta } = require('../lib/pagination');

const SORT_COLUMNS = {
  departAt: 'r.depart_at',
  fare: 'r.fare',
  seats: 'r.seats_available',
  createdAt: 'r.created_at',
};

function assertFutureDeparture(departAt) {
  const t = new Date(departAt).getTime();
  if (Number.isNaN(t)) throw errors.badRequest('Departure time is invalid.');
  if (t < Date.now() - 60_000) {
    throw errors.unprocessable('Departure time must be in the future.', 'DEPARTURE_IN_PAST');
  }
}

function search(query) {
  const { page, limit, offset } = parsePagination(query);
  const sortSql = (() => {
    const key = String(query.sort || 'departAt');
    const col = SORT_COLUMNS[key] || SORT_COLUMNS.departAt;
    const dir = String(query.order || 'asc').toLowerCase() === 'desc' ? 'DESC' : 'ASC';
    return `${col} ${dir}`;
  })();

  const departingAfter = query.after ? new Date(query.after).toISOString() : new Date(Date.now() - 60_000).toISOString();
  const departingBefore = query.before ? new Date(query.before).toISOString() : null;

  const { rows, total } = rideModel.list({
    statuses: ['active', 'full'],
    from: query.from ? String(query.from).slice(0, 80) : null,
    to: query.to ? String(query.to).slice(0, 80) : null,
    search: query.q ? String(query.q).slice(0, 80) : null,
    genderOnly: query.genderOnly === 'true' || query.genderOnly === '1' ? true : null,
    departingAfter,
    departingBefore,
    sortSql,
    limit,
    offset,
  });

  return {
    items: rows.map((r) => rideModel.toPublic(r)),
    meta: paginationMeta({ page, limit, offset }, total),
  };
}

function listMine(user, query) {
  const { page, limit, offset } = parsePagination(query);
  const statuses = query.status
    ? [String(query.status)]
    : ['active', 'full', 'cancelled', 'completed'];
  const { rows, total } = rideModel.list({
    statuses,
    driverId: user.id,
    sortSql: 'r.depart_at DESC',
    limit,
    offset,
  });
  return {
    items: rows.map((r) => rideModel.toPublic(r, { unlockContact: true })),
    meta: paginationMeta({ page, limit, offset }, total),
  };
}

function getById(id, viewer) {
  const row = rideModel.findById(id);
  if (!row) throw errors.notFound('Ride');
  const unlock = canSeeContact(row, viewer);
  return rideModel.toPublic(row, { unlockContact: unlock });
}

/**
 * Contact (phone, plate) is visible to the driver and to passengers whose
 * booking is confirmed.
 */
function canSeeContact(row, viewer) {
  if (!viewer) return false;
  if (viewer.id === row.driver_id) return true;
  if (viewer.role === 'admin') return true;
  const booking = db.get(
    `SELECT status FROM bookings WHERE ride_id = ? AND passenger_id = ?`,
    [row.id, viewer.id]
  );
  return !!booking && ['confirmed', 'completed'].includes(booking.status);
}

function create(user, input) {
  if (!user.email_verified) {
    throw errors.forbidden('Verify your university email before posting a ride.');
  }
  assertFutureDeparture(input.departAt);

  const row = db.transaction(() => {
    const created = rideModel.create({
      driverId: user.id,
      from: input.from,
      to: input.to,
      departAt: new Date(input.departAt).toISOString(),
      seats: input.seats,
      fare: input.fare,
      genderOnly: !!input.genderOnly,
      pickupNote: input.pickupNote,
      vehicleModel: input.vehicleModel || user.vehicle_model,
      vehiclePlate: input.vehiclePlate || user.vehicle_plate,
      phone: input.phone || user.phone,
    });

    // Offer to save the route for one-tap re-posting.
    db.run(
      `INSERT INTO saved_routes (user_id, label, from_location, to_location, default_time, default_seats, default_fare)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (user_id, from_location, to_location) DO UPDATE SET
         label = excluded.label,
         default_time = excluded.default_time,
         default_seats = excluded.default_seats,
         default_fare = excluded.default_fare`,
      [
        user.id,
        `${input.from} to ${input.to}`,
        input.from,
        input.to,
        new Date(input.departAt).toISOString().slice(11, 16),
        input.seats,
        input.fare,
      ]
    );

    return created;
  });

  audit.record({ actorId: user.id, action: 'ride.create', entityType: 'ride', entityId: row.id });
  return rideModel.toPublic(row, { unlockContact: true });
}

function update(user, id, input) {
  const row = rideModel.findById(id);
  if (!row) throw errors.notFound('Ride');
  if (row.driver_id !== user.id && user.role !== 'admin') {
    throw errors.forbidden('Only the driver can edit this ride.');
  }
  if (row.status === 'cancelled' || row.status === 'completed') {
    throw errors.unprocessable('This ride can no longer be edited.', 'RIDE_CLOSED');
  }
  if (input.departAt) assertFutureDeparture(input.departAt);

  // Changing seat capacity must not strand already-confirmed passengers.
  if (input.seats !== undefined) {
    const confirmed = db.get(
      `SELECT COALESCE(SUM(seats), 0) AS s FROM bookings WHERE ride_id = ? AND status = 'confirmed'`,
      [id]
    );
    const bookedSeats = confirmed ? confirmed.s : 0;
    if (input.seats < bookedSeats) {
      throw errors.unprocessable(
        `You already have ${bookedSeats} confirmed seat(s). Capacity cannot be lower than that.`,
        'CAPACITY_BELOW_BOOKINGS'
      );
    }
    const available = input.seats - bookedSeats;
    db.run(
      `UPDATE rides SET seats_total = ?, seats_available = ?,
          updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`,
      [input.seats, available, id]
    );
  }

  const updated = rideModel.update(id, {
    from: input.from,
    to: input.to,
    departAt: input.departAt ? new Date(input.departAt).toISOString() : undefined,
    fare: input.fare,
    genderOnly: input.genderOnly,
    pickupNote: input.pickupNote,
    vehicleModel: input.vehicleModel,
    vehiclePlate: input.vehiclePlate,
    phone: input.phone,
    status: input.status,
  });

  audit.record({ actorId: user.id, action: 'ride.update', entityType: 'ride', entityId: id });
  return rideModel.toPublic(updated, { unlockContact: true });
}

function cancel(user, id) {
  const row = rideModel.findById(id);
  if (!row) throw errors.notFound('Ride');
  if (row.driver_id !== user.id && user.role !== 'admin') {
    throw errors.forbidden('Only the driver can cancel this ride.');
  }
  if (row.status === 'cancelled') {
    throw errors.unprocessable('This ride is already cancelled.', 'ALREADY_CANCELLED');
  }
  if (row.status === 'completed') {
    throw errors.unprocessable('Completed rides cannot be cancelled.', 'RIDE_COMPLETED');
  }

  const affected = db.transaction(() => {
    const pending = db.all(
      `SELECT b.id, b.passenger_id FROM bookings b WHERE b.ride_id = ? AND b.status IN ('pending','confirmed')`,
      [id]
    );
    for (const b of pending) {
      db.run(
        `UPDATE bookings SET status = 'cancelled', responded_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'),
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`,
        [b.id]
      );
      notifications.create({
        userId: b.passenger_id,
        type: 'booking.cancelled',
        title: 'Ride cancelled',
        body: `${row.driver_name} cancelled the ride from ${row.from_location} to ${row.to_location}.`,
        data: { rideId: id, bookingId: b.id },
      });
    }
    db.run(
      `UPDATE rides SET status = 'cancelled', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`,
      [id]
    );
    return pending.length;
  });

  audit.record({ actorId: user.id, action: 'ride.cancel', entityType: 'ride', entityId: id, metadata: { affected } });
  return { id, status: 'cancelled', cancelledBookings: affected };
}

function complete(user, id) {
  const row = rideModel.findById(id);
  if (!row) throw errors.notFound('Ride');
  if (row.driver_id !== user.id && user.role !== 'admin') {
    throw errors.forbidden('Only the driver can complete this ride.');
  }
  if (row.status === 'cancelled') {
    throw errors.unprocessable('Cancelled rides cannot be completed.', 'RIDE_CANCELLED');
  }

  db.transaction(() => {
    db.run(
      `UPDATE rides SET status = 'completed', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`,
      [id]
    );
    const confirmed = db.all(
      `SELECT id, passenger_id FROM bookings WHERE ride_id = ? AND status = 'confirmed'`,
      [id]
    );
    for (const b of confirmed) {
      db.run(
        `UPDATE bookings SET status = 'completed', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`,
        [b.id]
      );
      db.run(`UPDATE users SET trips_count = trips_count + 1 WHERE id IN (?, ?)`, [row.driver_id, b.passenger_id]);
      notifications.create({
        userId: b.passenger_id,
        type: 'booking.completed',
        title: 'Trip completed',
        body: `Your ride from ${row.from_location} to ${row.to_location} is complete. Please rate your driver.`,
        data: { rideId: id, bookingId: b.id },
      });
    }
  });

  audit.record({ actorId: user.id, action: 'ride.complete', entityType: 'ride', entityId: id });
  return { id, status: 'completed' };
}

function remove(user, id) {
  const row = rideModel.findById(id);
  if (!row) throw errors.notFound('Ride');
  if (row.driver_id !== user.id && user.role !== 'admin') {
    throw errors.forbidden('Only the driver can delete this ride.');
  }
  if (row.status !== 'cancelled' && user.role !== 'admin') {
    throw errors.unprocessable('Cancel the ride before deleting it.', 'RIDE_NOT_CANCELLED');
  }
  rideModel.remove(id);
  audit.record({ actorId: user.id, action: 'ride.delete', entityType: 'ride', entityId: id });
  return { id };
}

module.exports = {
  search,
  listMine,
  getById,
  create,
  update,
  cancel,
  complete,
  remove,
  canSeeContact,
};
