'use strict';

/**
 * Reports controller — safety reporting for students, review queue for admins.
 */
const reportsService = require('../services/reports');
const { validate } = require('../lib/validate');

const createSchema = {
  category: {
    type: 'enum',
    values: ['harassment', 'safety', 'no_show', 'payment', 'fake_profile', 'other'],
    default: 'other',
    label: 'Category',
  },
  description: { type: 'string', required: true, min: 10, max: 1000, label: 'Description' },
  reportedUserId: { type: 'int', min: 1, label: 'Reported user' },
  rideId: { type: 'int', min: 1, label: 'Ride' },
  bookingId: { type: 'int', min: 1, label: 'Booking' },
};

function create(req, res) {
  const data = validate(createSchema, req.body);
  res.json(201, { report: reportsService.create(req.user, data) });
}

function listMine(req, res) {
  res.json(200, reportsService.listMine(req.user, req.query));
}

function listAll(req, res) {
  res.json(200, reportsService.listAll(req.query));
}

function resolve(req, res) {
  const data = validate(
    {
      status: { type: 'enum', required: true, values: ['open', 'reviewing', 'resolved', 'dismissed'], label: 'Status' },
      resolutionNote: { type: 'string', max: 1000, label: 'Resolution note' },
    },
    req.body
  );
  res.json(200, { report: reportsService.resolve(req.user, Number(req.params.id), data) });
}

module.exports = { create, listMine, listAll, resolve };
