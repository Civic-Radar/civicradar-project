// Search page before a search (team add-on, YA): recent searches, suggested
// searches, and browse-by-type cards, so the page isn't blank until you type.

export const MAX_RECENT = 5;
export const MAX_SUGGESTIONS = 6;

/** Common searches, used after the resident's followed topics. */
export const DEFAULT_SUGGESTIONS = ['school budget', 'parking', 'zoning', 'bike lanes', 'affordable housing', 'public hearing'];

const RECENT_PREFIX = 'civic-radar-recent-searches:';

/** One list per user, so a shared computer doesn't show someone else's searches. */
export function recentSearchesKey(userId: string): string {
  return `${RECENT_PREFIX}${userId}`;
}

/** Saved recent searches, or [] for anything that isn't a list of strings. */
export function parseRecentSearches(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return value.filter((v): v is string => typeof v === 'string' && v.trim() !== '').slice(0, MAX_RECENT);
  } catch {
    return [];
  }
}

/** The search goes to the front; an older copy of it (any letter case) is dropped; at most five. */
export function addRecentSearch(list: string[], query: string): string[] {
  const trimmed = query.trim().replace(/\s+/g, ' ');
  if (!trimmed) return list;
  const key = trimmed.toLowerCase();
  return [trimmed, ...list.filter((q) => q.toLowerCase() !== key)].slice(0, MAX_RECENT);
}

/** The topics the resident follows first, then common searches, without repeats or recent searches; at most six. */
export function suggestedSearches(followedTopics: string[], recent: string[] = [], defaults = DEFAULT_SUGGESTIONS): string[] {
  const seen = new Set<string>(recent.map((q) => q.trim().toLowerCase()));
  const out: string[] = [];
  for (const raw of [...followedTopics, ...defaults]) {
    const s = raw.trim();
    const key = s.toLowerCase();
    if (!s || seen.has(key)) continue;
    seen.add(key);
    out.push(s);
    if (out.length === MAX_SUGGESTIONS) break;
  }
  return out;
}

/** "1 meeting", "24 meetings"; null when the count couldn't be loaded. */
export function countLabel(count: number | null, one: string, many: string): string | null {
  if (count === null) return null;
  return `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`;
}
