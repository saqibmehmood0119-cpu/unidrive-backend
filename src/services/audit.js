'use strict';

/**
 * Security-relevant audit trail. Writes never throw — a logging failure
 * must not break the user's request.
 */
const db = require('../db');
const logger = require('../lib/logger');

function record({ actorId = null, action, entityType = null, entityId = null, ip = null, metadata = null }) {
  try {
    db.run(
      `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, ip, metadata)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [actorId, action, entityType, entityId, ip, metadata ? JSON.stringify(metadata) : null]
    );
  } catch (err) {
    logger.warn('failed to write audit log', { action, error: err.message });
  }
}

module.exports = { record };
