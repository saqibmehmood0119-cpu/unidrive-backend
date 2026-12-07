'use strict';

/**
 * Rides controller — search, read, create, edit, cancel, complete, delete.
 */
const ridesService = require('../services/rides');
const { validate } = require('../lib/validate');

const createSchema = {
  from: { type: 'string', required: true, min: 2, max: 80, label: 'Pickup location' },
  to: { type: 'string', required: true, min: 2, max: 80, label: 'Destination' },
  departAt: { type: 'datetime', required: true, label: 'Departure time' },
  seats: { type: 'int', required: true, min: 1, max: 4, label: 'Seats' },
  fare: { type: 'int', required: true, min: 0, max: 100000, label: 'Fare per seat' },
  genderOnly: { type: 'boolean', default: false, label: 'Same gender only' },
  pickupNote: { type: 'string', max: 200, label: 'Pickup note' },
  vehicleModel: { type: 'string', max: 80, label: 'Vehicle model' },
  vehiclePlate: { type: 'string', max: 20, label: 'Vehicle plate' },
  phone: { type: 'phone', label: 'Contact phone' },
};

const updateSchema = {
  from: { type: 'string', min: 2, max: 80, label: 'Pickup location' },
  to: { type: 'string', min: 2, max: 80, label: 'Destination' },
  departAt: { type: 'datetime', label: 'Departure time' },
  seats: { type: 'int', min: 1, max: 4, label: 'Seats' },
  fare: { type: 'int', min: 0, max: 100000, label: 'Fare per seat' },
  genderOnly: { type: 'boolean', label: 'Same gender only' },
  pickupNote: { type: 'string', max: 200, label: 'Pickup note' },
  vehicleModel: { type: 'string', max: 80, label: 'Vehicle model' },
  vehiclePlate: { type: 'string', max: 20, label: 'Vehicle plate' },
  phone: { type: 'phone', label: 'Contact phone' },
  status: { type: 'enum', values: ['active', 'cancelled', 'completed'], label: 'Status' },
};

function search(req, res) {
  const result = ridesService.search(req.query);
  res.json(200, result);
}

/** Rides posted by the signed-in user (My Rides → Posted tab). */
function listMine(req, res) {
  const result = ridesService.listMine(req.user, req.query);
  res.json(200, result);
}

function getOne(req, res) {
  const ride = ridesService.getById(Number(req.params.id), req.user);
  res.json(200, { ride });
}

function create(req, res) {
  const data = validate(createSchema, req.body);
  const ride = ridesService.create(req.user, data);
  res.json(201, { ride });
}

function update(req, res) {
  const data = validate(updateSchema, req.body);
  const ride = ridesService.update(req.user, Number(req.params.id), data);
  res.json(200, { ride });
}

function cancel(req, res) {
  const result = ridesService.cancel(req.user, Number(req.params.id));
  res.json(200, result);
}

function complete(req, res) {
  const result = ridesService.complete(req.user, Number(req.params.id));
  res.json(200, result);
}

function remove(req, res) {
  const result = ridesService.remove(req.user, Number(req.params.id));
  res.json(200, result);
}

module.exports = { search, listMine, getOne, create, update, cancel, complete, remove };
