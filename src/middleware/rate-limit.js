'use strict';

/**
 * Rate limiting middleware factories.
 * Two buckets: a generous global limit and a tighter limit for auth endpoints
 * (registration, login, code resend) where brute force is the concern.
 */
const config = require('../config');
const { RateLimiter } = require('../lib/rate-limit');
const { errors } = require('../lib/errors');

const globalLimiter = new RateLimiter({
  windowMs: config.rateLimit.windowMs,
  max: config.rateLimit.max,
  name: 'global',
});

const authLimiter = new RateLimiter({
  windowMs: config.rateLimit.windowMs,
  max: config.rateLimit.authMax,
  name: 'auth',
});

function applyHeaders(res, info) {
  res.setHeader('RateLimit-Limit', String(info.limit));
  res.setHeader('RateLimit-Remaining', String(info.remaining));
  res.setHeader('RateLimit-Reset', String(Math.ceil((info.resetAt - Date.now()) / 1000)));
}

function globalRateLimit(req, res, next) {
  if (config.isTest) return next();
  const key = req.ip || 'unknown';
  const info = globalLimiter.hit(key);
  applyHeaders(res, { ...info, limit: globalLimiter.max });
  if (!info.allowed) {
    res.setHeader('Retry-After', String(info.retryAfter));
    throw errors.tooMany('Too many requests. Please slow down.', info.retryAfter);
  }
  return next();
}

function authRateLimit(req, res, next) {
  if (config.isTest) return next();
  // Key on IP + email when available so one shared campus NAT doesn't lock
  // everyone out, while still blocking targeted guessing.
  const email = (req.body && typeof req.body.email === 'string') ? req.body.email.toLowerCase() : '';
  const key = `${req.ip}|${email}`;
  const info = authLimiter.hit(key);
  applyHeaders(res, { ...info, limit: authLimiter.max });
  if (!info.allowed) {
    res.setHeader('Retry-After', String(info.retryAfter));
    throw errors.tooMany('Too many attempts. Please wait a moment and try again.', info.retryAfter);
  }
  return next();
}

module.exports = { globalRateLimit, authRateLimit, globalLimiter, authLimiter };
