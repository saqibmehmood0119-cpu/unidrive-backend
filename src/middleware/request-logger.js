'use strict';

/**
 * Access logging. Emits one structured line per request with method, path,
 * status, duration and request id. Sensitive paths have query strings dropped.
 */
const logger = require('../lib/logger');

const SENSITIVE = /password|token|code/i;

function requestLogger(req, res, next) {
  const start = process.hrtime.bigint();

  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - start) / 1e6;
    const meta = {
      requestId: req.id,
      method: req.method,
      path: req.path,
      status: res.statusCode,
      ms: Math.round(durationMs * 10) / 10,
      ip: req.ip,
    };
    if (req.user) meta.userId = req.user.id;
    if (SENSITIVE.test(req.path)) meta.query = '[redacted]';

    if (res.statusCode >= 500) logger.error('request', meta);
    else if (res.statusCode >= 400) logger.warn('request', meta);
    else logger.info('request', meta);
  });

  return next();
}

module.exports = { requestLogger };
