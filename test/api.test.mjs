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

test('no connection is explained in plain words', async () => {
  globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
  await assert.rejects(api.searchGithubCandidates('react'), /Could not reach GitHub/);
});

// A fake GitHub: one search result with `owners` repo owners, and profiles.
const fakeGithub = ({ owners, profileStatus = () => 200, headers = () => ({}) }) => {
  const calls = { search: 0, users: [], inFlight: 0, maxInFlight: 0 };
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/search/repositories')) {
      calls.search += 1;
      return json({
        total_count: owners.length,
        items: owners.map((login, i) => ({
          owner: { id: i + 1, login, avatar_url: '', html_url: `https://github.com/${login}`, type: 'User' },
          language: 'Python', topics: [], stargazers_count: 10 - i,
        })),
      });
    }
    const login = decodeURIComponent(u.split('/users/')[1]);
    calls.users.push(login);
    calls.inFlight += 1;
    calls.maxInFlight = Math.max(calls.maxInFlight, calls.inFlight);
    await new Promise((r) => setTimeout(r, 2));
    calls.inFlight -= 1;
    const status = profileStatus(login, calls.users.length);
    return new Response(JSON.stringify(status === 200 ? { login, created_at: '2015-01-01T00:00:00Z', location: 'Earth' } : { message: 'rate limit' }), {
      status,
      headers: { 'Content-Type': 'application/json', ...headers(login, calls.users.length) },
    });
  };
  return calls;
};

test('repeating a search costs no GitHub calls; profiles are reused across searches', async () => {
  api.resetGithubCache();
  const calls = fakeGithub({ owners: ['ann', 'bob', 'cat'] });
  await api.searchGithubCandidates('python developer');
  assert.deepEqual([calls.search, calls.users.length], [1, 3]);
  await api.searchGithubCandidates('python developer');
  assert.deepEqual([calls.search, calls.users.length], [1, 3]);
  await api.searchGithubCandidates('python django'); // new search, same people
  assert.deepEqual([calls.search, calls.users.length], [2, 3]);
});

test('profiles load at most 4 at a time', async () => {
  api.resetGithubCache();
  const calls = fakeGithub({ owners: Array.from({ length: 12 }, (_, i) => `u${i}`) });
  const { candidates } = await api.searchGithubCandidates('python');
  assert.equal(candidates.length, 12);
  // A reply without rate-limit headers is not a used-up limit.
  assert.equal(calls.users.length, 12);
  assert.ok(calls.maxInFlight <= 4, `max in flight ${calls.maxInFlight}`);
});

test('once GitHub says the hour is used up, the rest keep search data and stop calling', async () => {
  api.resetGithubCache();
  const reset = Math.floor(Date.now() / 1000) + 3600;
  const calls = fakeGithub({
    owners: Array.from({ length: 8 }, (_, i) => `p${i}`),
    profileStatus: (_login, n) => (n <= 2 ? 200 : 403),
    headers: (_login, n) => ({ 'x-ratelimit-remaining': String(Math.max(0, 2 - n)), 'x-ratelimit-reset': String(reset) }),
  });
  const { candidates } = await api.searchGithubCandidates('python');
  assert.equal(candidates.length, 8);
  assert.ok(calls.users.length <= 4, `profile calls ${calls.users.length}`);
  assert.ok(candidates.every((c) => c.login && c.html_url));
  // A partial result isn't cached: the same search asks GitHub again later.
  await api.searchGithubCandidates('python');
  assert.equal(calls.search, 2);
});

test('a repository search becomes a ranked list of people, and no request carries a token', async () => {
  api.resetGithubCache();
  const repo = (login, stars, { type = 'User', language = 'Python', topics = [] } = {}) => ({
    owner: { id: login.length, login, avatar_url: '', html_url: `https://github.com/${login}`, type },
    language, topics, stargazers_count: stars,
  });
  const sent = [];
  globalThis.fetch = async (url, options) => {
    sent.push(new Headers(options?.headers));
    if (String(url).includes('/search/')) {
      return json({ total_count: 5, items: [
        repo('one-hit', 9000),
        repo('company', 8000, { type: 'Organization' }),
        repo('regular', 50, { topics: ['docker'] }),
        repo('regular', 40, { language: 'Rust' }),
        repo('small', 10),
      ] });
    }
    return json({ login: String(url).split('/users/')[1] });
  };
  const { candidates } = await api.searchGithubCandidates('python');

  // Two matching projects beat one popular one, stars break the tie, and companies are not candidates.
  assert.deepEqual(candidates.map((c) => c.login), ['regular', 'one-hit', 'small']);
  assert.deepEqual(candidates[0].skills, ['Python', 'Docker', 'Rust']);
  assert.equal(candidates[0].matched_repositories, 2);
  assert.ok(sent.length > 1 && sent.every((headers) => !headers.has('authorization')));
});

test('no matching skill is cut from a long list, so a filter on any of them finds the person', async () => {
  api.resetGithubCache();
  globalThis.fetch = async (url) => (String(url).includes('/search/')
    ? json({ total_count: 1, items: [{
      owner: { id: 1, login: 'busy', avatar_url: '', html_url: 'https://github.com/busy', type: 'User' },
      language: 'TypeScript', topics: ['nextjs', 'tailwind', 'postgres', 'docker', 'aws', 'react'], stargazers_count: 1,
    }] })
    : json({ login: 'busy' }));
  const { candidates } = await api.searchGithubCandidates('react developer');
  assert.deepEqual(candidates[0].skills, ['React', 'TypeScript', 'Next.js', 'Tailwind CSS', 'PostgreSQL', 'Docker', 'AWS']);
});
