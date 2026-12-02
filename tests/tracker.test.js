import test from 'node:test';
import assert from 'node:assert/strict';

import { createTracker, normalizeApplication } from '../assets/js/tracker.js';
import { STORAGE_KEYS } from '../assets/js/config.js';

function memoryStorage() {
  const map = new Map();
  return {
    persistent: true,
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => {
      map.set(key, String(value));
      return true;
    },
    removeItem: (key) => map.delete(key),
  };
}

function job(overrides = {}) {
  return {
    id: 'job123',
    title: 'IT Support Engineer',
    company: 'Acme',
    url: 'https://jobs.example.com/1',
    location: 'Pune',
    source: 'Naukri',
    salary: { disclosed: true },
    salaryText: '₹9–12 LPA',
    ...overrides,
  };
}

test('adding a job creates one record and blocks the duplicate', () => {
  const storage = memoryStorage();
  const tracker = createTracker(storage);
  const first = tracker.addFromJob(job());
  assert.equal(first.ok, true);
  assert.equal(tracker.all().length, 1);
  assert.equal(first.application.status, 'saved');

  const second = tracker.addFromJob(job({ url: 'https://jobs.example.com/1?utm_source=x' }));
  assert.equal(second.ok, false);
  assert.equal(second.duplicate.id, first.application.id);
  assert.equal(tracker.all().length, 1);
});

test('the same company and role is rejected even with a different URL', () => {
  const storage = memoryStorage();
  const tracker = createTracker(storage);
  tracker.addFromJob(job());
  const result = tracker.addFromJob(job({ id: 'job999', url: 'https://another.example.com/xyz' }));
  assert.equal(result.ok, false);
  assert.equal(tracker.all().length, 1);
});

test('records persist across tracker instances', () => {
  const storage = memoryStorage();
  createTracker(storage).addFromJob(job());
  const reloaded = createTracker(storage);
  assert.equal(reloaded.all().length, 1);
  assert.equal(reloaded.all()[0].company, 'Acme');
});

test('status changes set the applied date and keep the created date', () => {
  const storage = memoryStorage();
  const tracker = createTracker(storage);
  const created = tracker.addFromJob(job()).application;
  const moved = tracker.setStatus(created.id, 'applied');
  assert.equal(moved.ok, true);
  assert.equal(moved.application.status, 'applied');
  assert.ok(moved.application.dateApplied);
  assert.equal(moved.application.createdAt, created.createdAt);
});

test('status, notes, follow-up date and contacts round-trip', () => {
  const storage = memoryStorage();
  const tracker = createTracker(storage);
  const created = tracker.addFromJob(job()).application;
  tracker.setStatus(created.id, 'interview', {
    notes: 'Round 2 scheduled',
    followUpDate: '2026-12-10',
    contactName: 'Priya',
    contactEmail: 'priya@example.com',
    nextAction: 'Prepare M365 scenarios',
  });
  const saved = tracker.get(created.id);
  assert.equal(saved.status, 'interview');
  assert.equal(saved.notes, 'Round 2 scheduled');
  assert.equal(saved.contactName, 'Priya');
  assert.equal(saved.followUpDate.slice(0, 10), '2026-12-10');
  assert.equal(tracker.counts().interviews, 1);
  assert.equal(tracker.counts().responses, 1);
});

test('invalid statuses fall back to saved', () => {
  const record = normalizeApplication({ role: 'X', company: 'Y', status: 'hired' });
  assert.equal(record.status, 'saved');
});

test('export and import round-trip without duplicating', () => {
  const storage = memoryStorage();
  const tracker = createTracker(storage);
  tracker.addFromJob(job());
  tracker.addFromJob(job({ id: 'job456', url: 'https://jobs.example.com/2', title: 'Service Desk Analyst' }));
  const exported = tracker.exportJson();

  const empty = createTracker(memoryStorage());
  const imported = empty.importJson(exported);
  assert.equal(imported.ok, true);
  assert.equal(imported.imported, 2);

  const again = empty.importJson(exported);
  assert.equal(again.imported, 0);
  assert.equal(again.skipped, 2);
  assert.equal(empty.all().length, 2);
});

test('import rejects malformed files', () => {
  const tracker = createTracker(memoryStorage());
  assert.equal(tracker.importJson('not json').ok, false);
  assert.equal(tracker.importJson('{"applications":"nope"}').ok, false);
});

test('removing a record is scoped to that record', () => {
  const storage = memoryStorage();
  const tracker = createTracker(storage);
  const first = tracker.addFromJob(job()).application;
  tracker.addFromJob(job({ id: 'job456', url: 'https://jobs.example.com/2', title: 'Service Desk Analyst' }));
  assert.equal(tracker.remove(first.id).ok, true);
  assert.equal(tracker.all().length, 1);
  assert.equal(tracker.get(first.id), null);
});

test('the store survives corrupt JSON without throwing', () => {
  const storage = memoryStorage();
  storage.setItem(STORAGE_KEYS.tracker, '{broken');
  const tracker = createTracker(storage);
  assert.deepEqual(tracker.all(), []);
  assert.equal(tracker.addFromJob(job()).ok, true);
});
