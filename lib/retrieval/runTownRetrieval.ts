import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  ListingWindow,
  MeetingFilesListing,
  MeetingListing,
  MeetingRecordingsListing,
  SourceAgendaItem,
  SourceMeeting,
} from '../sources/types';
import { markUnlistedMeetings } from './markUnlistedMeetings';
import { loadMeetings, retrieveDocuments, type DownloadFile, type RetrieveDocumentsResult } from './retrieveDocuments';
import { retrievalWindow } from './retrievalWindow';
import { saveAgendaItems } from './saveAgendaItems';
import { saveMeetings, type RetrievalTown } from './saveMeetings';
import { saveRecordings } from './saveRecordings';

// The source client's functions, passed in so this file stays source-agnostic.
export interface RetrievalSource {
  fetchMeetings: (sourceAccountId: string, maxPages: number, window?: ListingWindow) => Promise<MeetingListing>;
  fetchMeetingFiles: (
    sourceAccountId: string,
    maxPages: number,
    window?: ListingWindow,
  ) => Promise<MeetingFilesListing>;
  // Called only for a town verified to provide recordings (SRS-220.10). A source
  // without it cannot retrieve recordings: for a verified town that counts as a failed read.
  fetchMeetingRecordings?: (
    sourceAccountId: string,
    maxPages: number,
    window?: ListingWindow,
  ) => Promise<MeetingRecordingsListing>;
  fetchAgendaItems: (sourceAccountId: string, agendaRef: string) => Promise<SourceAgendaItem[]>;
  downloadFile: DownloadFile;
}

// The towns columns a run reads. towns is read only here.
export type RetrievalRunTown = RetrievalTown & {
  source_account_id: string;
  provides_agenda_items?: boolean | null;
  provides_recordings?: boolean | null;
};

export interface RetrievalOptions {
  maxPages: number; // the page bound for both source passes (SRS-220.1)
  now?: () => Date; // the clock for the retrieval window and the check's ended_at, so tests can fix it
}

// What the route turns into its response. error is the response's message.
export type TownRetrievalResult =
  | { ok: true; saved: number; complete: boolean }
  | { ok: false; status: 500 | 502; error: string };

interface CheckRow {
  check_id: number;
  started_at: string;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Unexpected error';
}

// Opens the town's source_checks row (SRS-222.1). started_at is left to the
// database. Returns null when no row was inserted; the reason stays in the
// server log.
async function startCheck(supabase: SupabaseClient, townId: number): Promise<CheckRow | null> {
  try {
    const { data, error } = await supabase
      .from('source_checks')
      .insert({ town_id: townId })
      .select('check_id, started_at')
      .single();

    if (error || !data) {
      console.error(`Source check: town ${townId} could not start: ${error?.message ?? 'no row returned'}`);
      return null;
    }
    return data as CheckRow;
  } catch (error: unknown) {
    console.error(`Source check: town ${townId} could not start: ${errorMessage(error)}`);
    return null;
  }
}

// The database's started_at can carry microseconds; Date.parse gets
// milliseconds only.
function parseTimestamp(value: string): number {
  return Date.parse(value.replace(/(\.\d{3})\d+/, '$1'));
}

// The clock time when it is later than started_at, otherwise started_at
// itself, so ended_at is never earlier than started_at even when the app
// clock trails the database clock.
function endedAt(check: CheckRow, now: () => Date): string {
  const clock = now();
  return clock.getTime() > parseTimestamp(check.started_at) ? clock.toISOString() : check.started_at;
}

// The four collections a check reads, and the result recorded for each (SRS-222.2).
// The names are those source_check_collections accepts.
type Collection = 'Meetings' | 'Documents' | 'Agenda items' | 'Recordings';
type CollectionResult = 'Complete' | 'Failed' | 'Unsupported';

// Inserts one source_check_collections row per collection. It is written before the
// check is closed, so a check never shows as ended without its results. Never
// throws: a failure is logged and the check is still closed.
async function recordCollections(
  supabase: SupabaseClient,
  townId: number,
  check: CheckRow,
  results: Record<Collection, CollectionResult>,
): Promise<void> {
  const rows = (Object.entries(results) as [Collection, CollectionResult][]).map(([collection, result]) => ({
    check_id: check.check_id,
    collection,
    result,
  }));

  try {
    const { error } = await supabase.from('source_check_collections').insert(rows);

    if (error) {
      console.error(`Source check: town ${townId} check ${check.check_id} results could not be saved: ${error.message}`);
    }
  } catch (error: unknown) {
    console.error(`Source check: town ${townId} check ${check.check_id} results could not be saved: ${errorMessage(error)}`);
  }
}

// Closes the check row with ended_at and changes_found in one update. Never
// throws: a failure is logged and the row stays open, with both still null.
async function endCheck(
  supabase: SupabaseClient,
  townId: number,
  check: CheckRow,
  changesFound: boolean,
  now: () => Date,
): Promise<void> {
  try {
    const { error } = await supabase
      .from('source_checks')
      .update({ ended_at: endedAt(check, now), changes_found: changesFound })
      .eq('check_id', check.check_id);

    if (error) {
      console.error(`Source check: town ${townId} check ${check.check_id} could not end: ${error.message}`);
    }
  } catch (error: unknown) {
    console.error(`Source check: town ${townId} check ${check.check_id} could not end: ${errorMessage(error)}`);
  }
}

// Lists and stores the agenda items of each listed meeting that has an agenda
// (SRS-220.9), one meeting at a time. A meeting with no agenda gets no
// request. A failed listing or save is logged and the pass moves on: a failed
// listing is never "no agenda items", and nothing here stops the run.
// Returns how many meetings' agenda items were not stored, so the run knows
// whether every read succeeded.
async function retrieveAgendaItems(
  supabase: SupabaseClient,
  town: RetrievalRunTown,
  meetings: SourceMeeting[],
  fetchAgendaItems: RetrievalSource['fetchAgendaItems'],
): Promise<number> {
  // The first listing of a meeting wins.
  const agendaRefs = new Map<string, string>();
  for (const meeting of meetings) {
    if (meeting.agendaRef && !agendaRefs.has(meeting.sourceMeetingId)) {
      agendaRefs.set(meeting.sourceMeetingId, meeting.agendaRef);
    }
  }
  if (agendaRefs.size === 0) {
    return 0;
  }

  let meetingRows: Awaited<ReturnType<typeof loadMeetings>>;
  try {
    meetingRows = await loadMeetings(supabase, town.town_id, [...agendaRefs.keys()]);
  } catch (error: unknown) {
    console.error(`Agenda retrieval: town ${town.town_id} meeting lookup failed: ${errorMessage(error)}`);
    return agendaRefs.size;
  }

  let stored = 0;
  let failed = 0;
  for (const [sourceMeetingId, agendaRef] of agendaRefs) {
    const meeting = meetingRows.get(sourceMeetingId);
    if (!meeting) {
      failed += 1;
      console.error(`Agenda retrieval: town ${town.town_id} meeting ${sourceMeetingId} has no meetings row, skipped`);
      continue;
    }

    let step = 'listing';
    try {
      const items = await fetchAgendaItems(town.source_account_id, agendaRef);
      step = 'save';
      stored += await saveAgendaItems(supabase, meeting.meeting_id, items);
    } catch (error: unknown) {
      failed += 1;
      console.error(
        `Agenda retrieval: town ${town.town_id} meeting ${sourceMeetingId} failed at ${step}: ${errorMessage(error)}`,
      );
    }
  }

  console.log(
    `Agenda retrieval: town ${town.town_id} stored ${stored} items for ${agendaRefs.size} meetings, failed ${failed}`,
  );
  return failed;
}

// Lists and stores each listed meeting's recording links (SRS-220.10). Only called
// for a town verified to provide recordings, so any other town makes no recording
// request. A failed listing, meeting lookup or save is logged and the pass moves on:
// a failed listing is never "no recordings", and nothing here stops the run. Returns
// how many links were newly stored, how many reads or saves failed, and whether the
// listing was complete, so the run knows whether every read succeeded.
async function retrieveRecordings(
  supabase: SupabaseClient,
  town: RetrievalRunTown,
  source: RetrievalSource,
  maxPages: number,
  window: ListingWindow,
): Promise<{ stored: number; failed: number; complete: boolean }> {
  if (!source.fetchMeetingRecordings) {
    console.error(`Recording retrieval: town ${town.town_id} source has no recording listing`);
    return { stored: 0, failed: 1, complete: false };
  }

  let listing: MeetingRecordingsListing;
  try {
    listing = await source.fetchMeetingRecordings(town.source_account_id, maxPages, window);
  } catch (error: unknown) {
    console.error(`Recording retrieval: town ${town.town_id} listing failed: ${errorMessage(error)}`);
    return { stored: 0, failed: 1, complete: false };
  }

  logIncomplete(town.town_id, 'recording', listing, maxPages);

  // A meeting with no link gets no lookup and no write.
  const withRecordings = [...listing.recordingsByMeeting].filter(([, recordings]) => recordings.length > 0);
  if (withRecordings.length === 0) {
    return { stored: 0, failed: 0, complete: listing.complete };
  }

  let meetingRows: Awaited<ReturnType<typeof loadMeetings>>;
  try {
    meetingRows = await loadMeetings(supabase, town.town_id, withRecordings.map(([sourceMeetingId]) => sourceMeetingId));
  } catch (error: unknown) {
    console.error(`Recording retrieval: town ${town.town_id} meeting lookup failed: ${errorMessage(error)}`);
    return { stored: 0, failed: withRecordings.length, complete: listing.complete };
  }

  let stored = 0;
  let failed = 0;
  for (const [sourceMeetingId, recordings] of withRecordings) {
    const meeting = meetingRows.get(sourceMeetingId);
    if (!meeting) {
      failed += 1;
      console.error(`Recording retrieval: town ${town.town_id} meeting ${sourceMeetingId} has no meetings row, skipped`);
      continue;
    }

    try {
      stored += await saveRecordings(supabase, meeting.meeting_id, recordings);
    } catch (error: unknown) {
      failed += 1;
      console.error(
        `Recording retrieval: town ${town.town_id} meeting ${sourceMeetingId} failed at save: ${errorMessage(error)}`,
      );
    }
  }

  console.log(
    `Recording retrieval: town ${town.town_id} stored ${stored} new links for ${withRecordings.length} meetings, failed ${failed}`,
  );
  return { stored, failed, complete: listing.complete };
}

// Says why a listing is incomplete, in the server log by town and listing only (SRS-222.3).
// A read that stopped at the page bound is told apart from one where a page could not be
// read, because the first means the retrieval window holds more pages than the bound allows.
function logIncomplete(townId: number, label: string, listing: { complete: boolean; pagesRead: number }, maxPages: number): void {
  if (listing.complete) {
    return;
  }
  console.warn(
    listing.pagesRead >= maxPages
      ? `Retrieval: town ${townId} ${label} listing stopped at the page bound (${maxPages} pages) with pages left, recorded as Failed. The retrieval window may be too wide for the bound.`
      : `Retrieval: town ${townId} ${label} listing stopped after ${listing.pagesRead} pages because a page could not be read, recorded as Failed.`,
  );
}

// Compares the town's meetings with their baselines, records each change, and
// advances the baselines (SRS-404.5, SRS-404.6). Called only after a run in
// which every read succeeded; after any failed read the previous baselines
// stay (SRS-404.9). Never throws: a failure is logged and the baselines stay
// as they were, so the next successful check records the change instead.
async function processSuccessfulCheck(supabase: SupabaseClient, townId: number, check: CheckRow): Promise<void> {
  try {
    const { error } = await supabase.rpc('process_successful_check', { p_check_id: check.check_id });

    if (error) {
      console.error(`Baseline update: town ${townId} check ${check.check_id} failed: ${error.message}`);
    }
  } catch (error: unknown) {
    console.error(`Baseline update: town ${townId} check ${check.check_id} failed: ${errorMessage(error)}`);
  }
}

// One retrieval run for one town, the entry point the route calls today and
// a scheduler can call later. It opens the town's check row before the first
// source read, then retrieves the town's meetings and saves them (SRS-220.3),
// then stores each file listed under them as a document (SRS-208.2). Both
// passes list only the same retrieval window around now and read at most the
// page bound. The meetings and files from every page
// read are kept, even when a later page fails, and complete is true only when
// both passes read the whole list (SRS-220.1). However the run ends, each
// collection's result is recorded (SRS-222.2) and then the check row is closed
// (SRS-222.1): Complete when it was read in full, Unsupported when the town does
// not provide it, Failed when any page or file could not be read, when the read
// stopped at the page bound, or when the run ended before it (SRS-222.3).
// changes_found is true only when the run stored at least one new meeting,
// document or recording link and no document failed. When the town's provides_agenda_items
// is true, the saved meetings' agenda items are stored before the file pass
// (SRS-220.9); otherwise no agenda-item request is made. The same holds for
// recordings (SRS-220.10): only when provides_recordings is true are the
// meetings' recording links read and stored, after the agenda items; any other
// town makes no recording request. Only when every listing was complete and no
// agenda listing, recording read or file download failed is the check
// successful (Definition 10); then, after the check row is closed, the
// town's changes are recorded and its baselines advanced (SRS-404.5).
export async function runTownRetrieval(
  supabase: SupabaseClient,
  town: RetrievalRunTown,
  source: RetrievalSource,
  options: RetrievalOptions,
): Promise<TownRetrievalResult> {
  // No check row means nothing is read.
  const check = await startCheck(supabase, town.town_id);
  if (!check) {
    return { ok: false, status: 500, error: 'Retrieval could not start.' };
  }

  const { maxPages, now = () => new Date() } = options;
  // Worked out once, so both passes list the same meetings (SRS-220.1).
  const listingWindow = retrievalWindow(now());
  let newMeetings = 0;
  // Set only when the document pass finished, so any earlier exit leaves
  // changes_found false.
  let documents: RetrieveDocumentsResult | null = null;
  let agendaFailed = 0;
  let recordings = { stored: 0, failed: 0, complete: true };
  // Each collection's result for the check record (SRS-222.2). A collection starts as
  // Failed, "never reached", and is raised to Complete as its read finishes, so any early
  // exit records what was not reached as Failed. One the town does not provide starts as
  // Unsupported and stays that way. A collection counts as Complete only when every page
  // of its window was read (SRS-220.1); one read in part is Failed (SRS-222.3).
  const results: Record<Collection, CollectionResult> = {
    Meetings: 'Failed',
    Documents: 'Failed',
    'Agenda items': town.provides_agenda_items === true ? 'Failed' : 'Unsupported',
    Recordings: town.provides_recordings === true ? 'Failed' : 'Unsupported',
  };
  // Set only when every read succeeded, so any earlier exit keeps the
  // previous baselines (SRS-404.9).
  let successful = false;
  // The source meeting ids the listing returned, for marking the meetings it
  // left out after a successful check (defect #498).
  let listedIds = new Set<string>();

  try {
    // A failed fetch is never "no meetings": any client error stops the run.
    let meetingListing: MeetingListing;
    try {
      meetingListing = await source.fetchMeetings(town.source_account_id, maxPages, listingWindow);
    } catch (error: unknown) {
      return { ok: false, status: 502, error: errorMessage(error) };
    }

    // saveMeetings upserts every listed meeting, so the new ones are the
    // listed ids the town had no row for before the save.
    let saved: number;
    try {
      listedIds = new Set(meetingListing.meetings.map((meeting) => meeting.sourceMeetingId));
      const ids = [...listedIds];
      const existing = await loadMeetings(supabase, town.town_id, ids);
      saved = await saveMeetings(supabase, town, meetingListing.meetings);
      newMeetings = ids.filter((id) => !existing.has(id)).length;
      results.Meetings = meetingListing.complete ? 'Complete' : 'Failed';
    } catch (error: unknown) {
      return { ok: false, status: 500, error: errorMessage(error) };
    }

    // Only a town verified to provide agenda items gets any agenda request.
    if (town.provides_agenda_items === true) {
      agendaFailed = await retrieveAgendaItems(supabase, town, meetingListing.meetings, source.fetchAgendaItems);
      results['Agenda items'] = agendaFailed === 0 ? 'Complete' : 'Failed';
    }

    // Only a town verified to provide recordings gets any recording request.
    if (town.provides_recordings === true) {
      recordings = await retrieveRecordings(supabase, town, source, maxPages, listingWindow);
      results.Recordings = recordings.failed > 0 || !recordings.complete ? 'Failed' : 'Complete';
    }

    // A failed listing is never "no files". Details stay in the server log.
    let fileListing: MeetingFilesListing;
    try {
      fileListing = await source.fetchMeetingFiles(town.source_account_id, maxPages, listingWindow);
    } catch (error: unknown) {
      console.error(`Document retrieval: town ${town.town_id} file listing failed: ${errorMessage(error)}`);
      return { ok: false, status: 502, error: `Saved ${saved} meetings, but listing their documents failed.` };
    }

    logIncomplete(town.town_id, 'meeting', meetingListing, maxPages);
    logIncomplete(town.town_id, 'file', fileListing, maxPages);
    const complete = meetingListing.complete && fileListing.complete && recordings.complete;
    console.log(
      `Meeting retrieval: town ${town.town_id} read ${meetingListing.pagesRead} meeting pages and ${fileListing.pagesRead} file pages, bound ${maxPages}, complete ${complete}`,
    );

    // Per-file failures are logged inside and never stop the run (SRS-208.2).
    try {
      documents = await retrieveDocuments(supabase, town.town_id, fileListing.filesByMeeting, source.downloadFile);
      results.Documents = documents.failed > 0 || !fileListing.complete ? 'Failed' : 'Complete';
    } catch (error: unknown) {
      console.error(`Document retrieval: town ${town.town_id} failed: ${errorMessage(error)}`);
      return { ok: false, status: 500, error: `Saved ${saved} meetings, but retrieving their documents failed.` };
    }

    successful = complete && agendaFailed === 0 && recordings.failed === 0 && documents.failed === 0;
    return { ok: true, saved, complete };
  } finally {
    const changesFound =
      documents !== null && newMeetings + documents.stored + recordings.stored > 0 && documents.failed === 0;
    await recordCollections(supabase, town.town_id, check, results);
    await endCheck(supabase, town.town_id, check, changesFound, now);
    if (successful) {
      // Only a successful check may mark a meeting as no longer listed (SRS-221.3).
      await markUnlistedMeetings(supabase, town.town_id, listedIds, listingWindow, now());
      await processSuccessfulCheck(supabase, town.town_id, check);
    }
  }
}
