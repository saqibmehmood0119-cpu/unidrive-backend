'use strict';

/**
 * Request/response plumbing that Express normally provides, implemented on
 * top of Node's built-in http module so the project has zero dependencies.
 *
 * A "request" here is a plain object decorated onto the raw IncomingMessage:
 *   req.method, req.url, req.path, req.query, req.params, req.body,
 *   req.cookies, req.user, req.id, req.ip
 * and a matching "response" helper attached to ServerResponse:
 *   res.json(status, body), res.send(status, buffer, headers), res.cookie(), ...
 */

const crypto = require('node:crypto');
const config = require('../config');
const { errors, AppError } = require('./errors');

const COOKIE_HEADER_SAFE = /^[\x20-\x7E]*$/;

function parseCookies(header) {
  const out = Object.create(null);
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (!key || key in out) continue;
    let val = part.slice(idx + 1).trim();
    if (val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1);
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function parseQuery(rawUrl) {
  const qIndex = rawUrl.indexOf('?');
  if (qIndex === -1) return { pathname: rawUrl, query: Object.create(null) };
  const pathname = rawUrl.slice(0, qIndex);
  const params = new URLSearchParams(rawUrl.slice(qIndex + 1));
  const query = Object.create(null);
  for (const [k, v] of params) {
    // Repeated keys become arrays; keeps ?tag=a&tag=b working.
    if (k in query) {
      query[k] = [].concat(query[k], v);
    } else {
      query[k] = v;
    }
  }
  return { pathname, query };
}

function clientIp(req) {
  if (config.trustProxy) {
    const fwd = req.headers['x-forwarded-for'];
    if (typeof fwd === 'string' && fwd.length) return fwd.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const limit = config.security.maxBodyBytes;
    const declared = Number(req.headers['content-length'] || 0);
    if (declared && declared > limit) {
      req.resume();
      return reject(errors.payloadTooLarge());
    }
    const chunks = [];
    let size = 0;
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      req.removeListener('data', onData);
      req.resume();
      reject(err);
    };
    const onData = (chunk) => {
      size += chunk.length;
      if (size > limit) return fail(errors.payloadTooLarge());
      chunks.push(chunk);
    };
    req.on('data', onData);
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks));
    });
    req.on('error', fail);
    req.on('aborted', () => fail(errors.badRequest('Request aborted.')));
  });
}

async function parseJsonBody(req) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'DELETE') {
    return null;
  }
  const ctype = (req.headers['content-type'] || '').toLowerCase();
  const raw = await readBody(req);
  if (raw.length === 0) return {};
  if (!ctype.includes('application/json')) {
    throw errors.unsupportedMedia();
  }
  let parsed;
  try {
    parsed = JSON.parse(raw.toString('utf8'));
  } catch {
    throw errors.badRequest('Request body is not valid JSON.');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw errors.badRequest('Request body must be a JSON object.');
  }
  return parsed;
}

function decorateRequest(req) {
  const { pathname, query } = parseQuery(req.url || '/');
  req.id = crypto.randomUUID();
  req.path = pathname;
  req.query = query;
  req.params = {};
  req.cookies = parseCookies(req.headers.cookie);
  req.ip = clientIp(req);
  req.user = null;
  req.startedAt = process.hrtime.bigint();
  return req;
}

function serializeCookie(name, value, opts = {}) {
  let cookie = `${name}=${encodeURIComponent(value)}`;
  if (opts.maxAge !== undefined) cookie += `; Max-Age=${Math.floor(opts.maxAge)}`;
  cookie += `; Path=${opts.path || '/'}`;
  if (opts.httpOnly !== false) cookie += '; HttpOnly';
  if (opts.secure) cookie += '; Secure';
  cookie += `; SameSite=${opts.sameSite || config.session.cookieSameSite}`;
  if (!COOKIE_HEADER_SAFE.test(cookie)) {
    throw new Error('Invalid characters in cookie value');
  }
  return cookie;
}

function decorateResponse(res) {
  const pending = [];
  const pendingCookies = [];

  res.setCookie = (name, value, opts) => {
    pendingCookies.push(serializeCookie(name, value, opts));
  };

  res.clearCookie = (name, opts = {}) => {
    pendingCookies.push(serializeCookie(name, '', { ...opts, maxAge: 0 }));
  };

  res.status = (code) => {
    res.statusCode = code;
    return res;
  };

  res.header = (name, value) => {
    pending.push([name, String(value)]);
    return res;
  };

  res.send = (status, payload, extraHeaders = {}) => {
    if (res.writableEnded) return;
    const headers = [...pending, ...Object.entries(extraHeaders)];
    if (pendingCookies.length) headers.push(['Set-Cookie', pendingCookies]);
    for (const [name, value] of headers) {
      if (name === 'Set-Cookie') {
        res.setHeader('Set-Cookie', value);
      } else {
        res.setHeader(name, value);
      }
    }
    res.statusCode = status;
    if (Buffer.isBuffer(payload)) {
      res.end(payload);
    } else if (typeof payload === 'string') {
      if (!res.hasHeader('Content-Type')) res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end(payload);
    } else if (payload === null || payload === undefined) {
      res.end();
    } else {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify(payload));
    }
  };

  res.json = (status, body, extraHeaders) => {
    if (!res.hasHeader('Content-Type')) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
    }
    res.send(status, body === undefined ? null : body, extraHeaders);
    return res;
  };

  res.noContent = () => {
    res.send(204, Buffer.alloc(0));
    return res;
  };
  return res;
}

function getBearerToken(req) {
  const header = req.headers.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    return header.slice(7).trim();
  }
  return null;
}

module.exports = {
  decorateRequest,
  decorateResponse,
  parseJsonBody,
  parseCookies,
  serializeCookie,
  getBearerToken,
  AppError,
};
