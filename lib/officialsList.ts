// SRS-311.1, AO, View officials list.
// "The system shall display the officials found by the signed-in user's saved
//  extractions who have an email address or telephone number, each listed once
//  with the documents they were found in."
//
// Built from the user's own completed extractions (extracted_officials):
//   - the same name (ignoring letter case and extra spaces) in the same town is
//     one entry, as in SRS-311.2;
//   - the most recent extraction's details win, and a detail it didn't find keeps
//     the earlier value;
//   - only people with an email address or telephone number are listed;
//   - each entry lists every document it was found in.
import { mergeDetails, nameKey } from './extraction/sharedOfficials';
import { searchTerms, termScore } from './search';

export type OfficialSource = { extraction_id: number; document_id: number | null; title: string };

export type MyOfficial = {
  key: string;
  // The town of the documents the official was found in; its name is added by the API.
  town_id: number | null;
  town_name?: string;
  full_name: string;
  title: string | null;
  role: string | null;
  email: string | null;
  phone: string | null;
  sources: OfficialSource[];
};

// One completed extraction as GET /api/officials reads it.
export type ExtractionWithOfficials = {
  extraction_id: number;
  completed_at: string | null;
  document_id: number | null;
  source_document_title: string;
  document: { town_id: number } | null;
  officials: { full_name: string; title: string | null; role: string | null; email: string | null; phone: string | null }[] | null;
};

export function buildOfficialsList(extractions: ExtractionWithOfficials[]): MyOfficial[] {
  const byPerson = new Map<string, MyOfficial>();
  const oldestFirst = [...extractions].sort((a, b) => (a.completed_at ?? '').localeCompare(b.completed_at ?? ''));

  for (const extraction of oldestFirst) {
    const source: OfficialSource = {
      extraction_id: extraction.extraction_id,
      document_id: extraction.document_id,
      title: extraction.source_document_title,
    };

    for (const found of extraction.officials ?? []) {
      const key = `${extraction.document?.town_id ?? 'none'}|${nameKey(found.full_name)}`;
      const existing = byPerson.get(key);
      if (!existing) {
        byPerson.set(key, {
          key, town_id: extraction.document?.town_id ?? null, full_name: found.full_name, title: found.title, role: found.role, email: found.email, phone: found.phone, sources: [source],
        });
        continue;
      }
      Object.assign(existing, mergeDetails({ official_id: 0, ...existing }, found));
      const sameDocument = (s: OfficialSource) =>
        source.document_id !== null ? s.document_id === source.document_id : s.title === source.title;
      if (!existing.sources.some(sameDocument)) existing.sources.push(source);
    }
  }

  return [...byPerson.values()]
    .filter((official) => official.email || official.phone)
    .sort((a, b) => a.full_name.localeCompare(b.full_name));
}

// Task 311.1-8 — the list split by city, cities in alphabetical order. Officials whose
// town isn't known come last, under "Other".
export type TownGroup = { town_id: number | null; town_name: string; officials: MyOfficial[] };

export function groupByTown(officials: MyOfficial[]): TownGroup[] {
  const groups = new Map<string, TownGroup>();
  for (const official of officials) {
    const id = official.town_id;
    const key = id === null ? "none" : String(id);
    let group = groups.get(key);
    if (!group) {
      group = { town_id: id, town_name: official.town_name ?? "Other", officials: [] };
      groups.set(key, group);
    }
    group.officials.push(official);
  }
  return [...groups.values()].sort((a, b) =>
    a.town_id === null ? 1 : b.town_id === null ? -1 : a.town_name.localeCompare(b.town_name),
  );
}

// SRS-309.1, AO, Contact search — the officials whose name, title, or role
// contains the search text, ignoring letter case. Uses the site search's rules
// (searchTerms in lib/search.ts, SRS-506): the text is split into words, common
// words such as "the" are dropped, and "Mayor's" searches for "mayor". An
// official matches when every word appears in their name, title, or role, in any
// order. Email, phone, and town are not searched. An empty search lists them all.
export function searchContacts<T extends Pick<MyOfficial, 'full_name' | 'title' | 'role'>>(officials: T[], query: string): T[] {
  const terms = searchTerms(query);
  if (!terms) return officials;
  return officials.filter((o) => termScore([o.full_name, o.title, o.role], terms) === terms.length);
}

// SRS-309.2, AO, Contact search no results — shown when a submitted contact
// search matches nobody.
export const NO_CONTACTS_MATCH_MESSAGE = 'No contacts match your search.';

// SRS-309.4, AO, Open search result — the page of the extraction a contact was
// found in. The list reads extractions oldest first, so an official's last
// source is the most recent extraction, which also gave the details shown.
export function extractionHref(source: Pick<OfficialSource, 'extraction_id'>): string {
  return `/extractions/${source.extraction_id}`;
}

export function contactExtractionHref(official: Pick<MyOfficial, 'sources'>): string | null {
  const latest = official.sources[official.sources.length - 1];
  return latest ? extractionHref(latest) : null;
}
