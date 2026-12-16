'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../src/store');

async function tempStore() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jt-store-'));
  const file = path.join(dir, 'nested', 'apps.json'); // nested: init() must create the folder
  const store = new Store(file);
  await store.init();
  return { store, file, cleanup: () => fs.rm(dir, { recursive: true, force: true }) };
}

test('create assigns id and timestamps, and applies defaults', async (t) => {
  const { store, cleanup } = await tempStore();
  t.after(cleanup);

  const item = await store.create({ company: 'A', role: 'B', status: 'wishlist' });
  assert.match(item.id, /^[0-9a-f-]{36}$/);
  assert.equal(item.notes, '');
  assert.equal(item.url, null);
  assert.equal(item.createdAt, item.updatedAt);
});

test('data survives a restart (written to disk)', async (t) => {
  const { store, file, cleanup } = await tempStore();
  t.after(cleanup);

  const created = await store.create({ company: 'Persist', role: 'Dev', status: 'applied' });
  const reopened = new Store(file);
  await reopened.init();
  assert.equal(reopened.get(created.id).company, 'Persist');
});

test('list filters by status and searches company, role and notes (case-insensitive)', async (t) => {
  const { store, cleanup } = await tempStore();
  t.after(cleanup);

  await store.create({ company: 'Alpha', role: 'Tester', status: 'applied', notes: 'Referred by Jane' });
  await store.create({ company: 'Beta', role: 'Network Engineer', status: 'wishlist' });

  assert.equal(store.list({ status: 'applied' }).length, 1);
  assert.equal(store.list({ q: 'NETWORK' })[0].company, 'Beta');
  assert.equal(store.list({ q: 'jane' })[0].company, 'Alpha');
  assert.equal(store.list({ q: 'nothing-matches' }).length, 0);
});

test('update merges changes, bumps updatedAt, and protects id and createdAt', async (t) => {
  const { store, cleanup } = await tempStore();
  t.after(cleanup);

  const item = await store.create({ company: 'A', role: 'B', status: 'wishlist' });
  await new Promise((r) => setTimeout(r, 5));
  const updated = await store.update(item.id, { status: 'applied', id: 'evil', createdAt: 'evil' });

  assert.equal(updated.status, 'applied');
  assert.equal(updated.id, item.id);
  assert.equal(updated.createdAt, item.createdAt);
  assert.notEqual(updated.updatedAt, item.updatedAt);
  assert.equal(await store.update('missing', { status: 'offer' }), null);
});

test('remove deletes once and reports missing ids', async (t) => {
  const { store, cleanup } = await tempStore();
  t.after(cleanup);

  const item = await store.create({ company: 'A', role: 'B', status: 'wishlist' });
  assert.equal(await store.remove(item.id), true);
  assert.equal(await store.remove(item.id), false);
  assert.equal(store.get(item.id), null);
});

test('returned objects are copies: mutating them does not change the store', async (t) => {
  const { store, cleanup } = await tempStore();
  t.after(cleanup);

  const item = await store.create({ company: 'Original', role: 'B', status: 'wishlist' });
  item.company = 'Tampered';
  store.get(item.id).company = 'Tampered';
  assert.equal(store.get(item.id).company, 'Original');
});

test('concurrent writes are serialised and none are lost', async (t) => {
  const { store, file, cleanup } = await tempStore();
  t.after(cleanup);

  await Promise.all(
    Array.from({ length: 25 }, (_, i) => store.create({ company: `Co ${i}`, role: 'Dev', status: 'wishlist' })),
  );

  const reopened = new Store(file);
  await reopened.init();
  assert.equal(reopened.list().length, 25);
});

test('a failed write is rolled back so memory matches disk', async (t) => {
  const { store, cleanup } = await tempStore();
  t.after(cleanup);

  const kept = await store.create({ company: 'Kept', role: 'Dev', status: 'wishlist' });
  const realPersist = store.persist.bind(store);
  store.persist = () => Promise.reject(new Error('disk full'));

  await assert.rejects(store.create({ company: 'Ghost', role: 'Dev', status: 'wishlist' }), /disk full/);
  await assert.rejects(store.update(kept.id, { company: 'Changed' }), /disk full/);
  await assert.rejects(store.remove(kept.id), /disk full/);

  store.persist = realPersist;
  assert.deepEqual(store.list().map((a) => a.company), ['Kept']);
});

test('init refuses a data file that is not a JSON array', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jt-bad-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'apps.json');
  await fs.writeFile(file, '{"not":"an array"}');
  await assert.rejects(new Store(file).init(), /JSON array/);
});
