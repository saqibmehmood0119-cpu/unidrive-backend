'use strict';

/**
 * Tiny structured logger with levels and request ids.
 * No external dependencies; writes JSON lines in production and
 * human-friendly lines in development.
 */
const config = require('../config');

const LEVELS = { error: 0, warn: 1, info: 2, debug: 3 };
const threshold = LEVELS[config.log.level] ?? LEVELS.info;

function ts() {
  return new Date().toISOString();
}

function fmt(level, msg, meta) {
  if (config.isProd) {
    return JSON.stringify({ ts: ts(), level, msg, ...meta });
  }
  const extra = meta && Object.keys(meta).length ? ' ' + JSON.stringify(meta) : '';
  return `${ts()} ${level.toUpperCase().padEnd(5)} ${msg}${extra}`;
}

function emit(level, msg, meta) {
  if (LEVELS[level] > threshold) return;
  const line = fmt(level, msg, meta);
  if (level === 'error') process.stderr.write(line + '\n');
  else process.stdout.write(line + '\n');
}

const logger = {
  error: (msg, meta) => emit('error', msg, meta),
  warn: (msg, meta) => emit('warn', msg, meta),
  info: (msg, meta) => emit('info', msg, meta),
  debug: (msg, meta) => emit('debug', msg, meta),
  child(bindings) {
    const withCtx = (level) => (msg, meta) => emit(level, msg, { ...bindings, ...meta });
    return {
      error: withCtx('error'),
      warn: withCtx('warn'),
      info: withCtx('info'),
      debug: withCtx('debug'),
    };
  },
};

module.exports = logger;
