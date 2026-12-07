'use strict';

/**
 * Auth controller — HTTP layer for registration, verification, login/logout,
 * session introspection and password reset. Controllers translate HTTP into
 * service calls and shape responses; all business rules live in services.
 */
const authService = require('../services/auth');
const sessionService = require('../services/sessions');
const usersService = require('../services/users');
const audit = require('../services/audit');
const { validate } = require('../lib/validate');
const { errors } = require('../lib/errors');

const registerSchema = {
  name: { type: 'string', required: true, min: 2, max: 80, label: 'Full name' },
  email: { type: 'email', required: true, label: 'University email' },
  password: { type: 'password', required: true, label: 'Password' },
  department: { type: 'string', max: 80, label: 'Department' },
};

async function register(req, res) {
  const data = validate(registerSchema, req.body);
  const result = await authService.register(data);
  res.json(201, result);
}

async function resend(req, res) {
  const data = validate({ email: { type: 'email', required: true, label: 'University email' } }, req.body);
  const result = await authService.resendCode(data.email);
  res.json(200, result);
}

async function verify(req, res) {
  const data = validate(
    {
      email: { type: 'email', required: true, label: 'University email' },
      code: { type: 'string', required: true, min: 4, max: 10, label: 'Verification code' },
    },
    req.body
  );
  const result = authService.verifyEmail(data);
  // Verification marks the account usable; open a session right away.
  const session = sessionService.create(result.user.id, {
    ip: req.ip,
    userAgent: req.headers['user-agent'],
  });
  sessionService.setCookies(res, session);
  res.json(200, {
    user: result.user,
    alreadyVerified: !!result.alreadyVerified,
    csrfToken: session.csrfToken,
  });
}

async function login(req, res) {
  const data = validate(
    {
      email: { type: 'email', required: true, label: 'University email' },
      password: { type: 'string', required: true, max: 200, label: 'Password' },
    },
    req.body
  );
  const { user, session } = await authService.login({
    ...data,
    ip: req.ip,
    userAgent: req.headers['user-agent'],
  });
  sessionService.setCookies(res, session);
  res.json(200, { user, csrfToken: session.csrfToken });
}

async function logout(req, res) {
  if (req.sessionToken) {
    sessionService.destroy(req.sessionToken);
    if (req.user) {
      audit.record({ actorId: req.user.id, action: 'auth.logout', entityType: 'user', entityId: req.user.id, ip: req.ip });
    }
  }
  sessionService.clearCookies(res);
  res.json(200, { ok: true });
}

function me(req, res) {
  if (!req.user) return res.json(200, { user: null });
  return res.json(200, {
    user: {
      ...authService.publicUser(req.user),
      savedRoutes: usersService.listSavedRoutes(req.user.id),
      trustedContacts: usersService.listContacts(req.user.id),
      stats: usersService.statsFor(req.user.id),
    },
    csrfToken: req.session ? req.session.csrf_token : null,
  });
}

async function forgotPassword(req, res) {
  const data = validate({ email: { type: 'email', required: true, label: 'University email' } }, req.body);
  const result = await authService.requestPasswordReset(data.email);
  res.json(200, result);
}

async function resetPassword(req, res) {
  const data = validate(
    {
      email: { type: 'email', required: true, label: 'University email' },
      code: { type: 'string', required: true, min: 4, max: 10, label: 'Reset code' },
      password: { type: 'password', required: true, label: 'New password' },
    },
    req.body
  );
  const result = await authService.resetPassword(data);
  sessionService.clearCookies(res);
  res.json(200, result);
}

module.exports = { register, resend, verify, login, logout, me, forgotPassword, resetPassword };
