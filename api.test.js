'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../src/store');
const { createApp } = require('../src/app');

const TODAY = '2026-12-17';

/** Boot a real HTTP server on a random port, backed by a temp file and a frozen clock. */
async function startServer(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jt-api-'));
  const store = new Store(path.join(dir, 'apps.json'));
  await store.init();

  const server = http.createServer(
    createApp({ store, publicDir: path.join(__dirname, '..', 'public'), today: () => TODAY }),
  );
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(dir, { recursive: true, force: true });
  });

  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body) => {
    const res = await fetch(base + url, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { res, status: res.status, json: text ? JSON.parse(text) : null };
  };
  return { base, call };
}

test('health check', async (t) => {
  const { call } = await startServer(t);
  const { status, json } = await call('GET', '/api/health');
  assert.equal(status, 200);
  assert.deepEqual(json, { ok: true });
});

test('create, read and list an application', async (t) => {
  const { call } = await startServer(t);

  const created = await call('POST', '/api/applications', { company: 'Safaricom', role: 'QA Intern' });
  assert.equal(created.status, 201);
  assert.equal(created.json.status, 'wishlist');
  assert.equal(created.json.appliedOn, null);

  const fetched = await call('GET', `/api/applications/${created.json.id}`);
  assert.equal(fetched.json.company, 'Safaricom');

  const list = await call('GET', '/api/applications');
  assert.equal(list.json.length, 1);
});

test('validation errors return 400 with per-field details', async (t) => {
  const { call } = await startServer(t);
  const { status, json } = await call('POST', '/api/applications', { company: '', status: 'nope' });
  assert.equal(status, 400);
  assert.equal(json.error, 'Validation failed');
  assert.ok(json.details.company && json.details.role && json.details.status);
});

test('creating directly as applied stamps the applied date', async (t) => {
  const { call } = await startServer(t);
  const { json } = await call('POST', '/api/applications', { company: 'A', role: 'B', status: 'applied' });
  assert.equal(json.appliedOn, TODAY);
});

test('PATCH updates fields and applies business rules', async (t) => {
  const { call } = await startServer(t);
  const { json: item } = await call('POST', '/api/applications', { company: 'A', role: 'B' });

  const patched = await call('PATCH', `/api/applications/${item.id}`, { status: 'applied' });
  assert.equal(patched.status, 200);
  assert.equal(patched.json.status, 'applied');
  assert.equal(patched.json.appliedOn, TODAY);
  assert.equal(patched.json.company, 'A');
});

test('PATCH rejects empty updates, bad values and unknown ids', async (t) => {
  const { call } = await startServer(t);
  const { json: item } = await call('POST', '/api/applications', { company: 'A', role: 'B' });

  assert.equal((await call('PATCH', `/api/applications/${item.id}`, {})).status, 400);
  assert.equal((await call('PATCH', `/api/applications/${item.id}`, { company: '' })).status, 400);
  assert.equal((await call('PATCH', '/api/applications/does-not-exist', { status: 'offer' })).status, 404);
});

test('DELETE removes the record, then 404s', async (t) => {
  const { call } = await startServer(t);
  const { json: item } = await call('POST', '/api/applications', { company: 'A', role: 'B' });

  assert.equal((await call('DELETE', `/api/applications/${item.id}`)).status, 204);
  assert.equal((await call('DELETE', `/api/applications/${item.id}`)).status, 404);
  assert.equal((await call('GET', `/api/applications/${item.id}`)).status, 404);
});

test('list supports status filter and search; rejects unknown status', async (t) => {
  const { call } = await startServer(t);
  await call('POST', '/api/applications', { company: 'Alpha', role: 'QA', status: 'applied' });
  await call('POST', '/api/applications', { company: 'Beta', role: 'Network', status: 'wishlist' });

  assert.equal((await call('GET', '/api/applications?status=applied')).json.length, 1);
  assert.equal((await call('GET', '/api/applications?q=network')).json[0].company, 'Beta');
  assert.equal((await call('GET', '/api/applications?status=banana')).status, 400);
});

test('stats endpoint reports funnel and overdue follow-ups using the injected date', async (t) => {
  const { call } = await startServer(t);
  await call('POST', '/api/applications', { company: 'Late', role: 'Dev', status: 'applied', appliedOn: '2026-12-01', followUpOn: '2026-12-08' });
  await call('POST', '/api/applications', { company: 'Soon', role: 'Dev', status: 'interview', followUpOn: '2026-12-20' });
  await call('POST', '/api/applications', { company: 'Idea', role: 'Dev' });

  const { json } = await call('GET', '/api/stats');
  assert.equal(json.total, 3);
  assert.equal(json.submitted, 2);
  assert.equal(json.interviewRate, 50);
  assert.deepEqual(json.overdue.map((a) => a.company), ['Late']);
  assert.deepEqual(json.upcoming.map((a) => a.company), ['Soon']);
});

test('bad requests: invalid JSON, wrong content type, oversized body', async (t) => {
  const { base, call } = await startServer(t);

  const badJson = await fetch(`${base}/api/applications`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{not json',
  });
  assert.equal(badJson.status, 400);

  const wrongType = await fetch(`${base}/api/applications`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: 'hello',
  });
  assert.equal(wrongType.status, 415);

  const big = await call('POST', '/api/applications', { company: 'A', role: 'B', notes: 'x'.repeat(150 * 1024) });
  assert.equal(big.status, 413);
});

test('unknown routes: 404 for missing paths, 405 for wrong methods', async (t) => {
  const { call } = await startServer(t);
  assert.equal((await call('GET', '/api/nope')).status, 404);
  assert.equal((await call('PUT', '/api/applications')).status, 405);
});

test('serves the front end with security headers', async (t) => {
  const { base } = await startServer(t);

  const page = await fetch(`${base}/`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /text\/html/);
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);

  const css = await fetch(`${base}/styles.css`);
  assert.match(css.headers.get('content-type'), /text\/css/);
  assert.equal((await fetch(`${base}/missing.js`)).status, 404);
});

test('path traversal attempts cannot escape the public folder', async (t) => {
  const { base } = await startServer(t);
  const res = await fetch(`${base}/..%2f..%2fpackage.json`);
  assert.ok([403, 404].includes(res.status), `got ${res.status}`);
  assert.doesNotMatch(await res.text(), /job-tracker/);
});
