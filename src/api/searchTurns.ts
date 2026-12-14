// The rules for searches that overlap on the search page.

// Repeating the search that is already loading waits for it. Anything else may start.
export const isAlreadySearching = (loading: boolean, query: string, pendingQuery: string) =>
  loading && query.trim() === pendingQuery;

// Each call starts a turn. The returned check is true until a newer turn starts,
// so an older answer that arrives late can be ignored.
export const latestOnly = () => {
  let latest = 0;
  return () => {
    const mine = ++latest;
    return () => mine === latest;
  };
};
