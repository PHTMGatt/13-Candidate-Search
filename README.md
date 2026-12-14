# Candidate Search

[![Verify](https://github.com/PHTMGatt/13-Candidate-Search/actions/workflows/verify.yml/badge.svg)](https://github.com/PHTMGatt/13-Candidate-Search/actions/workflows/verify.yml)

Find developers on GitHub by what they build. Search a skill, filter the people behind the matching projects, and keep a shortlist in your browser. In the app it goes by **Candidate Scout**.

**Live demo:** https://one3-candidate-search-u82d.onrender.com (free hosting: the first visit after a quiet spell can take up to a minute to wake up)

![Candidate Scout search results](docs/screenshot.png)

Solo project by Bryen Gatt. It started from bootcamp starter code in 2025 (project setup, page shells and the first GitHub profile calls), where Bryen built the search page, the candidate card and the saved list. It was rebuilt in 2026 around real project search. React, TypeScript and Vite, with no backend.

## What it does

- **Search by skill:** "python developer" looks for popular Python repositories, then loads the profiles of the people who own them.
- **Filter:** by skill, location and GitHub account age.
- **Sort and view:** best match, most followers or most repositories, as a list or a grid.
- **Shortlist and save:** two separate lists, kept in this browser's `localStorage`. Nothing is sent to a server.

GitHub does not publish years of experience, so the Junior, Mid and Senior filter uses account age. Treat it as a rough guide, not a fact about the person.

## Run it

Needs Node.js 22.13 or newer.

```bash
git clone https://github.com/PHTMGatt/13-Candidate-Search.git
cd 13-Candidate-Search
npm install
npm run dev       # http://localhost:3000
```

No API key and no `.env` file. The app calls GitHub's public API without a token, because anything a browser app sends can be read by its visitors.

| Command | What it does |
| --- | --- |
| `npm test` | Unit and page-render tests, with a fake GitHub |
| `npm run lint` | ESLint, zero warnings allowed |
| `npm run build` | Type-check, then build to `dist/` |
| `npm run preview` | Serve the built app |

GitHub Actions runs lint, tests and build on every pull request.

## Living inside GitHub's limit

Without a token, GitHub allows 60 profile lookups an hour. One search can need 12 of them, so the app:

- remembers searches for 10 minutes and profiles for 30,
- loads at most four profiles at a time,
- stops asking once GitHub says the hour is used up, and shows the remaining people with what the search already returned,
- says so plainly when a search itself is refused.

## How it is built

```
src/
  api/API.tsx               GitHub search, profile lookups, caching and limits
  utils/candidateStorage.ts shortlist and saved lists, safe when storage is blocked or full
  pages/                    CandidateSearch, SavedCandidates (both lists), ErrorPage
  components/               Nav, CandidateCard
test/                       API, storage and page-render tests
```

## What I learned

- Turning one kind of search (repositories) into another (people), by grouping and ranking the owners.
- Designing around a rate limit instead of only showing an error when it hits.
- Treating `localStorage` as something that can be blocked, full or corrupted.
