import type { Candidate, CandidateSearchResult } from '../interfaces/Candidate.interface';

const githubHeaders: HeadersInit = {
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
};

const ensureOk = (response: Response) => {
  if (response.ok) return;

  // GitHub answers an exhausted rate limit with 403 or 429.
  if (response.status === 403 || response.status === 429) {
    throw new Error('GitHub API rate limit reached. Try again in a little while.');
  }

  if (response.status === 422) {
    throw new Error('GitHub could not run that search. Try a broader search term.');
  }

  throw new Error(`GitHub request failed with status ${response.status}.`);
};

type GithubRepositoryOwner = {
  id: number;
  login: string;
  avatar_url: string;
  html_url: string;
  type: string;
};

type GithubRepository = {
  owner: GithubRepositoryOwner | null;
  language: string | null;
  topics?: string[];
  stargazers_count: number;
};

type GithubRepositorySearchResponse = {
  total_count: number;
  items: GithubRepository[];
};

type CandidateSeed = {
  candidate: Candidate;
  skills: Set<string>;
  matches: number;
  score: number;
};

const normalizeSearchTerm = (value: string) => {
  const stripped = value
    .replace(/\b(candidate|developer|engineer|programmer|software|full[ -]?stack)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return stripped || 'web';
};

const normalizeSkill = (value: string) => {
  const key = value.toLowerCase().replace(/[._\s-]/g, '');
  const knownSkills: Record<string, string> = {
    react: 'React',
    reactjs: 'React',
    javascript: 'JavaScript',
    typescript: 'TypeScript',
    node: 'Node.js',
    nodejs: 'Node.js',
    next: 'Next.js',
    nextjs: 'Next.js',
    python: 'Python',
    java: 'Java',
    csharp: 'C#',
    cpp: 'C++',
    go: 'Go',
    golang: 'Go',
    rust: 'Rust',
    php: 'PHP',
    ruby: 'Ruby',
    html: 'HTML',
    css: 'CSS',
    tailwind: 'Tailwind CSS',
    tailwindcss: 'Tailwind CSS',
    aws: 'AWS',
    docker: 'Docker',
    kubernetes: 'Kubernetes',
    mongodb: 'MongoDB',
    postgres: 'PostgreSQL',
    postgresql: 'PostgreSQL',
  };

  return knownSkills[key] || null;
};

// Known skills named in a search, e.g. "python developer" -> ["Python"].
const skillsFromQuery = (query: string) => {
  const tokens = query.toLowerCase().split(/[^a-z0-9+#.]+/).filter(Boolean);
  const skills = tokens.map(normalizeSkill).filter((skill): skill is string => Boolean(skill));
  return [...new Set(skills)];
};

// Unauthenticated GitHub allows 60 core requests an hour and 10 searches a
// minute. A search used to cost 1 + 12 profile calls every time, so about four
// searches emptied the hour. Results and profiles are now cached for the
// session, profiles load a few at a time, and once GitHub says the hour is
// used up the remaining profiles keep their search data instead of failing.
const SEARCH_TTL_MS = 10 * 60 * 1000;
const PROFILE_TTL_MS = 30 * 60 * 1000;
const PROFILE_CONCURRENCY = 4;

const searchCache = new Map<string, { at: number; result: CandidateSearchResult }>();
const profileCache = new Map<string, { at: number; profile: Candidate }>();
let coreLimitedUntil = 0;

const fresh = (at: number, ttl: number) => Date.now() - at < ttl;

const noteRateLimit = (response: Response) => {
  const remaining = response.headers.get('x-ratelimit-remaining');
  const reset = Number(response.headers.get('x-ratelimit-reset'));
  const limited = response.status === 403 || response.status === 429 || remaining === '0';
  if (limited) {
    coreLimitedUntil = Number.isFinite(reset) && reset > 0 ? reset * 1000 : Date.now() + 60_000;
  }
};

const searchGithubUser = async (username: string): Promise<Candidate> => {
  const key = username.toLowerCase();
  const cached = profileCache.get(key);
  if (cached && fresh(cached.at, PROFILE_TTL_MS)) return cached.profile;

  const response = await fetch(`https://api.github.com/users/${encodeURIComponent(username)}`, {
    headers: githubHeaders,
  });

  noteRateLimit(response);
  ensureOk(response);
  const profile = (await response.json()) as Candidate;
  profileCache.set(key, { at: Date.now(), profile });
  return profile;
};

// Runs `worker` over `items`, at most `limit` at a time, keeping order.
const mapLimited = async <T, R>(items: T[], limit: number, worker: (item: T) => Promise<R>) => {
  const results = new Array<R>(items.length);
  let next = 0;
  const run = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await worker(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
};

// Test hook: forget cached searches, profiles and any rate-limit pause.
const resetGithubCache = () => {
  searchCache.clear();
  profileCache.clear();
  coreLimitedUntil = 0;
};

const searchGithubCandidates = async (
  query: string,
  resultLimit = 12,
): Promise<CandidateSearchResult> => {
  const normalizedQuery = normalizeSearchTerm(query);
  const cacheKey = `${normalizedQuery.toLowerCase()}|${skillsFromQuery(query).join(',')}|${resultLimit}`;
  const cachedSearch = searchCache.get(cacheKey);
  if (cachedSearch && fresh(cachedSearch.at, SEARCH_TTL_MS)) return cachedSearch.result;

  const params = new URLSearchParams({
    q: `${normalizedQuery} fork:false`,
    sort: 'stars',
    order: 'desc',
    per_page: '50',
  });

  const response = await fetch(`https://api.github.com/search/repositories?${params.toString()}`, {
    headers: githubHeaders,
  }).catch(() => {
    // Browsers only say "Failed to fetch" here.
    throw new Error('Could not reach GitHub. Check your connection and try again.');
  });

  ensureOk(response);
  const payload = (await response.json()) as GithubRepositorySearchResponse;
  const querySkills = skillsFromQuery(query);
  const owners = new Map<string, CandidateSeed>();

  for (const repository of payload.items) {
    const owner = repository.owner;
    if (!owner?.login || owner.type !== 'User') continue;

    const existing = owners.get(owner.login) ?? {
      candidate: {
        id: owner.id,
        login: owner.login,
        name: null,
        location: null,
        avatar_url: owner.avatar_url,
        email: null,
        html_url: owner.html_url,
        company: null,
        bio: null,
        type: owner.type,
      },
      skills: new Set<string>(),
      matches: 0,
      score: 0,
    };

    if (repository.language) {
      existing.skills.add(normalizeSkill(repository.language) || repository.language);
    }

    for (const topic of repository.topics ?? []) {
      const normalized = normalizeSkill(topic);
      if (normalized) existing.skills.add(normalized);
    }

    for (const skill of querySkills) existing.skills.add(skill);

    existing.matches += 1;
    existing.score += Math.max(repository.stargazers_count, 1);
    owners.set(owner.login, existing);
  }

  const seeds = [...owners.values()]
    .sort((a, b) => b.matches - a.matches || b.score - a.score)
    .slice(0, Math.max(1, resultLimit));

  let partial = false;
  const candidates = await mapLimited(seeds, PROFILE_CONCURRENCY, async (seed) => {
    const extras = {
      skills: [...new Set([...querySkills, ...seed.skills])].slice(0, 6),
      matched_repositories: seed.matches,
      match_score: seed.score,
    };
    const login = seed.candidate.login ?? '';
    const cached = profileCache.get(login.toLowerCase());
    // While GitHub's hourly limit is used up, only cached profiles load.
    if (Date.now() < coreLimitedUntil && !(cached && fresh(cached.at, PROFILE_TTL_MS))) {
      partial = true;
      return { ...seed.candidate, ...extras };
    }
    try {
      return { ...(await searchGithubUser(login)), ...extras };
    } catch {
      partial = true;
      return { ...seed.candidate, ...extras };
    }
  });

  const result = {
    candidates,
    totalCount: payload.total_count,
  };
  // A search with missing profiles isn't cached, so it fills in once the limit lifts.
  if (partial) return result;
  searchCache.set(cacheKey, { at: Date.now(), result });
  return result;
};

export { resetGithubCache, searchGithubCandidates, searchGithubUser, skillsFromQuery };
