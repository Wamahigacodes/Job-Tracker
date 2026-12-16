'use strict';

/**
 * Business rules that depend on the *current* record, so they cannot live in
 * the stateless validator.
 *
 * Rule: once an application leaves the wishlist it must have an applied date.
 * If the user did not provide one, we stamp today's date.
 *
 * @param {object} current  existing record ({} when creating)
 * @param {object} changes  validated changes
 * @param {string} today    YYYY-MM-DD (injected so tests are deterministic)
 * @returns {object} changes plus any fields the rules filled in
 */
function applyRules(current, changes, today) {
  const merged = { ...current, ...changes };
  const result = { ...changes };

  if (merged.status && merged.status !== 'wishlist' && !merged.appliedOn) {
    result.appliedOn = today;
  }
  return result;
}

module.exports = { applyRules };
