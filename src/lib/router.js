'use strict';

/**
 * Minimal Express-style router (zero dependencies).
 *
 * - Path params: '/api/rides/:id'
 * - Per-route middleware chains
 * - Global middleware via router.use()
 * - Async-aware: thrown/rejected errors bubble to the server's error handler
 */

function compilePath(path) {
  const keys = [];
  const pattern = path
    .replace(/\/:([A-Za-z0-9_]+)/g, (_, key) => {
      keys.push(key);
      return '/([^/]+)';
    })
    .replace(/\//g, '\\/');
  return { regex: new RegExp(`^${pattern}\\/?$`), keys };
}

async function runChain(chain, req, res) {
  let index = 0;
  // eslint-disable-next-line no-inner-declarations
  async function next(err) {
    if (err) throw err;
    const fn = chain[index++];
    if (!fn) return;
    await fn(req, res, next);
  }
  await next();
}

class Router {
  constructor() {
    this.routes = [];
    this.globals = [];
  }

  use(fn) {
    this.globals.push(fn);
    return this;
  }

  add(method, path, ...handlers) {
    const flat = handlers.flat().filter(Boolean);
    if (!flat.length) throw new Error(`Route ${method} ${path} has no handler`);
    this.routes.push({ method, path, ...compilePath(path), handlers: flat });
    return this;
  }

  get(path, ...h) { return this.add('GET', path, ...h); }
  post(path, ...h) { return this.add('POST', path, ...h); }
  put(path, ...h) { return this.add('PUT', path, ...h); }
  patch(path, ...h) { return this.add('PATCH', path, ...h); }
  delete(path, ...h) { return this.add('DELETE', path, ...h); }

  match(method, path) {
    const wanted = method === 'HEAD' ? 'GET' : method;
    for (const route of this.routes) {
      if (route.method !== wanted) continue;
      const m = route.regex.exec(path);
      if (!m) continue;
      const params = {};
      route.keys.forEach((key, i) => {
        params[key] = decodeURIComponent(m[i + 1]);
      });
      return { route, params };
    }
    return null;
  }

  async handle(req, res) {
    if (this.globals.length) await runChain(this.globals, req, res);
    const found = this.match(req.method, req.path);
    if (!found) {
      const { errors } = require('./errors');
      throw errors.notFound('Endpoint');
    }
    req.params = found.params;
    await runChain(found.route.handlers, req, res);
  }
}

module.exports = { Router, runChain };
