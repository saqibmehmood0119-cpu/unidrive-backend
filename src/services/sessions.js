'use strict';

/**
 * Session service.
 *
 * Authentication uses an opaque, high-entropy session token stored in an
 * HttpOnly cookie. Only the SHA-256 hash of the token is persisted, so a
 * database leak cannot be replayed as a live session. Sessions are revocable
 * server-side (logout, password change, admin suspension).
 *
 * CSRF protection is double-submit: a per-session CSRF token is stored in the
 * session row and also delivered to the client in a readable cookie; the client
 * echoes it in the X-CSRF-Token header for state-changing requests.
 */
const db = require('../db');
const config = require('../config');
const { randomToken, sha256 } = require('../lib/crypto');

const SESSION_COOKIE = config.session.cookieName;
const CSRF_COOKIE = config.session.csrfCookieName;

function cookieOptions(maxAgeSeconds) {
  return {
    httpOnly: true,
    secure: config.session.cookieSecure,
    sameSite: config.session.cookieSameSite,
    maxAge: maxAgeSeconds,
    path: '/',
  };
}

function create(userId, { ip, userAgent } = {}) {
  const token = randomToken(32);
  const id = sha256(token);
  const csrfToken = randomToken(24);
  const ttlMs = config.session.ttlHours * 3600 * 1000;
  const expiresAt = new Date(Date.now() + ttlMs).toISOString();

  db.run(
    `INSERT INTO sessions (id, user_id, csrf_token, ip, user_agent, expires_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [id, userId, csrfToken, ip || null, (userAgent || '').slice(0, 400), expiresAt]
  );

  return { token, csrfToken, expiresAt, maxAge: Math.floor(ttlMs / 1000) };
}

function findValid(token) {
  if (!token) return null;
  const id = sha256(token);
  const row = db.get(
    `SELECT s.id, s.user_id, s.csrf_token, s.expires_at, s.last_seen_at
       FROM sessions s
      WHERE s.id = ?`,
    [id]
  );
  if (!row) return null;
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    destroy(token);
    return null;
  }
  return row;
}

function touch(id) {
  db.run(
    `UPDATE sessions SET last_seen_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`,
    [id]
  );
}

function destroy(token) {
  if (!token) return;
  db.run('DELETE FROM sessions WHERE id = ?', [sha256(token)]);
}

function destroyAllForUser(userId, exceptSessionId = null) {
  if (exceptSessionId) {
    return db.run('DELETE FROM sessions WHERE user_id = ? AND id <> ?', [userId, exceptSessionId]).changes;
  }
  return db.run('DELETE FROM sessions WHERE user_id = ?', [userId]).changes;
}

function purgeExpired() {
  return db.run(`DELETE FROM sessions WHERE expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ','now')`).changes;
}

function setCookies(res, { token, csrfToken, maxAge }) {
  res.setCookie(SESSION_COOKIE, token, cookieOptions(maxAge));
  // CSRF cookie is intentionally readable by JS (not HttpOnly).
  res.setCookie(CSRF_COOKIE, csrfToken, { ...cookieOptions(maxAge), httpOnly: false });
}

function clearCookies(res) {
  res.clearCookie(SESSION_COOKIE, cookieOptions(0));
  res.clearCookie(CSRF_COOKIE, { ...cookieOptions(0), httpOnly: false });
}

module.exports = {
  SESSION_COOKIE,
  CSRF_COOKIE,
  create,
  findValid,
  touch,
  destroy,
  destroyAllForUser,
  purgeExpired,
  setCookies,
  clearCookies,
};
