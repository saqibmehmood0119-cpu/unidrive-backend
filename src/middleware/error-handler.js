'use strict';

/**
 * Central error handler.
 * Renders every failure as a consistent JSON envelope:
 *   { error: { code, message, details?, requestId } }
 * Unexpected errors are logged in full but never leak internals to the client.
 */
const config = require('../config');
const logger = require('../lib/logger');
const { AppError } = require('../lib/errors');

function notFoundHandler(req, res) {
  res.json(404, {
    error: {
      code: 'NOT_FOUND',
      message: `No route for ${req.method} ${req.path}`,
      requestId: req.id,
    },
  });
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  const requestId = req.id;

  if (err instanceof AppError) {
    const body = {
      error: {
        code: err.code,
        message: err.message,
        requestId,
      },
    };
    if (err.details) body.error.details = err.details;
    if (err.status >= 500) {
      logger.error('request failed', { requestId, code: err.code, message: err.message });
    } else if (err.status >= 400) {
      logger.debug('client error', { requestId, code: err.code, message: err.message });
    }
    return res.json(err.status, body);
  }

  // JSON parse errors that slipped through
  if (err && err.type === 'entity.parse.failed') {
    return res.json(400, {
      error: { code: 'BAD_REQUEST', message: 'Request body is not valid JSON.', requestId },
    });
  }

  // SQLite constraint errors → translate common ones to friendly 4xx.
  if (err && typeof err.code === 'string' && err.code.startsWith('ERR_SQLITE')) {
    const msg = String(err.message || '');
    if (msg.includes('UNIQUE constraint failed')) {
      return res.json(409, {
        error: { code: 'CONFLICT', message: 'That record already exists.', requestId },
      });
    }
    if (msg.includes('FOREIGN KEY constraint failed')) {
      return res.json(409, {
        error: { code: 'CONFLICT', message: 'Related record is missing or in use.', requestId },
      });
    }
    if (msg.includes('CHECK constraint failed')) {
      return res.json(422, {
        error: { code: 'VALIDATION_ERROR', message: 'A value is outside the allowed range.', requestId },
      });
    }
    logger.error('database error', { requestId, message: msg });
    return res.json(500, {
      error: { code: 'INTERNAL_ERROR', message: 'A database error occurred.', requestId },
    });
  }

  logger.error('unhandled error', {
    requestId,
    message: err && err.message,
    stack: config.isProd ? undefined : err && err.stack,
  });

  return res.json(500, {
    error: {
      code: 'INTERNAL_ERROR',
      message: 'Something went wrong. Please try again.',
      requestId,
    },
  });
}

module.exports = { errorHandler, notFoundHandler };
