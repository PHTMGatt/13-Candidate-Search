import type { Candidate } from '../interfaces/Candidate.interface';

export type CandidateCollectionKey = 'shortlistedCandidates' | 'storedCandidates';

export const candidateKey = (candidate: Candidate) => String(candidate.id ?? candidate.login ?? 'unknown');

// Reading localStorage throws when the browser blocks site data, and setItem
// throws when the quota is full. Neither should take the whole app down.
const getStorage = (): Storage | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};

export const readCollection = (key: CandidateCollectionKey): Candidate[] => {
  const storage = getStorage();
  if (!storage) return [];

  try {
    const stored = storage.getItem(key);
    if (!stored) return [];

    const parsed: unknown = JSON.parse(stored);
    if (!Array.isArray(parsed)) throw new Error(`${key} is not a list`);

    return parsed.filter(
      (item): item is Candidate => typeof item === 'object' && item !== null,
    );
  } catch {
    try {
      storage.removeItem(key);
    } catch {
      // storage is unusable; nothing to clean up
    }
    return [];
  }
};

export const writeCollection = (key: CandidateCollectionKey, candidates: Candidate[]): boolean => {
  try {
    const storage = getStorage();
    if (!storage) return false;
    storage.setItem(key, JSON.stringify(candidates));
    return true;
  } catch {
    return false;
  }
};

export const STORAGE_FAILED = "Couldn't save that change. This browser's storage is full or blocked.";

// Returns the new list, or null when it could not be stored.
export const toggleCollectionCandidate = (key: CandidateCollectionKey, candidate: Candidate) => {
  const current = readCollection(key);
  const targetKey = candidateKey(candidate);
  const alreadyStored = current.some((item) => candidateKey(item) === targetKey);
  const updated = alreadyStored
    ? current.filter((item) => candidateKey(item) !== targetKey)
    : [candidate, ...current];

  return writeCollection(key, updated) ? updated : null;
};
