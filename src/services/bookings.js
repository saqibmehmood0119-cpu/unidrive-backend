'use strict';

/**
 * Booking service — seat request lifecycle.
 *
 * State machine:
 *   pending ──accept──▶ confirmed ──complete──▶ completed
 *      │                    │
 *      ├──decline──▶ declined│
 *      └──cancel───▶ cancelled ◀──cancel───┘
 *
 * Invariants enforced atomically inside a transaction:
 *  - Cannot book your own ride.
 *  - Ride must be active and have enough free seats.
 *  - One booking per (ride, passenger) — re-requesting after a decline is
 *    handled by reviving the existing row rather than inserting a duplicate.
 *  - Seat counts move on confirm / decline / cancel, never below zero.
 */
const db = require('../db');
const rideModel = require('../models/ride');
const bookingModel = require('../models/booking');
const notifications = require('./notifications');
const audit = require('./audit');
const { errors } = require('../lib/errors');
const { parsePagination, paginationMeta } = require('../lib/pagination');

function create(user, rideId, input) {
  if (!user.email_verified) {
    throw errors.forbidden('Verify your university email before booking a ride.');
  }
  const ride = rideModel.findById(rideId);
  if (!ride) throw errors.notFound('Ride');
  if (ride.driver_id === user.id) {
    throw errors.unprocessable('You cannot book your own ride.', 'OWN_RIDE');
  }
  if (ride.status !== 'active') {
    throw errors.unprocessable(
      ride.status === 'full' ? 'This ride is already full.' : 'This ride is no longer accepting bookings.',
      'RIDE_UNAVAILABLE'
    );
  }

  const seats = input.seats || 1;
  if (seats > ride.seats_available) {
    throw errors.unprocessable(
      `Only ${ride.seats_available} seat(s) left on this ride.`,
      'NOT_ENOUGH_SEATS'
    );
  }

  const existing = bookingModel.findForRideAndPassenger(rideId, user.id);
  if (existing) {
    if (existing.status === 'pending') {
      throw errors.conflict('You already have a pending request for this ride.', 'ALREADY_REQUESTED');
    }
    if (existing.status === 'confirmed') {
      throw errors.conflict('You already have a confirmed seat on this ride.', 'ALREADY_BOOKED');
    }
    if (existing.status === 'completed') {
      throw errors.conflict('This trip is already completed.', 'ALREADY_COMPLETED');
    }
    // declined / cancelled → allow re-request by reviving the row
    const revived = db.transaction(() => {
      db.run(
        `UPDATE bookings
            SET status = 'pending', seats = ?, fare_total = ?, pickup_note = ?, message = ?,
                responded_at = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
          WHERE id = ?`,
        [seats, seats * ride.fare, input.pickupNote || null, input.message || null, existing.id]
      );
      return bookingModel.findById(existing.id);
    });
    notifyDriver(ride, revived, user);
    audit.record({ actorId: user.id, action: 'booking.reopen', entityType: 'booking', entityId: revived.id });
    return bookingModel.toPublic(revived, { viewerId: user.id });
  }

  const booking = db.transaction(() => {
    const created = bookingModel.create({
      rideId,
      passengerId: user.id,
      seats,
      fareTotal: seats * ride.fare,
      pickupNote: input.pickupNote,
      message: input.message,
    });
    return created;
  });

  notifyDriver(ride, booking, user);
  audit.record({ actorId: user.id, action: 'booking.create', entityType: 'booking', entityId: booking.id });
  return bookingModel.toPublic(booking, { viewerId: user.id });
}

function notifyDriver(ride, booking, passenger) {
  notifications.create({
    userId: ride.driver_id,
    type: 'booking.requested',
    title: 'New seat request',
    body: `${passenger.name} requested ${booking.seats} seat(s) on your ride from ${ride.from_location} to ${ride.to_location}.`,
    data: { rideId: ride.id, bookingId: booking.id },
  });
}

function getById(user, id) {
  const booking = bookingModel.findById(id);
  if (!booking) throw errors.notFound('Booking');
  if (booking.passenger_id !== user.id && booking.ride_driver_id !== user.id && user.role !== 'admin') {
    throw errors.forbidden('You do not have access to this booking.');
  }
  return bookingModel.toPublic(booking, { viewerId: user.id });
}

function listMine(user, query) {
  const { page, limit, offset } = parsePagination(query);
  const statuses = query.status ? [String(query.status)] : null;
  const { rows, total } = bookingModel.listByPassenger(user.id, { statuses, limit, offset });
  return {
    items: rows.map((b) => bookingModel.toPublic(b, { viewerId: user.id })),
    meta: paginationMeta({ page, limit, offset }, total),
  };
}

function listIncoming(user, query) {
  const { page, limit, offset } = parsePagination(query);
  const statuses = query.status ? [String(query.status)] : ['pending'];
  const { rows, total } = bookingModel.listByDriver(user.id, { statuses, limit, offset });
  return {
    items: rows.map((b) => bookingModel.toPublic(b, { viewerId: user.id })),
    meta: paginationMeta({ page, limit, offset }, total),
  };
}

function respond(user, id, decision) {
  const booking = bookingModel.findById(id);
  if (!booking) throw errors.notFound('Booking');
  if (booking.ride_driver_id !== user.id && user.role !== 'admin') {
    throw errors.forbidden('Only the driver can respond to this request.');
  }
  if (booking.status !== 'pending') {
    throw errors.unprocessable(
      `This request is already ${booking.status}.`,
      'BOOKING_NOT_PENDING'
    );
  }
  const ride = rideModel.findById(booking.ride_id);
  if (!ride || ride.status === 'cancelled') {
    throw errors.unprocessable('This ride has been cancelled.', 'RIDE_CANCELLED');
  }

  if (decision === 'accept') {
    if (ride.seats_available < booking.seats) {
      throw errors.unprocessable(
        `Not enough seats left to accept (${ride.seats_available} available, ${booking.seats} requested).`,
        'NOT_ENOUGH_SEATS'
      );
    }

    const updated = db.transaction(() => {
      const next = bookingModel.setStatus(id, 'confirmed');
      rideModel.adjustSeats(ride.id, -booking.seats);
      const fresh = rideModel.findById(ride.id);
      if (fresh.seats_available === 0) {
        db.run(`UPDATE rides SET status = 'full' WHERE id = ?`, [ride.id]);
      }
      return next;
    });

    notifications.create({
      userId: booking.passenger_id,
      type: 'booking.confirmed',
      title: 'Seat confirmed',
      body: `${user.name} accepted your request. Contact details are now unlocked.`,
      data: { rideId: ride.id, bookingId: id },
    });
    audit.record({ actorId: user.id, action: 'booking.accept', entityType: 'booking', entityId: id });
    return bookingModel.toPublic(updated, { viewerId: user.id });
  }

  if (decision === 'decline') {
    const updated = bookingModel.setStatus(id, 'declined');
    notifications.create({
      userId: booking.passenger_id,
      type: 'booking.declined',
      title: 'Request declined',
      body: `Your request for ${ride.from_location} to ${ride.to_location} was declined.`,
      data: { rideId: ride.id, bookingId: id },
    });
    audit.record({ actorId: user.id, action: 'booking.decline', entityType: 'booking', entityId: id });
    return bookingModel.toPublic(updated, { viewerId: user.id });
  }

  throw errors.badRequest('Decision must be "accept" or "decline".');
}

function cancel(user, id) {
  const booking = bookingModel.findById(id);
  if (!booking) throw errors.notFound('Booking');
  if (booking.passenger_id !== user.id && user.role !== 'admin') {
    throw errors.forbidden('Only the passenger can cancel this booking.');
  }
  if (!['pending', 'confirmed'].includes(booking.status)) {
    throw errors.unprocessable(`This booking is already ${booking.status}.`, 'BOOKING_CLOSED');
  }

  const updated = db.transaction(() => {
    const next = bookingModel.setStatus(id, 'cancelled');
    if (booking.status === 'confirmed') {
      rideModel.adjustSeats(booking.ride_id, booking.seats);
      const ride = rideModel.findById(booking.ride_id);
      if (ride && ride.status === 'full' && ride.seats_available > 0) {
        db.run(`UPDATE rides SET status = 'active' WHERE id = ?`, [ride.id]);
      }
    }
    return next;
  });

  notifications.create({
    userId: booking.ride_driver_id,
    type: 'booking.cancelled',
    title: 'Booking cancelled',
    body: `${booking.passenger_name} cancelled their booking on your ride.`,
    data: { rideId: booking.ride_id, bookingId: id },
  });
  audit.record({ actorId: user.id, action: 'booking.cancel', entityType: 'booking', entityId: id });
  return bookingModel.toPublic(updated, { viewerId: user.id });
}

function pendingCount(user) {
  return bookingModel.pendingCountForDriver(user.id);
}

module.exports = {
  create,
  getById,
  listMine,
  listIncoming,
  respond,
  cancel,
  pendingCount,
};
