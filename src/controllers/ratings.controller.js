'use strict';

/**
 * Ratings controller — rate the other party after a completed trip.
 */
const ratingsService = require('../services/ratings');
const { validate } = require('../lib/validate');
const { errors } = require('../lib/errors');

const createSchema = {
  score: { type: 'int', min: 1, max: 5, required: true, label: 'Score' },
  comment: { type: 'string', max: 500, label: 'Comment' },
};

function create(req, res) {
  const bookingId = Number(req.params.id);
  if (!Number.isInteger(bookingId) || bookingId <= 0) throw errors.badRequest('Invalid booking id.');
  const data = validate(createSchema, req.body);
  const rating = ratingsService.create(req.user, bookingId, data);
  res.json(201, { rating });
}

function listMine(req, res) {
  res.json(200, ratingsService.listForUser(req.user.id, req.query));
}

module.exports = { create, listMine };
