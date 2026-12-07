'use strict';

/**
 * Environment loader.
 * Reads .env from the project root (if present) without any external dependency.
 * Values already present in process.env always win.
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');

function parseEnvFile(contents) {
  const out = {};
  for (const rawLine of contents.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const withoutExport = line.startsWith('export ') ? line.slice(7).trim() : line;
    const eq = withoutExport.indexOf('=');
    if (eq === -1) continue;
    const key = withoutExport.slice(0, eq).trim();
    let value = withoutExport.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    } else {
      const hash = value.indexOf(' #');
      if (hash !== -1) value = value.slice(0, hash).trim();
    }
    out[key] = value;
  }
  return out;
}

function loadEnv() {
  const file = path.join(ROOT, '.env');
  if (!fs.existsSync(file)) return;
  const parsed = parseEnvFile(fs.readFileSync(file, 'utf8'));
  for (const [key, value] of Object.entries(parsed)) {
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

loadEnv();

function str(name, fallback) {
  const v = process.env[name];
  return v === undefined || v === '' ? fallback : v;
}

function int(name, fallback) {
  const v = process.env[name];
  if (v === undefined || v === '') return fallback;
  const n = Number.parseInt(v, 10);
  if (!Number.isFinite(n)) throw new Error(`Environment variable ${name} must be an integer`);
  return n;
}

function bool(name, fallback) {
  const v = process.env[name];
  if (v === undefined || v === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());
}

function list(name, fallback) {
  const v = process.env[name];
  if (!v) return fallback;
  return v.split(',').map((s) => s.trim()).filter(Boolean);
}

const NODE_ENV = str('NODE_ENV', 'development');
const isProd = NODE_ENV === 'production';
const isTest = NODE_ENV === 'test';

const config = {
  env: NODE_ENV,
  isProd,
  isTest,
  isDev: !isProd && !isTest,
  root: ROOT,
  appName: 'UniDrive API',
  version: '1.0.0',
  host: str('HOST', '0.0.0.0'),
  port: int('PORT', 4000),
  appUrl: str('APP_URL', 'http://localhost:4000'),
  trustProxy: bool('TRUST_PROXY', false),

  db: {
    // Relative paths resolve against the project root.
    file: path.resolve(ROOT, str('DATABASE_PATH', './data/unidrive.db')),
  },

  log: {
    level: str('LOG_LEVEL', isTest ? 'error' : 'info'),
  },

  session: {
    cookieName: str('SESSION_COOKIE_NAME', 'unidrive_sid'),
    csrfCookieName: str('CSRF_COOKIE_NAME', 'unidrive_csrf'),
    ttlHours: int('SESSION_TTL_HOURS', 24 * 7),
    // Default: secure cookies only in production (local http dev needs it off).
    cookieSecure: bool('COOKIE_SECURE', isProd),
    cookieSameSite: str('COOKIE_SAME_SITE', 'Lax'),
  },

  security: {
    corsOrigins: list('CORS_ORIGINS', []),
    maxBodyBytes: int('MAX_BODY_BYTES', 64 * 1024),
    allowedEmailDomains: list('ALLOWED_EMAIL_DOMAINS', ['edu.pk']),
    // Any address ending with one of these suffixes is accepted.
    requireEmailVerification: bool('REQUIRE_EMAIL_VERIFICATION', true),
    // Return the verification code in the API response. On by default outside
    // production so the app is demoable without SMTP. A hosted demo without
    // mail can opt in explicitly — never enable this on a real deployment.
    exposeVerificationCode: bool('EXPOSE_VERIFICATION_CODE', !isProd),
    verificationCodeTtlMinutes: int('VERIFICATION_CODE_TTL_MINUTES', 15),
    verificationMaxAttempts: int('VERIFICATION_MAX_ATTEMPTS', 5),
    loginMaxAttempts: int('LOGIN_MAX_ATTEMPTS', 8),
    loginLockMinutes: int('LOGIN_LOCK_MINUTES', 15),
    passwordMinLength: int('PASSWORD_MIN_LENGTH', 8),
  },

  rateLimit: {
    windowMs: int('RATE_LIMIT_WINDOW_MS', 60_000),
    max: int('RATE_LIMIT_MAX', 240),
    authMax: int('RATE_LIMIT_AUTH_MAX', 20),
  },

  mail: {
    transport: str('MAIL_TRANSPORT', 'console'), // console | file | smtp
    from: str('MAIL_FROM', 'UniDrive <no-reply@unidrive.local>'),
    outboxDir: path.resolve(ROOT, str('MAIL_OUTBOX_DIR', './data/outbox')),
    smtp: {
      host: str('SMTP_HOST', ''),
      port: int('SMTP_PORT', 587),
      secure: bool('SMTP_SECURE', false),
      user: str('SMTP_USER', ''),
      pass: str('SMTP_PASS', ''),
      rejectUnauthorized: bool('SMTP_REJECT_UNAUTHORIZED', true),
    },
  },

  seed: {
    adminEmail: str('ADMIN_EMAIL', 'admin@nu.edu.pk'),
    adminPassword: str('ADMIN_PASSWORD', 'Admin123!'),
    demoPassword: str('DEMO_PASSWORD', 'Password123!'),
    // Load demo data automatically at boot. Useful on hosts with an ephemeral
    // filesystem (free tiers), where the database is recreated on each deploy.
    onStart: bool('SEED_ON_START', false),
  },
};

if (config.isProd && !config.session.cookieSecure) {
  // Not fatal, but worth shouting about: session cookies would travel over plain HTTP.
  // eslint-disable-next-line no-console
  console.warn('[config] COOKIE_SECURE is false in production. Set COOKIE_SECURE=true behind HTTPS.');
}

module.exports = config;
