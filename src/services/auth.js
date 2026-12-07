'use strict';

/**
 * Authentication service.
 *
 * Flow:
 *   1. register()  -> creates an unverified user, issues a 6-digit code
 *   2. verify()    -> consumes the code, marks the email verified
 *   3. login()     -> checks password + verification + lockout, opens a session
 *
 * Codes are stored only as SHA-256 hashes with an expiry and attempt counter.
 */
const db = require('../db');
const config = require('../config');
const mail = require('./mail');
const audit = require('./audit');
const logger = require('../lib/logger');
const { errors } = require('../lib/errors');
const { hashPassword, verifyPassword, numericCode, sha256, safeEqual } = require('../lib/crypto');
const { checkEmail } = require('../lib/validate');

const CODE_TTL_MIN = config.security.verificationCodeTtlMinutes;
const MAX_ATTEMPTS = config.security.verificationMaxAttempts;

function findUserByEmail(email) {
  return db.get('SELECT * FROM users WHERE email = ? COLLATE NOCASE', [email]);
}

function findUserById(id) {
  return db.get('SELECT * FROM users WHERE id = ?', [id]);
}

function assertUniversityEmail(email) {
  const problem = checkEmail(email);
  if (problem) throw errors.unprocessable(problem, 'INVALID_EMAIL');
}

async function issueCode(user, purpose) {
  // Invalidate outstanding codes of the same purpose.
  db.run(
    `UPDATE email_verifications
        SET consumed_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
      WHERE user_id = ? AND purpose = ? AND consumed_at IS NULL`,
    [user.id, purpose]
  );

  const code = numericCode(6);
  const expiresAt = new Date(Date.now() + CODE_TTL_MIN * 60 * 1000).toISOString();
  db.run(
    `INSERT INTO email_verifications (user_id, code_hash, purpose, expires_at)
     VALUES (?, ?, ?, ?)`,
    [user.id, sha256(code), purpose, expiresAt]
  );

  const template =
    purpose === 'password_reset'
      ? mail.passwordResetEmail({ name: user.name, code, ttlMinutes: CODE_TTL_MIN })
      : mail.verificationEmail({ name: user.name, code, ttlMinutes: CODE_TTL_MIN });

  // A mail outage must not lose the account that was just created, so the send
  // is reported rather than thrown. The caller decides what the client sees.
  let delivery;
  try {
    delivery = await mail.send({ ...template, to: user.email });
  } catch (err) {
    logger.error('verification email could not be sent', {
      to: user.email,
      purpose,
      transport: config.mail.transport,
      error: err.message,
    });
    delivery = { transport: config.mail.transport, delivered: false, failed: true };
  }

  return { code, expiresAt, delivery };
}

/**
 * Tells the client what actually happened to the message so the UI never
 * claims an email was sent when it was only printed to the server log.
 */
function describeDelivery(delivery) {
  return {
    emailDelivered: !!(delivery && delivery.delivered),
    mailTransport: (delivery && delivery.transport) || config.mail.transport,
  };
}

/**
 * Surfaces the code in the response so the app is fully usable without SMTP.
 * Only when no real email went out and the deployment opted in (the default
 * outside production). Never on a deployment that is actually sending mail.
 */
function maybeExposeCode(code, delivery) {
  const { emailDelivered } = describeDelivery(delivery);
  if (emailDelivered || !config.security.exposeVerificationCode) return {};
  return { devCode: code };
}

async function register({ name, email, password, department }) {
  assertUniversityEmail(email);
  if (findUserByEmail(email)) {
    throw errors.conflict('An account with this email already exists.', 'EMAIL_TAKEN');
  }

  const passwordHash = await hashPassword(password);
  const verified = config.security.requireEmailVerification ? 0 : 1;

  const { lastInsertRowid } = db.run(
    `INSERT INTO users (name, email, password_hash, department, email_verified)
     VALUES (?, ?, ?, ?, ?)`,
    [name, email, passwordHash, department || null, verified]
  );

  const user = findUserById(lastInsertRowid);
  audit.record({ actorId: user.id, action: 'user.register', entityType: 'user', entityId: user.id });

  if (config.security.requireEmailVerification) {
    const { code, delivery } = await issueCode(user, 'signup');
    return {
      user: publicUser(user),
      verificationRequired: true,
      ...describeDelivery(delivery),
      ...maybeExposeCode(code, delivery),
    };
  }

  return { user: publicUser(user), verificationRequired: false };
}

async function resendCode(email) {
  const user = findUserByEmail(email);
  // Do not reveal whether the account exists.
  if (!user) return { ok: true };
  if (user.email_verified) return { ok: true };
  const { code, delivery } = await issueCode(user, 'signup');
  return { ok: true, ...describeDelivery(delivery), ...maybeExposeCode(code, delivery) };
}

function verifyEmail({ email, code }) {
  const user = findUserByEmail(email);
  if (!user) throw errors.notFound('Account');
  if (user.email_verified) return { user: publicUser(user), alreadyVerified: true };

  const row = db.get(
    `SELECT * FROM email_verifications
      WHERE user_id = ? AND purpose = 'signup' AND consumed_at IS NULL
      ORDER BY id DESC LIMIT 1`,
    [user.id]
  );
  if (!row) throw errors.badRequest('No active verification code. Request a new one.', { code: 'No active code' });
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    throw errors.badRequest('This code has expired. Request a new one.', { code: 'Code expired' });
  }
  if (row.attempts >= MAX_ATTEMPTS) {
    throw errors.badRequest('Too many incorrect attempts. Request a new code.', { code: 'Too many attempts' });
  }
  if (!safeEqual(sha256(code), row.code_hash)) {
    db.run('UPDATE email_verifications SET attempts = attempts + 1 WHERE id = ?', [row.id]);
    const remaining = MAX_ATTEMPTS - (row.attempts + 1);
    throw errors.badRequest(
      remaining > 0 ? `Incorrect code. ${remaining} attempt(s) remaining.` : 'Too many incorrect attempts. Request a new code.',
      { code: 'Incorrect code' }
    );
  }

  db.transaction(() => {
    db.run(`UPDATE email_verifications SET consumed_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`, [row.id]);
    db.run(
      `UPDATE users SET email_verified = 1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`,
      [user.id]
    );
  });
  audit.record({ actorId: user.id, action: 'user.verify_email', entityType: 'user', entityId: user.id });

  return { user: publicUser(findUserById(user.id)) };
}

async function login({ email, password, ip, userAgent }) {
  const user = findUserByEmail(email);

  // Uniform error for unknown email or wrong password (prevents user enumeration).
  const generic = () => errors.unauthorized('Incorrect email or password.');

  if (!user) {
    // Perform a dummy hash to keep timing roughly constant.
    await verifyPassword(password, 'scrypt$32768$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAA');
    throw generic();
  }

  if (user.status === 'suspended') {
    throw errors.forbidden('This account has been suspended. Contact campus administration.');
  }

  if (user.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
    const mins = Math.ceil((new Date(user.locked_until).getTime() - Date.now()) / 60000);
    throw errors.tooMany(`Too many failed attempts. Try again in ${mins} minute(s).`);
  }

  const valid = await verifyPassword(password, user.password_hash);
  if (!valid) {
    const attempts = user.failed_login_attempts + 1;
    if (attempts >= config.security.loginMaxAttempts) {
      const until = new Date(Date.now() + config.security.loginLockMinutes * 60000).toISOString();
      db.run('UPDATE users SET failed_login_attempts = 0, locked_until = ? WHERE id = ?', [until, user.id]);
      audit.record({ actorId: user.id, action: 'auth.lockout', entityType: 'user', entityId: user.id, ip });
      throw errors.tooMany(
        `Too many failed attempts. Account locked for ${config.security.loginLockMinutes} minutes.`
      );
    }
    db.run('UPDATE users SET failed_login_attempts = ? WHERE id = ?', [attempts, user.id]);
    throw generic();
  }

  if (!user.email_verified) {
    throw errors.forbidden('Please verify your university email before logging in.');
  }

  db.run(
    `UPDATE users SET failed_login_attempts = 0, locked_until = NULL,
        last_login_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`,
    [user.id]
  );
  audit.record({ actorId: user.id, action: 'auth.login', entityType: 'user', entityId: user.id, ip });

  const session = require('./sessions').create(user.id, { ip, userAgent });
  return { user: publicUser(user), session };
}

async function requestPasswordReset(email) {
  const user = findUserByEmail(email);
  if (!user) return { ok: true }; // never reveal account existence
  const { code, delivery } = await issueCode(user, 'password_reset');
  return { ok: true, ...describeDelivery(delivery), ...maybeExposeCode(code, delivery) };
}

async function resetPassword({ email, code, password }) {
  const user = findUserByEmail(email);
  if (!user) throw errors.badRequest('Invalid reset request.');

  const row = db.get(
    `SELECT * FROM email_verifications
      WHERE user_id = ? AND purpose = 'password_reset' AND consumed_at IS NULL
      ORDER BY id DESC LIMIT 1`,
    [user.id]
  );
  if (!row) throw errors.badRequest('No active reset code. Request a new one.');
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    throw errors.badRequest('This reset code has expired.');
  }
  if (row.attempts >= MAX_ATTEMPTS) {
    throw errors.badRequest('Too many incorrect attempts. Request a new code.');
  }
  if (!safeEqual(sha256(code), row.code_hash)) {
    db.run('UPDATE email_verifications SET attempts = attempts + 1 WHERE id = ?', [row.id]);
    throw errors.badRequest('Incorrect reset code.');
  }

  const passwordHash = await hashPassword(password);
  db.transaction(() => {
    db.run(`UPDATE email_verifications SET consumed_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`, [row.id]);
    db.run(
      `UPDATE users SET password_hash = ?, failed_login_attempts = 0, locked_until = NULL,
          updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`,
      [passwordHash, user.id]
    );
  });
  require('./sessions').destroyAllForUser(user.id);
  audit.record({ actorId: user.id, action: 'auth.password_reset', entityType: 'user', entityId: user.id });

  return { ok: true };
}

/** Shape a user row for the API (never exposes password_hash). */
function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    status: user.status,
    emailVerified: !!user.email_verified,
    department: user.department,
    phone: user.phone,
    vehicleModel: user.vehicle_model,
    vehiclePlate: user.vehicle_plate,
    language: user.language,
    rating: ratingOf(user),
    tripsCount: user.trips_count,
    createdAt: user.created_at,
  };
}

function ratingOf(user) {
  if (!user.rating_count) return null;
  return Math.round((user.rating_sum / user.rating_count) * 10) / 10;
}

module.exports = {
  register,
  resendCode,
  verifyEmail,
  login,
  requestPasswordReset,
  resetPassword,
  publicUser,
  findUserByEmail,
  findUserById,
  ratingOf,
};
