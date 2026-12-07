'use strict';

/**
 * Secure static file server for the single-page frontend.
 * - Blocks path traversal
 * - Sets correct content types
 * - Caches aggressively for hashed assets, revalidates the HTML shell
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

function etagFor(stat) {
  return `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
}

/** Content hash of a file — handy for cache-busting or integrity checks. */
function hashFile(filePath) {
  const data = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(data).digest('hex').slice(0, 16);
}

function createStaticHandler(rootDir, { indexFile = 'index.html' } = {}) {
  const root = path.resolve(rootDir);

  return async function serveStatic(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;

    let rel;
    try {
      rel = decodeURIComponent(req.path);
    } catch {
      return false;
    }
    if (rel === '/' || rel === '') rel = '/' + indexFile;

    const target = path.resolve(root, '.' + rel);
    // Path traversal guard: resolved target must stay within root.
    if (target !== root && !target.startsWith(root + path.sep)) {
      return false;
    }

    let stat;
    try {
      stat = await fs.promises.stat(target);
    } catch {
      return false;
    }
    if (stat.isDirectory()) {
      return serveStatic({ ...req, path: path.posix.join(req.path, indexFile) }, res);
    }
    if (!stat.isFile()) return false;

    const ext = path.extname(target).toLowerCase();
    const type = MIME[ext] || 'application/octet-stream';
    const etag = etagFor(stat);
    const isHtml = ext === '.html';

    res.setHeader('Content-Type', type);
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', isHtml ? 'no-cache' : 'public, max-age=3600');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    if (req.headers['if-none-match'] === etag) {
      res.statusCode = 304;
      res.end();
      return true;
    }

    if (req.method === 'HEAD') {
      res.setHeader('Content-Length', stat.size);
      res.statusCode = 200;
      res.end();
      return true;
    }

    const data = await fs.promises.readFile(target);
    res.setHeader('Content-Length', data.length);
    res.statusCode = 200;
    res.end(data);
    return true;
  };
}

module.exports = { createStaticHandler, MIME, hashFile };
