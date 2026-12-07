'use strict';

/**
 * Bookings controller — create, list, respond (accept/decline), cancel.
 */
const bookingsService = require('../services/bookings');
const { validate } = require('../lib/validate');
const { errors } = require('../lib/errors');

const createSchema = {
  seats: { type: 'int', min: 1, max: 4, default: 1, label: 'Seats' },
  pickupNote: { type: 'string', max: 200, label: 'Pickup spot' },
  message: { type: 'string', max: 500, label: 'Message' },
};

function create(req, res) {
  const rideId = Number(req.params.rideId);
  if (!Number.isInteger(rideId) || rideId <= 0) throw errors.badRequest('Invalid ride id.');
  const data = validate(createSchema, req.body);
  const booking = bookingsService.create(req.user, rideId, data);
  res.json(201, { booking });
}

function listMine(req, res) {
  res.json(200, bookingsService.listMine(req.user, req.query));
}

function listIncoming(req, res) {
  res.json(200, bookingsService.listIncoming(req.user, req.query));
}

function getOne(req, res) {
  const booking = bookingsService.getById(req.user, Number(req.params.id));
  res.json(200, { booking });
}

function respond(req, res) {
  const decision = req.body && req.body.decision;
  if (decision !== 'accept' && decision !== 'decline') {
    throw errors.badRequest('decision must be "accept" or "decline".');
  }
  const booking = bookingsService.respond(req.user, Number(req.params.id), decision);
  res.json(200, { booking });
}

function cancel(req, res) {
  const booking = bookingsService.cancel(req.user, Number(req.params.id));
  res.json(200, { booking });
}

function pendingCount(req, res) {
  res.json(200, { count: bookingsService.pendingCount(req.user) });
}

module.exports = { create, listMine, listIncoming, getOne, respond, cancel, pendingCount };
