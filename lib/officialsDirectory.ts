// SRS-504.1 / 504.2 / 505.1 / 505.2 / 505.3, YA: the officials directory and an
// official's information page. Shared types and the helpers both pages use.
import { formatDashboardStart } from './dashboardMeetings';

// One official in the directory (GET /api/directory).
export type DirectoryOfficial = {
  official_id: number;
  full_name: string;
  title: string | null;
  role: string | null;
  body_name: string | null;
  town_name: string | null;
};

// One recorded vote on an agenda item (SRS-505.2).
export type OfficialVote = {
  vote_id: number;
  vote_value: string;
  agenda_item_title: string;
  meeting_id: number | null;
  meeting_title: string | null;
  meeting_start_at: string | null;
};

// An official's information page (GET /api/directory/[id]).
export type OfficialInfo = DirectoryOfficial & {
  email: string | null;
  phone: string | null;
  meeting_time_zone: string;
  // SRS-505.2 / 505.3: whether the town's source publishes vote records.
  publishes_vote_records: boolean;
  // The official's votes; empty when the source doesn't publish them.
  votes: OfficialVote[];
};

// SRS-505.3: shown in the voting record area when the source doesn't publish vote records.
export const VOTES_NOT_AVAILABLE = 'Not available from this source';
// Shown when the source publishes vote records but none is recorded for this official.
export const NO_VOTES_RECORDED = 'No votes have been recorded for this official yet.';
// Shown in place of a missing title or role.
export const NOT_PROVIDED = 'Not provided by the source';

// SRS-505.1: the official's government role. The role column is the role; when a
// source gave only a title (for example "City Councilor"), that is the role.
export function officialRole(official: Pick<DirectoryOfficial, 'title' | 'role'>): string | null {
  return official.role?.trim() || official.title?.trim() || null;
}

// SRS-504.1: every official, grouped by town (towns and names in A–Z order).
export function groupByTown(officials: DirectoryOfficial[]): { town: string; officials: DirectoryOfficial[] }[] {
  const towns = new Map<string, DirectoryOfficial[]>();
  for (const official of officials) {
    const town = official.town_name ?? 'Other';
    if (!towns.has(town)) towns.set(town, []);
    towns.get(town)!.push(official);
  }
  return [...towns.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([town, list]) => ({ town, officials: [...list].sort((a, b) => a.full_name.localeCompare(b.full_name)) }));
}

// The directory's filters: text matched against name, title or role, plus an
// exact town and governing body ('' means all).
export type DirectoryFilter = { text?: string; town?: string; body?: string };

export function filterOfficials(officials: DirectoryOfficial[], filter: DirectoryFilter | string): DirectoryOfficial[] {
  const { text = '', town = '', body = '' } = typeof filter === 'string' ? { text: filter } : filter;
  const needle = text.trim().toLowerCase();
  return officials.filter(
    (official) =>
      (!town || official.town_name === town) &&
      (!body || official.body_name === body) &&
      (!needle || [official.full_name, official.title, official.role].some((value) => value?.toLowerCase().includes(needle))),
  );
}

// The choices for the Town and Board filters (A–Z, no blanks). Towns include every
// town passed in allTowns, even one with no officials yet. Boards are limited to
// the chosen town when one is chosen.
export function filterOptions(
  officials: DirectoryOfficial[],
  town = '',
  allTowns: string[] = [],
): { towns: string[]; bodies: string[] } {
  const unique = (values: (string | null)[]) =>
    [...new Set(values.filter((value): value is string => Boolean(value)))].sort((a, b) => a.localeCompare(b));
  return {
    towns: unique([...allTowns, ...officials.map((official) => official.town_name)]),
    bodies: unique(officials.filter((official) => !town || official.town_name === town).map((official) => official.body_name)),
  };
}

// Newest meeting first; votes on the same meeting keep agenda-title order.
export function sortVotes(votes: OfficialVote[]): OfficialVote[] {
  return [...votes].sort((a, b) => {
    const at = a.meeting_start_at ? new Date(a.meeting_start_at).getTime() : 0;
    const bt = b.meeting_start_at ? new Date(b.meeting_start_at).getTime() : 0;
    return bt - at || a.agenda_item_title.localeCompare(b.agenda_item_title);
  });
}

// The empty-state text when the filters leave no officials.
export function noOfficialsMessage({ text = '', town = '', body = '' }: DirectoryFilter, townHasOfficials: boolean): {
  title: string;
  detail: string;
} {
  if (town && !townHasOfficials) {
    return {
      title: `No officials found in ${town} yet`,
      detail: `Officials appear here once ${town}'s meeting documents have been processed. Check back soon.`,
    };
  }
  const where = [body, town].filter(Boolean).join(' in ');
  return {
    title: text.trim() ? `No officials match "${text.trim()}"` : 'No officials found',
    detail: where ? `Nobody matches in ${where}. Try another board or clear the filters.` : 'Try a different name, title, or role.',
  };
}

export function formatMeetingStart(iso: string | null, timeZone: string): string | null {
  return iso ? formatDashboardStart(iso, timeZone) : null;
}
