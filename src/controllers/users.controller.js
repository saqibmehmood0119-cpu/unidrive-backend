'use strict';

/**
 * Users controller — profile, saved routes, trusted contacts, password, delete.
 */
const usersService = require('../services/users');
const sessionService = require('../services/sessions');
const { validate } = require('../lib/validate');

const profileSchema = {
  name: { type: 'string', min: 2, max: 80, label: 'Full name' },
  department: { type: 'string', max: 80, label: 'Department' },
  phone: { type: 'phone', label: 'Phone' },
  vehicleModel: { type: 'string', max: 80, label: 'Vehicle model' },
  vehiclePlate: { type: 'string', max: 20, label: 'Vehicle plate' },
  language: { type: 'enum', values: ['en', 'ur'], label: 'Language' },
};

const savedRouteSchema = {
  label: { type: 'string', required: true, min: 2, max: 80, label: 'Label' },
  from: { type: 'string', required: true, min: 2, max: 80, label: 'From' },
  to: { type: 'string', required: true, min: 2, max: 80, label: 'To' },
  defaultTime: { type: 'string', max: 10, label: 'Default time' },
  defaultSeats: { type: 'int', min: 1, max: 4, label: 'Default seats' },
  defaultFare: { type: 'int', min: 0, max: 100000, label: 'Default fare' },
};

const contactSchema = {
  name: { type: 'string', required: true, min: 2, max: 80, label: 'Contact name' },
  phone: { type: 'phone', required: true, label: 'Contact phone' },
  relation: { type: 'string', max: 40, label: 'Relation' },
};

function me(req, res) {
  res.json(200, usersService.getProfile(req.user.id));
}

function updateMe(req, res) {
  const data = validate(profileSchema, req.body);
  res.json(200, usersService.updateProfile(req.user, data));
}

async function changePassword(req, res) {
  const data = validate(
    {
      currentPassword: { type: 'string', required: true, max: 200, label: 'Current password' },
      newPassword: { type: 'password', required: true, label: 'New password' },
    },
    req.body
  );
  const result = await usersService.changePassword(req.user, data);
  res.json(200, result);
}

async function deleteMe(req, res) {
  const data = validate({ password: { type: 'string', required: true, max: 200, label: 'Password' } }, req.body);
  await usersService.deleteAccount(req.user, data);
  sessionService.clearCookies(res);
  res.json(200, { ok: true });
}

function stats(req, res) {
  res.json(200, usersService.statsFor(req.user.id));
}

/* saved routes */
function listSavedRoutes(req, res) {
  res.json(200, { items: usersService.listSavedRoutes(req.user.id) });
}

function addSavedRoute(req, res) {
  const data = validate(savedRouteSchema, req.body);
  res.json(201, { savedRoute: usersService.addSavedRoute(req.user, data) });
}

function deleteSavedRoute(req, res) {
  res.json(200, usersService.deleteSavedRoute(req.user, Number(req.params.id)));
}

/* contacts */
function listContacts(req, res) {
  res.json(200, { items: usersService.listContacts(req.user.id) });
}

function addContact(req, res) {
  const data = validate(contactSchema, req.body);
  res.json(201, { contact: usersService.addContact(req.user, data) });
}

function deleteContact(req, res) {
  res.json(200, usersService.deleteContact(req.user, Number(req.params.id)));
}

module.exports = {
  me,
  updateMe,
  changePassword,
  deleteMe,
  stats,
  listSavedRoutes,
  addSavedRoute,
  deleteSavedRoute,
  listContacts,
  addContact,
  deleteContact,
};
