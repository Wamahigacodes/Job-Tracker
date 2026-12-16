'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

/**
 * A tiny JSON-file repository.
 *
 * Design notes:
 *  - Data is held in memory and the whole file is rewritten on every change.
 *    That is perfectly fine for a personal tracker and keeps the code readable.
 *  - Writes go to a temp file first and are then renamed over the real file.
 *    rename() is atomic, so a crash mid-write can never leave a half-written file.
 *  - Writes are chained on a promise queue so concurrent requests cannot
 *    interleave and overwrite each other with stale snapshots.
 *  - If a write fails, the in-memory change is rolled back so memory and disk agree.
 *  - Callers always get copies, so they cannot mutate the store by accident.
 */
class Store {
  constructor(filePath) {
    this.filePath = filePath;
    this.items = [];
    this.writeQueue = Promise.resolve();
  }

  async init() {
    try {
      const raw = await fs.readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) throw new Error(`${this.filePath} must contain a JSON array`);
      this.items = parsed;
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
      this.items = [];
      await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    }
  }

  persist() {
    const snapshot = JSON.stringify(this.items, null, 2); // taken now, so queue order == call order
    const tmpPath = `${this.filePath}.tmp`;
    this.writeQueue = this.writeQueue
      .catch(() => {}) // a failed earlier write must not block later ones
      .then(async () => {
        await fs.writeFile(tmpPath, snapshot);
        await fs.rename(tmpPath, this.filePath);
      });
    return this.writeQueue;
  }

  list({ status, q } = {}) {
    const needle = q ? q.toLowerCase() : '';
    return this.items
      .filter((a) => !status || a.status === status)
      .filter((a) => !needle || `${a.company} ${a.role} ${a.notes}`.toLowerCase().includes(needle))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((a) => structuredClone(a));
  }

  get(id) {
    const found = this.items.find((a) => a.id === id);
    return found ? structuredClone(found) : null;
  }

  async create(data) {
    const now = new Date().toISOString();
    const item = {
      appliedOn: null,
      followUpOn: null,
      url: null,
      notes: '',
      ...data,
      id: randomUUID(),
      createdAt: now,
      updatedAt: now,
    };
    this.items.push(item);
    try {
      await this.persist();
    } catch (err) {
      this.items = this.items.filter((a) => a.id !== item.id);
      throw err;
    }
    return structuredClone(item);
  }

  async update(id, changes) {
    const index = this.items.findIndex((a) => a.id === id);
    if (index === -1) return null;

    const previous = this.items[index];
    const next = { ...previous, ...changes, id: previous.id, createdAt: previous.createdAt };
    next.updatedAt = new Date().toISOString();
    this.items[index] = next;
    try {
      await this.persist();
    } catch (err) {
      this.items[this.items.findIndex((a) => a.id === id)] = previous;
      throw err;
    }
    return structuredClone(next);
  }

  async remove(id) {
    const removed = this.items.find((a) => a.id === id);
    if (!removed) return false;

    this.items = this.items.filter((a) => a.id !== id);
    try {
      await this.persist();
    } catch (err) {
      this.items.push(removed);
      throw err;
    }
    return true;
  }
}

module.exports = { Store };
