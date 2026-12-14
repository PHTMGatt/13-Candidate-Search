import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';

import { installStorage, memoryStorage, startVite } from './vite-ssr.mjs';

let vite;
let store;

before(async () => {
  vite = await startVite();
  store = await vite.load('/src/utils/candidateStorage.ts');
});

after(() => vite.close());

beforeEach(() => {
  installStorage(memoryStorage());
});

const ada = { id: 1, login: 'ada', name: 'Ada' };
const linus = { id: 2, login: 'linus', name: 'Linus' };

test('toggling adds a candidate, then removes it again', () => {
  assert.deepEqual(store.toggleCollectionCandidate('storedCandidates', ada).map((c) => c.login), ['ada']);
  assert.deepEqual(store.toggleCollectionCandidate('storedCandidates', linus).map((c) => c.login), ['linus', 'ada']);
  assert.deepEqual(store.toggleCollectionCandidate('storedCandidates', ada).map((c) => c.login), ['linus']);
  assert.deepEqual(store.readCollection('storedCandidates').map((c) => c.login), ['linus']);
});

test('stored JSON that is not a list reads as empty instead of crashing the page', () => {
  for (const bad of ['null', '{}', '"text"', '42', 'not json']) {
    localStorage.setItem('shortlistedCandidates', bad);
    assert.deepEqual(store.readCollection('shortlistedCandidates'), [], bad);
  }
});

test('non-object entries inside the stored list are skipped', () => {
  localStorage.setItem('storedCandidates', JSON.stringify([null, 7, ada]));
  assert.deepEqual(store.readCollection('storedCandidates'), [ada]);
});

test('blocked storage (site data disabled) does not throw', () => {
  installStorage(() => {
    throw new Error('SecurityError: The operation is insecure.');
  });
  assert.deepEqual(store.readCollection('storedCandidates'), []);
  assert.doesNotThrow(() => store.toggleCollectionCandidate('storedCandidates', ada));
});

test('a full storage quota does not throw when saving', () => {
  const full = memoryStorage();
  full.setItem = () => {
    throw new Error('QuotaExceededError');
  };
  installStorage(full);
  assert.equal(store.writeCollection('storedCandidates', [ada]), false);
  assert.doesNotThrow(() => store.toggleCollectionCandidate('storedCandidates', ada));
});

test('a list that could not be written is not reported as changed', () => {
  store.toggleCollectionCandidate('storedCandidates', ada);
  const full = memoryStorage({ storedCandidates: localStorage.getItem('storedCandidates') });
  full.setItem = () => {
    throw new Error('QuotaExceededError');
  };
  installStorage(full);
  assert.equal(store.toggleCollectionCandidate('storedCandidates', linus), null);
  assert.equal(store.toggleCollectionCandidate('storedCandidates', ada), null);
  assert.deepEqual(store.readCollection('storedCandidates'), [ada]);
});
