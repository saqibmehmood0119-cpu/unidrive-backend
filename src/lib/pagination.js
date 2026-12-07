'use strict';

/**
 * Query-string helpers for pagination, sorting and filtering.
 * All inputs are validated and clamped so a hostile query cannot
 * cause unbounded scans or invalid SQL.
 */
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

function parsePagination(query = {}) {
  let page = Number.parseInt(query.page, 10);
  let limit = Number.parseInt(query.limit, 10);
  if (!Number.isFinite(page) || page < 1) page = 1;
  if (!Number.isFinite(limit) || limit < 1) limit = DEFAULT_LIMIT;
  limit = Math.min(limit, MAX_LIMIT);
  const offset = (page - 1) * limit;
  return { page, limit, offset };
}

/**
 * Build a meta object for list responses.
 */
function paginationMeta({ page, limit, offset }, total) {
  const totalPages = Math.max(1, Math.ceil(total / limit));
  return {
    page,
    limit,
    total,
    totalPages,
    hasNext: offset + limit < total,
    hasPrev: page > 1,
  };
}

/**
 * Whitelist-based ORDER BY builder — prevents SQL injection through sort params.
 * `columns` maps public sort keys to real column expressions.
 */
function parseSort(query = {}, columns, fallback) {
  const requested = String(query.sort || '').trim();
  const dir = String(query.order || 'asc').toLowerCase() === 'desc' ? 'DESC' : 'ASC';
  const expr = columns[requested];
  if (expr) return `${expr} ${dir}`;
  return fallback;
}

module.exports = { parsePagination, paginationMeta, parseSort, DEFAULT_LIMIT, MAX_LIMIT };
