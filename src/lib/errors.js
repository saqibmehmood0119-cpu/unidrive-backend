'use strict';

/**
 * Application error types.
 * Every expected failure is an AppError with a stable machine-readable code
 * and an HTTP status. The global error handler renders these consistently and
 * never leaks stack traces to clients.
 */
class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.expose = true;
  }
}

class ValidationError extends AppError {
  constructor(fields) {
    super(422, 'VALIDATION_ERROR', 'Please correct the highlighted fields.', fields);
    this.name = 'ValidationError';
  }
}

const errors = {
  badRequest: (message = 'Bad request.', details) =>
    new AppError(400, 'BAD_REQUEST', message, details),

  unauthorized: (message = 'Authentication required.') =>
    new AppError(401, 'UNAUTHORIZED', message),

  forbidden: (message = 'You do not have permission to do that.') =>
    new AppError(403, 'FORBIDDEN', message),

  notFound: (what = 'Resource') =>
    new AppError(404, 'NOT_FOUND', `${what} not found.`),

  conflict: (message, code = 'CONFLICT') => new AppError(409, code, message),

  unprocessable: (message, code = 'UNPROCESSABLE') =>
    new AppError(422, code, message),

  tooMany: (message = 'Too many requests. Please slow down.', retryAfter) =>
    new AppError(429, 'RATE_LIMITED', message, retryAfter ? { retryAfter } : undefined),

  payloadTooLarge: () =>
    new AppError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large.'),

  unsupportedMedia: () =>
    new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Content-Type must be application/json.'),

  internal: (message = 'Something went wrong. Please try again.') =>
    new AppError(500, 'INTERNAL_ERROR', message),
};

module.exports = { AppError, ValidationError, errors };
