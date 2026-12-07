'use strict';

/**
 * User service — profile updates, saved routes, trusted contacts,
 * account self-service (password change, delete).
 */
const db = require('../db');
const config = require('../config');
const audit = require('./audit');
const sessions = require('./sessions');
const { errors } = require('../lib/errors');
const { hashPassword, verifyPassword } = require('../lib/crypto');
const { publicUser, findUserById } = require('./auth');

const PROFILE_FIELDS = [
  'name',
  'department',
  'phone',
  'vehicleModel',
  'vehiclePlate',
  'language',
];

const COLUMN = {
  name: 'name',
  department: 'department',
  phone: 'phone',
  vehicleModel: 'vehicle_model',
  vehiclePlate: 'vehicle_plate',
  language: 'language',
};

function getProfile(userId) {
  const user = findUserById(userId);
  if (!user) throw errors.notFound('User');
  return {
    ...publicUser(user),
    savedRoutes: listSavedRoutes(userId),
    trustedContacts: listContacts(userId),
  };
}

function updateProfile(user, input) {
  const sets = [];
  const params = [];
  for (const field of PROFILE_FIELDS) {
    if (input[field] === undefined) continue;
    sets.push(`${COLUMN[field]} = ?`);
    params.push(input[field] === '' ? null : input[field]);
  }
  if (!sets.length) return getProfile(user.id);
  sets.push(`updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`);
  db.run(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`, [...params, user.id]);
  audit.record({ actorId: user.id, action: 'user.update_profile', entityType: 'user', entityId: user.id });
  return getProfile(user.id);
}

async function changePassword(user, { currentPassword, newPassword }) {
  const row = findUserById(user.id);
  const ok = await verifyPassword(currentPassword, row.password_hash);
  if (!ok) throw errors.unprocessable('Your current password is incorrect.', 'WRONG_PASSWORD');

  const hash = await hashPassword(newPassword);
  db.run(
    `UPDATE users SET password_hash = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`,
    [hash, user.id]
  );
  // Revoke every other session; keep the current one alive.
  if (user.sessionId) sessions.destroyAllForUser(user.id, user.sessionId);
  audit.record({ actorId: user.id, action: 'user.change_password', entityType: 'user', entityId: user.id });
  return { ok: true };
}

async function deleteAccount(user, { password }) {
  const row = findUserById(user.id);
  const ok = await verifyPassword(password, row.password_hash);
  if (!ok) throw errors.unprocessable('Password is incorrect.', 'WRONG_PASSWORD');
  if (user.role === 'admin') {
    throw errors.forbidden('Administrator accounts cannot be self-deleted.');
  }
  // Cascade deletes rides, bookings, contacts, notifications, sessions.
  db.run('DELETE FROM users WHERE id = ?', [user.id]);
  audit.record({ actorId: null, action: 'user.delete', entityType: 'user', entityId: user.id });
  return { ok: true };
}

/* ----------------------------- saved routes ---------------------------- */

function listSavedRoutes(userId) {
  return db.all(
    `SELECT id, label, from_location AS "from", to_location AS "to",
            default_time AS defaultTime, default_seats AS defaultSeats,
            default_fare AS defaultFare, created_at AS createdAt
       FROM saved_routes WHERE user_id = ? ORDER BY created_at DESC`,
    [userId]
  );
}

function addSavedRoute(user, input) {
  const existing = db.get(
    `SELECT id FROM saved_routes WHERE user_id = ? AND from_location = ? AND to_location = ?`,
    [user.id, input.from, input.to]
  );
  if (existing) {
    db.run(
      `UPDATE saved_routes SET label = ?, default_time = ?, default_seats = ?, default_fare = ? WHERE id = ?`,
      [input.label, input.defaultTime || null, input.defaultSeats ?? null, input.defaultFare ?? null, existing.id]
    );
    return db.get(
      `SELECT id, label, from_location AS "from", to_location AS "to",
              default_time AS defaultTime, default_seats AS defaultSeats,
              default_fare AS defaultFare, created_at AS createdAt
         FROM saved_routes WHERE id = ?`,
      [existing.id]
    );
  }
  const { lastInsertRowid } = db.run(
    `INSERT INTO saved_routes (user_id, label, from_location, to_location, default_time, default_seats, default_fare)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [user.id, input.label, input.from, input.to, input.defaultTime || null, input.defaultSeats ?? null, input.defaultFare ?? null]
  );
  audit.record({ actorId: user.id, action: 'saved_route.create', entityType: 'saved_route', entityId: lastInsertRowid });
  return db.get(
    `SELECT id, label, from_location AS "from", to_location AS "to",
            default_time AS defaultTime, default_seats AS defaultSeats,
            default_fare AS defaultFare, created_at AS createdAt
       FROM saved_routes WHERE id = ?`,
    [lastInsertRowid]
  );
}

function deleteSavedRoute(user, id) {
  const row = db.get('SELECT id FROM saved_routes WHERE id = ? AND user_id = ?', [id, user.id]);
  if (!row) throw errors.notFound('Saved route');
  db.run('DELETE FROM saved_routes WHERE id = ?', [id]);
  audit.record({ actorId: user.id, action: 'saved_route.delete', entityType: 'saved_route', entityId: id });
  return { id };
}

/* ---------------------------- trusted contacts ------------------------- */

function listContacts(userId) {
  return db.all(
    `SELECT id, name, phone, relation, created_at AS createdAt
       FROM trusted_contacts WHERE user_id = ? ORDER BY created_at ASC`,
    [userId]
  );
}

function addContact(user, input) {
  const count = db.get('SELECT COUNT(*) AS c FROM trusted_contacts WHERE user_id = ?', [user.id]);
  if (count.c >= 10) {
    throw errors.unprocessable('You can save up to 10 trusted contacts.', 'CONTACT_LIMIT');
  }
  const { lastInsertRowid } = db.run(
    `INSERT INTO trusted_contacts (user_id, name, phone, relation) VALUES (?, ?, ?, ?)`,
    [user.id, input.name, input.phone, input.relation || null]
  );
  audit.record({ actorId: user.id, action: 'contact.create', entityType: 'trusted_contact', entityId: lastInsertRowid });
  return db.get(
    `SELECT id, name, phone, relation, created_at AS createdAt FROM trusted_contacts WHERE id = ?`,
    [lastInsertRowid]
  );
}

function deleteContact(user, id) {
  const row = db.get('SELECT id FROM trusted_contacts WHERE id = ? AND user_id = ?', [id, user.id]);
  if (!row) throw errors.notFound('Contact');
  db.run('DELETE FROM trusted_contacts WHERE id = ?', [id]);
  audit.record({ actorId: user.id, action: 'contact.delete', entityType: 'trusted_contact', entityId: id });
  return { id };
}

/* -------------------------------- stats -------------------------------- */

function statsFor(userId) {
  const posted = db.get('SELECT COUNT(*) AS c FROM rides WHERE driver_id = ?', [userId]);
  const confirmed = db.get(
    `SELECT COUNT(*) AS c FROM bookings WHERE passenger_id = ? AND status IN ('confirmed','completed')`,
    [userId]
  );
  const pendingIncoming = db.get(
    `SELECT COUNT(*) AS c FROM bookings b JOIN rides r ON r.id = b.ride_id
      WHERE r.driver_id = ? AND b.status = 'pending'`,
    [userId]
  );
  return {
    ridesPosted: posted ? posted.c : 0,
    ridesBooked: confirmed ? confirmed.c : 0,
    pendingRequests: pendingIncoming ? pendingIncoming.c : 0,
  };
}

module.exports = {
  getProfile,
  updateProfile,
  changePassword,
  deleteAccount,
  listSavedRoutes,
  addSavedRoute,
  deleteSavedRoute,
  listContacts,
  addContact,
  deleteContact,
  statsFor,
};
