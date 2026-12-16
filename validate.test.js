'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { validateApplication, ValidationError, isRealDate } = require('../src/validate');

const errorsFor = (input, options) => {
  try {
    validateApplication(input, options);
  } catch (err) {
    assert.ok(err instanceof ValidationError);
    return err.errors;
  }
  assert.fail('expected a ValidationError');
};

test('accepts a minimal valid application and defaults status to wishlist', () => {
  const clean = validateApplication({ company: 'Safaricom', role: 'QA Intern' });
  assert.deepEqual(clean, { company: 'Safaricom', role: 'QA Intern', status: 'wishlist' });
});

test('trims whitespace and converts empty optional fields to null/empty', () => {
  const clean = validateApplication({
    company: '  Andela ',
    role: ' Junior Dev ',
    appliedOn: '',
    url: '',
    notes: '',
  });
  assert.equal(clean.company, 'Andela');
  assert.equal(clean.role, 'Junior Dev');
  assert.equal(clean.appliedOn, null);
  assert.equal(clean.url, null);
  assert.equal(clean.notes, '');
});

test('drops unknown fields so clients cannot set id or createdAt', () => {
  const clean = validateApplication({ company: 'A', role: 'B', id: 'hacked', createdAt: 'x', admin: true });
  assert.deepEqual(Object.keys(clean).sort(), ['company', 'role', 'status']);
});

test('reports every problem at once', () => {
  const errors = errorsFor({ status: 'maybe', appliedOn: 'yesterday', url: 'nope' });
  assert.deepEqual(Object.keys(errors).sort(), ['appliedOn', 'company', 'role', 'status', 'url']);
});

test('rejects impossible calendar dates', () => {
  assert.equal(isRealDate('2026-02-28'), true);
  assert.equal(isRealDate('2026-02-30'), false);
  assert.equal(isRealDate('2026-13-01'), false);
  assert.equal(isRealDate('26-1-1'), false);
  assert.equal(isRealDate(20261217), false);
});

test('only http(s) URLs are allowed', () => {
  assert.equal(validateApplication({ company: 'A', role: 'B', url: 'https://jobs.example.com/1' }).url, 'https://jobs.example.com/1');
  assert.ok(errorsFor({ company: 'A', role: 'B', url: 'javascript:alert(1)' }).url);
  assert.ok(errorsFor({ company: 'A', role: 'B', url: 'ftp://example.com' }).url);
});

test('enforces length limits', () => {
  assert.ok(errorsFor({ company: 'x'.repeat(101), role: 'B' }).company);
  assert.ok(errorsFor({ company: 'A', role: 'B', notes: 'x'.repeat(2001) }).notes);
});

test('follow-up cannot be before the applied date', () => {
  const errors = errorsFor({ company: 'A', role: 'B', appliedOn: '2026-12-10', followUpOn: '2026-12-01' });
  assert.ok(errors.followUpOn);
  const ok = validateApplication({ company: 'A', role: 'B', appliedOn: '2026-12-10', followUpOn: '2026-12-10' });
  assert.equal(ok.followUpOn, '2026-12-10');
});

test('partial mode validates only supplied fields', () => {
  assert.deepEqual(validateApplication({ status: 'offer' }, { partial: true }), { status: 'offer' });
  assert.deepEqual(validateApplication({}, { partial: true }), {});
  assert.ok(errorsFor({ company: '   ' }, { partial: true }).company);
});

test('rejects non-object bodies', () => {
  for (const bad of [null, 'text', 42, [], undefined]) {
    assert.ok(errorsFor(bad).body, `should reject ${JSON.stringify(bad)}`);
  }
});
