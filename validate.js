'use strict';

const STATUSES = Object.freeze(['wishlist', 'applied', 'interview', 'offer', 'rejected']);

const LIMITS = Object.freeze({ company: 100, role: 100, url: 500, notes: 2000 });

class ValidationError extends Error {
  constructor(errors) {
    super('Validation failed');
    this.name = 'ValidationError';
    this.errors = errors; // { fieldName: 'human readable message' }
  }
}

/** True only for real calendar dates written as YYYY-MM-DD (rejects 2026-02-30). */
function isRealDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** Only http(s) links are allowed, so `javascript:` URLs can never be stored. */
function isHttpUrl(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Validate and normalise an application payload.
 *
 * - Unknown fields are dropped (whitelist), so clients cannot set `id` or `createdAt`.
 * - With `partial: true` (used by PATCH) only the supplied fields are checked.
 * - Throws ValidationError listing *all* problems, not just the first one.
 */
function validateApplication(input, { partial = false } = {}) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new ValidationError({ body: 'Request body must be a JSON object' });
  }

  const errors = {};
  const clean = {};
  const has = (key) => Object.prototype.hasOwnProperty.call(input, key);

  for (const field of ['company', 'role']) {
    if (!has(field)) {
      if (!partial) errors[field] = 'Required';
      continue;
    }
    const value = typeof input[field] === 'string' ? input[field].trim() : '';
    if (!value) errors[field] = 'Must be a non-empty string';
    else if (value.length > LIMITS[field]) errors[field] = `Must be at most ${LIMITS[field]} characters`;
    else clean[field] = value;
  }

  if (has('status')) {
    if (!STATUSES.includes(input.status)) errors.status = `Must be one of: ${STATUSES.join(', ')}`;
    else clean.status = input.status;
  } else if (!partial) {
    clean.status = 'wishlist';
  }

  for (const field of ['appliedOn', 'followUpOn']) {
    if (!has(field)) continue;
    const value = input[field];
    if (value === '' || value === null) clean[field] = null;
    else if (!isRealDate(value)) errors[field] = 'Must be a valid date in YYYY-MM-DD format';
    else clean[field] = value;
  }

  if (has('url')) {
    const value = input.url;
    if (value === '' || value === null) clean.url = null;
    else if (typeof value !== 'string' || value.length > LIMITS.url || !isHttpUrl(value.trim())) {
      errors.url = 'Must be a valid http(s) URL';
    } else clean.url = value.trim();
  }

  if (has('notes')) {
    const value = input.notes;
    if (value === '' || value === null) clean.notes = '';
    else if (typeof value !== 'string' || value.length > LIMITS.notes) {
      errors.notes = `Must be text of at most ${LIMITS.notes} characters`;
    } else clean.notes = value.trim();
  }

  // Cross-field rule: you cannot follow up before you applied.
  if (clean.appliedOn && clean.followUpOn && clean.followUpOn < clean.appliedOn) {
    errors.followUpOn = 'Cannot be before the applied date';
  }

  if (Object.keys(errors).length > 0) throw new ValidationError(errors);
  return clean;
}

module.exports = { STATUSES, LIMITS, ValidationError, validateApplication, isRealDate };
