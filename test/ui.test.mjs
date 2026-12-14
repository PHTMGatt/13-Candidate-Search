import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';

import { installStorage, memoryStorage, startVite } from './vite-ssr.mjs';

let vite;

before(async () => {
  vite = await startVite();
});

after(() => vite.close());

beforeEach(() => {
  installStorage(memoryStorage());
});

const render = (element) => renderToStaticMarkup(h(MemoryRouter, null, element));

const savedPageProps = {
  storageKey: 'storedCandidates',
  eyebrow: 'Saved profiles',
  title: 'Your saved candidates.',
  description: 'Bookmarked GitHub profiles.',
  emptyTitle: 'You have no saved candidates.',
};

test('search and saved pages still render when stored lists are not arrays', async () => {
  const { default: CandidateSearch } = await vite.load('/src/pages/CandidateSearch.tsx');
  const { default: SavedCandidates } = await vite.load('/src/pages/SavedCandidates.tsx');
  installStorage(memoryStorage({ storedCandidates: 'null', shortlistedCandidates: '{}' }));

  assert.match(render(h(CandidateSearch)), /Find your next/);
  assert.match(render(h(SavedCandidates, savedPageProps)), /You have no saved candidates\./);
});

test('search and saved pages still render when the browser blocks storage', async () => {
  const { default: CandidateSearch } = await vite.load('/src/pages/CandidateSearch.tsx');
  const { default: SavedCandidates } = await vite.load('/src/pages/SavedCandidates.tsx');
  installStorage(() => {
    throw new Error('SecurityError: The operation is insecure.');
  });

  assert.match(render(h(CandidateSearch)), /Find your next/);
  assert.match(render(h(SavedCandidates, savedPageProps)), /You have no saved candidates\./);
});

test('both sort selects have an accessible name', async () => {
  const { default: CandidateSearch } = await vite.load('/src/pages/CandidateSearch.tsx');
  const html = render(h(CandidateSearch));
  const selects = [...html.matchAll(/<select\b[^>]*>/g)].map((m) => m[0]);
  assert.equal(selects.length, 2);
  // the sidebar select is named with aria-label; the toolbar one is wrapped in a <label>
  assert.match(selects[0], /aria-label="[^"]+"/);
  assert.match(html, /<label class="toolbar-sort"><span>Sort:<\/span><select/);
});

test('grid/list view buttons expose which view is active', async () => {
  const { default: CandidateSearch } = await vite.load('/src/pages/CandidateSearch.tsx');
  const html = render(h(CandidateSearch));
  assert.match(html, /<div class="view-toggle" role="group" aria-label="Results view">/);
  assert.match(html, /aria-pressed="false"[^>]*aria-label="Grid view"|aria-label="Grid view"[^>]*aria-pressed="false"/);
  assert.match(html, /aria-pressed="true"[^>]*aria-label="List view"|aria-label="List view"[^>]*aria-pressed="true"/);
});

test('shortlist and save buttons say which candidate they act on', async () => {
  const { default: CandidateCard } = await vite.load('/src/components/CandidateCard.tsx');
  const candidate = { id: 1, login: 'ada', name: 'Ada Lovelace', location: null, avatar_url: null, email: null, html_url: 'https://github.com/ada', company: null, bio: null };
  const props = { candidate, rank: 1, view: 'list', onToggleShortlist() {}, onToggleSaved() {} };

  const off = render(h(CandidateCard, { ...props, isShortlisted: false, isSaved: false }));
  assert.match(off, /aria-label="Add Ada Lovelace to shortlist"/);
  assert.match(off, /aria-label="Save Ada Lovelace"/);

  const on = render(h(CandidateCard, { ...props, isShortlisted: true, isSaved: true }));
  assert.match(on, /aria-label="Remove Ada Lovelace from shortlist"/);
  assert.match(on, /aria-label="Remove Ada Lovelace from saved"/);
});

test('a new search can start while another loads, and only the newest answer counts', async () => {
  const { isAlreadySearching, latestOnly } = await vite.load('/src/api/searchTurns.ts');
  assert.equal(isAlreadySearching(true, 'python developer', 'react developer'), false);
  assert.equal(isAlreadySearching(true, ' react developer ', 'react developer'), true);
  assert.equal(isAlreadySearching(false, 'react developer', 'react developer'), false);

  const startSearch = latestOnly();
  const older = startSearch();
  assert.equal(older(), true);
  const newer = startSearch();
  assert.equal(older(), false);
  assert.equal(newer(), true);
});
