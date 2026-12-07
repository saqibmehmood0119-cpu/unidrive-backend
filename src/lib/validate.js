'use strict';

/**
 * Declarative input validation + sanitisation.
 *
 * Usage:
 *   const data = validate({
 *     name:  { type: 'string', required: true, min: 2, max: 80, label: 'Name' },
 *     email: { type: 'email', required: true, label: 'University email' },
 *   }, req.body);
 *
 * Throws ValidationError with a per-field message map, so the client can
 * highlight exactly which input is wrong.
 */
const config = require('../config');
const { ValidationError } = require('./errors');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[a-zA-Z]{2,}$/;
const PHONE_RE = /^[+]?[0-9][0-9\s\-()]{6,19}$/;
// Strips C0/C1 control characters except newline and tab.
const CONTROL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;

function cleanString(value) {
  return String(value)
    .replace(CONTROL_CHARS_RE, '')
    .replace(/\r\n?/g, '\n');
}

function isBlank(v) {
  return v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
}

function checkEmail(value) {
  const email = value.toLowerCase();
  if (!EMAIL_RE.test(email)) return 'Enter a valid email address.';
  const domain = email.split('@')[1];
  const allowed = config.security.allowedEmailDomains;
  const ok = allowed.some((d) => domain === d || domain.endsWith('.' + d));
  if (!ok) {
    return `Only university addresses ending in ${allowed.map((d) => '.' + d).join(' or ')} are accepted.`;
  }
  return null;
}

function validate(schema, input = {}) {
  const errors = {};
  const out = {};
  const source = input && typeof input === 'object' ? input : {};

  for (const [field, rule] of Object.entries(schema)) {
    const raw = source[field];
    const label = rule.label || field;

    if (isBlank(raw)) {
      if (rule.required) errors[field] = `${label} is required.`;
      else if (rule.default !== undefined) out[field] = rule.default;
      continue;
    }

    switch (rule.type) {
      case 'string': {
        let value = cleanString(raw).trim();
        if (rule.lower) value = value.toLowerCase();
        if (rule.min && value.length < rule.min) {
          errors[field] = `${label} must be at least ${rule.min} characters.`;
          break;
        }
        if (rule.max && value.length > rule.max) {
          errors[field] = `${label} must be at most ${rule.max} characters.`;
          break;
        }
        if (rule.pattern && !rule.pattern.test(value)) {
          errors[field] = rule.patternMessage || `${label} is invalid.`;
          break;
        }
        out[field] = value;
        break;
      }

      case 'email': {
        const value = cleanString(raw).trim().toLowerCase();
        const problem = checkEmail(value);
        if (problem) {
          errors[field] = problem;
          break;
        }
        if (value.length > 254) {
          errors[field] = `${label} is too long.`;
          break;
        }
        out[field] = value;
        break;
      }

      case 'password': {
        const value = String(raw);
        const min = rule.min || config.security.passwordMinLength;
        if (value.length < min) {
          errors[field] = `${label} must be at least ${min} characters.`;
          break;
        }
        if (value.length > 200) {
          errors[field] = `${label} is too long.`;
          break;
        }
        if (rule.requireComplexity !== false) {
          if (!/[a-zA-Z]/.test(value) || !/[0-9]/.test(value)) {
            errors[field] = `${label} must contain at least one letter and one number.`;
            break;
          }
        }
        out[field] = value;
        break;
      }

      case 'int': {
        const n = typeof raw === 'number' ? raw : Number(String(raw).trim());
        if (!Number.isFinite(n) || !Number.isInteger(n)) {
          errors[field] = `${label} must be a whole number.`;
          break;
        }
        if (rule.min !== undefined && n < rule.min) {
          errors[field] = `${label} must be at least ${rule.min}.`;
          break;
        }
        if (rule.max !== undefined && n > rule.max) {
          errors[field] = `${label} must be at most ${rule.max}.`;
          break;
        }
        out[field] = n;
        break;
      }

      case 'number': {
        const n = typeof raw === 'number' ? raw : Number(String(raw).trim());
        if (!Number.isFinite(n)) {
          errors[field] = `${label} must be a number.`;
          break;
        }
        if (rule.min !== undefined && n < rule.min) {
          errors[field] = `${label} must be at least ${rule.min}.`;
          break;
        }
        if (rule.max !== undefined && n > rule.max) {
          errors[field] = `${label} must be at most ${rule.max}.`;
          break;
        }
        out[field] = Math.round(n * 100) / 100;
        break;
      }

      case 'boolean': {
        if (typeof raw === 'boolean') out[field] = raw;
        else if (['true', '1', 'yes', 'on'].includes(String(raw).toLowerCase())) out[field] = true;
        else if (['false', '0', 'no', 'off'].includes(String(raw).toLowerCase())) out[field] = false;
        else errors[field] = `${label} must be true or false.`;
        break;
      }

      case 'enum': {
        const value = String(raw).trim();
        if (!rule.values.includes(value)) {
          errors[field] = `${label} must be one of: ${rule.values.join(', ')}.`;
          break;
        }
        out[field] = value;
        break;
      }

      case 'phone': {
        const value = cleanString(raw).trim();
        if (!PHONE_RE.test(value)) {
          errors[field] = `${label} must be a valid phone number.`;
          break;
        }
        out[field] = value;
        break;
      }

      case 'datetime': {
        const value = new Date(raw);
        if (Number.isNaN(value.getTime())) {
          errors[field] = `${label} must be a valid date/time.`;
          break;
        }
        out[field] = value.toISOString();
        break;
      }

      case 'array': {
        if (!Array.isArray(raw)) {
          errors[field] = `${label} must be a list.`;
          break;
        }
        if (rule.max && raw.length > rule.max) {
          errors[field] = `${label} may contain at most ${rule.max} items.`;
          break;
        }
        out[field] = raw.map((item) => cleanString(item).trim()).filter(Boolean).slice(0, rule.max || 50);
        break;
      }

      default:
        throw new Error(`Unknown validation type: ${rule.type}`);
    }
  }

  if (Object.keys(errors).length) throw new ValidationError(errors);
  return out;
}

module.exports = { validate, checkEmail, cleanString };
