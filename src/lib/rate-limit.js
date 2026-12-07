'use strict';

/**
 * In-memory fixed-window rate limiter.
 * Keyed by client IP (or IP + identity for auth endpoints).
 *
 * For a single-process deployment this is sufficient and dependency-free.
 * If you scale horizontally, swap the Map for Redis (same interface).
 */
class RateLimiter {
  constructor({ windowMs, max, name = 'default' }) {
    this.windowMs = windowMs;
    this.max = max;
    this.name = name;
    this.hits = new Map();
    this.cleanup = setInterval(() => this.sweep(), Math.max(windowMs, 30_000));
    if (typeof this.cleanup.unref === 'function') this.cleanup.unref();
  }

  sweep() {
    const now = Date.now();
    for (const [key, entry] of this.hits) {
      if (entry.resetAt <= now) this.hits.delete(key);
    }
  }

  /**
   * Register a hit. Returns { allowed, remaining, resetAt, retryAfter }.
   */
  hit(key) {
    const now = Date.now();
    let entry = this.hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + this.windowMs };
      this.hits.set(key, entry);
    }
    entry.count += 1;
    const allowed = entry.count <= this.max;
    return {
      allowed,
      remaining: Math.max(0, this.max - entry.count),
      resetAt: entry.resetAt,
      retryAfter: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
    };
  }

  reset(key) {
    this.hits.delete(key);
  }
}

module.exports = { RateLimiter };
