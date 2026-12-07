'use strict';

/**
 * Security middleware: hardened response headers, CORS, and CSRF protection.
 */
const config = require('../config');
const { errors } = require('../lib/errors');
const { safeEqual } = require('../lib/crypto');

const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "object-src 'none'",
].join('; ');

/** Applies baseline hardening headers to every response. */
function securityHeaders(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', CSP);
  if (config.isProd) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
}

/**
 * CORS. Same-origin requests need nothing (the frontend is served by this
 * server). Set CORS_ORIGINS to allow an external dev origin; credentials are
 * only echoed for explicitly allow-listed origins.
 */
function cors(req, res) {
  const origin = req.headers.origin;
  if (!origin) return;
  const allowed = config.security.corsOrigins;
  if (!allowed.includes(origin)) return;

  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-CSRF-Token, Authorization');
  res.setHeader('Access-Control-Max-Age', '600');
  res.setHeader('Vary', 'Origin');
}

/** Answer preflight requests early. */
function handlePreflight(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return true;
  }
  return false;
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Double-submit CSRF check for cookie-authenticated, state-changing requests.
 * Skipped for Bearer-token requests (they are not cookie-driven) and for the
 * public auth endpoints that establish a session in the first place.
 */
function csrfProtection(req, res, next) {
  if (SAFE_METHODS.has(req.method)) return next();
  if (req.path.startsWith('/api/auth/')) return next();

  // Bearer auth is not susceptible to CSRF.
  if (req.headers.authorization && req.headers.authorization.startsWith('Bearer ')) {
    return next();
  }

  const sessionCsrf = req.session?.csrf_token;
  if (!sessionCsrf) return next(); // unauthenticated request; auth guard will handle it

  const headerToken = req.headers['x-csrf-token'];
  if (typeof headerToken !== 'string' || !safeEqual(headerToken, sessionCsrf)) {
    throw errors.forbidden('Invalid or missing CSRF token. Refresh the page and try again.');
  }
  return next();
}

module.exports = { securityHeaders, cors, handlePreflight, csrfProtection };
