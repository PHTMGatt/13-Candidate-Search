import { after, afterEach, before, test } from 'node:test';
import assert from 'node:assert/strict';

import { startVite } from './vite-ssr.mjs';

let vite;
let api;
const realFetch = globalThis.fetch;

before(async () => {
  vite = await startVite();
  api = await vite.load('/src/api/API.tsx');
});

after(() => vite.close());

afterEach(() => {
  globalThis.fetch = realFetch;
});

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

test('skillsFromQuery turns a search into the skill filters it implies', () => {
  assert.deepEqual(api.skillsFromQuery('python developer'), ['Python']);
  assert.deepEqual(api.skillsFromQuery('React and Node engineer'), ['React', 'Node.js']);
  assert.deepEqual(api.skillsFromQuery('react reactjs'), ['React']);
  assert.deepEqual(api.skillsFromQuery('elixir'), []);
});

test('a 429 from GitHub is reported as a rate limit', async () => {
  globalThis.fetch = async () => json({ message: 'secondary rate limit' }, 429);
  await assert.rejects(api.searchGithubCandidates('react'), /rate limit/i);
});
