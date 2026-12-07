'use strict';

/**
 * UniDrive API server.
 *
 * Request pipeline:
 *   request id + timing
 *     → security headers
 *     → CORS / preflight
 *     → access log
 *     → cookie parse + attach user (session resolution)
 *     → global rate limit
 *     → static frontend (if path not under /api)
 *     → JSON body parse
 *     → CSRF check (state-changing API calls)
 *     → API router
 *     → error handler
 */
const http = require('node:http');
const path = require('node:path');
const config = require('./config');
const logger = require('./lib/logger');
const db = require('./db');
const { decorateRequest, decorateResponse, parseJsonBody } = require('./lib/http');
const { securityHeaders, cors, handlePreflight, csrfProtection } = require('./middleware/security');
const { attachUser } = require('./middleware/auth');
const { globalRateLimit } = require('./middleware/rate-limit');
const { requestLogger } = require('./middleware/request-logger');
const { errorHandler, notFoundHandler } = require('./middleware/error-handler');
const { createStaticHandler } = require('./lib/static');
const sessions = require('./services/sessions');
const router = require('./routes');

const PUBLIC_DIR = path.resolve(config.root, 'public');
const serveStatic = createStaticHandler(PUBLIC_DIR);

async function pipeline(req, res) {
  decorateRequest(req);
  decorateResponse(res);

  securityHeaders(req, res);
  cors(req, res);
  if (handlePreflight(req, res)) return;

  requestLogger(req, res, () => {});

  // Static frontend (anything not under /api).
  if (!req.path.startsWith('/api')) {
    const served = await serveStatic(req, res);
    if (served) return;
    if (req.method === 'GET') {
      // SPA fallback → index.html. Swap the path in place (spreading the
      // IncomingMessage would drop prototype getters like `headers`).
      const originalPath = req.path;
      req.path = '/index.html';
      try {
        const fallback = await serveStatic(req, res);
        if (fallback) return;
      } finally {
        req.path = originalPath;
      }
    }
    return notFoundHandler(req, res);
  }

  await attachUser(req, res, () => {});

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    req.body = await parseJsonBody(req);
  }

  globalRateLimit(req, res, () => {});
  csrfProtection(req, res, () => {});

  await router.handle(req, res);
}

const server = http.createServer((rawReq, rawRes) => {
  pipeline(rawReq, rawRes).catch((err) => {
    // Ensure the response is decorated even if decoration itself failed.
    if (!rawRes.json) decorateResponse(rawRes);
    if (!rawReq.id) rawReq.id = 'unknown';
    errorHandler(err, rawReq, rawRes);
  });
});

server.headersTimeout = 20_000;
server.requestTimeout = 30_000;

/**
 * Create the schema on boot so a fresh deployment (empty filesystem, no shell
 * access) works without running npm scripts. Idempotent: CREATE ... IF NOT
 * EXISTS only.
 */
function ensureSchema() {
  try {
    require('./db/migrations').migrate();
  } catch (err) {
    logger.error('schema setup failed', { error: err.message });
    throw err;
  }
}

function start() {
  db.open();
  ensureSchema();
  const purged = sessions.purgeExpired();
  if (purged) logger.info('purged expired sessions', { count: purged });

  // Periodic maintenance: purge expired sessions every 15 minutes.
  const maintenance = setInterval(() => {
    try {
      sessions.purgeExpired();
    } catch (err) {
      logger.warn('session purge failed', { error: err.message });
    }
  }, 15 * 60 * 1000);
  maintenance.unref();

  server.listen(config.port, config.host, () => {
    logger.info(`UniDrive API listening on ${config.host}:${config.port}`, {
      env: config.env,
      frontend: `${config.appUrl}/`,
      api: `${config.appUrl}/api`,
    });
    if (config.security.exposeVerificationCode) {
      logger.info('verification codes are returned in API responses');
    }
    // Optional: load demo data on boot (hosts with ephemeral storage).
    if (config.seed.onStart) {
      require('./db/seed')
        .seed()
        .then((counts) => logger.info('demo data seeded on start', counts))
        .catch((err) => logger.warn('seed on start failed', { error: err.message }));
    }
  });
}

function shutdown(signal) {
  logger.info(`received ${signal}, shutting down`);
  server.close(() => {
    try {
      db.close();
    } catch {
      /* ignore */
    }
    process.exit(0);
  });
  // Force-exit if connections linger.
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', (reason) => {
  logger.error('unhandled rejection', { reason: reason && reason.message ? reason.message : String(reason) });
});
process.on('uncaughtException', (err) => {
  logger.error('uncaught exception', { error: err.message, stack: err.stack });
});

if (require.main === module) {
  start();
}

module.exports = { server, start, pipeline };
