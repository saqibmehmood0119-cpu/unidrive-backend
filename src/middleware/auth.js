'use strict';

/**
 * Authentication & authorization middleware.
 *
 * attachUser() runs on every request: it resolves the session from either
 *   - the HttpOnly session cookie (browser), or
 *   - an Authorization: Bearer <token> header (API clients),
 * and loads the current user onto req.user.
 *
 * requireAuth / requireAdmin then gate individual routes.
 */
const sessions = require('../services/sessions');
const { errors } = require('../lib/errors');
const { getBearerToken } = require('../lib/http');

function attachUser(req, res, next) {
  const token = getBearerToken(req) || req.cookies[sessions.SESSION_COOKIE];
  req.session = null;
  req.user = null;

  if (token) {
    const session = sessions.findValid(token);
    if (session) {
      const db = require('../db');
      const user = db.get('SELECT * FROM users WHERE id = ?', [session.user_id]);
      if (user && user.status === 'active') {
        req.session = session;
        req.user = user;
        req.sessionToken = token;
        // Refresh last_seen at most once a minute to limit write amplification.
        const lastSeen = new Date(session.last_seen_at).getTime();
        if (Date.now() - lastSeen > 60_000) sessions.touch(session.id);
      } else {
        sessions.destroy(token);
      }
    }
  }
  return next();
}

function requireAuth(req, res, next) {
  if (!req.user) throw errors.unauthorized();
  return next();
}

function requireVerified(req, res, next) {
  if (!req.user) throw errors.unauthorized();
  if (!req.user.email_verified) {
    throw errors.forbidden('Verify your university email to continue.');
  }
  return next();
}

function requireAdmin(req, res, next) {
  if (!req.user) throw errors.unauthorized();
  if (req.user.role !== 'admin') throw errors.forbidden('Administrator access required.');
  return next();
}

module.exports = { attachUser, requireAuth, requireVerified, requireAdmin };
