import { FileTooLargeError } from './types';
import type {
  DocumentType,
  DownloadOptions,
  ListingWindow,
  MeetingFilesListing,
  MeetingListing,
  MeetingRecordingsListing,
  SourceAgendaItem,
  SourceFile,
  SourceMeeting,
  SourceRecording,
} from './types';

// All CivicClerk specifics live in this file. {code} is the town's
// towns.source_account_id (e.g. Salem is "salemma").
const API_BASE_URL = 'https://{code}.api.civicclerk.com/v1';

// The API does not return a link to the meeting's public page, so it is
// derived from the CivicClerk portal address.
const PORTAL_EVENT_URL = 'https://{code}.portal.civicclerk.com/event/{id}/overview';

// File bytes are streamed by file id. The relative `url` on a published file
// is not used.
const FILE_STREAM_URL = `${API_BASE_URL}/Meetings/GetMeetingFileStream(fileId={id},plainText=false)`;

// The official link to one file's PDF on CivicClerk: what retrieval downloads,
// and what an alert links to (SRS-403.2).
export function civicClerkFileUrl(sourceAccountId: string, sourceFileId: string): string {
  return FILE_STREAM_URL.replace('{code}', sourceAccountId).replace('{id}', encodeURIComponent(sourceFileId));
}

// Each Events page, body included, must arrive within this time, or the page
// counts as failed (SRS-220.1).
const PAGE_TIMEOUT_MS = 15_000;

// A file download, headers and body, must finish within this time, or it
// counts as failed (SRS-208.2).
const DOWNLOAD_TIMEOUT_MS = 120_000;

// CivicClerk file types mapped to documents.document_type. Any other or
// missing type is Other.
const DOCUMENT_TYPES = new Map<string, DocumentType>([
  ['Agenda', 'Agenda'],
  ['Agenda Packet', 'Packet'],
  ['Minutes', 'Minutes'],
]);

interface CivicClerkLocation {
  address1?: string | null;
  address2?: string | null;
  city?: string | null;
  state?: string | null;
  zipCode?: string | null;
}

// Files come only from publishedFiles. The event's agendaFile and
// minutesFile hold no files in the saved Salem sample.
interface CivicClerkPublishedFile {
  fileId?: number | null;
  name?: string | null;
  type?: string | null;
}

interface CivicClerkEvent {
  id?: number | null;
  eventName?: string | null;
  // The town's own notice and description of the meeting. Brookline writes
  // "CANCELLED" here, and in the name, when it cancels a meeting (SRS-221.2).
  eventNotice?: string | null;
  eventDescription?: string | null;
  categoryId?: number | null;
  categoryName?: string | null;
  startDateTime?: string | null;
  eventLocation?: CivicClerkLocation | null;
  publishedFiles?: CivicClerkPublishedFile[] | null;
  // The agenda's id, not the event id. 0 when the meeting has no agenda.
  agendaId?: number | null;
  hasAgenda?: boolean | null;
  // The meeting's media link: one link per event, "" when there is none. The live
  // Brookline listing sets it together with hasMedia, mostly to a recording (SRS-220.10)
  // and sometimes to a Zoom join link (SRS-220.3); the saved Salem sample and Salem's
  // whole live listing leave it empty. Some values carry spaces around the link.
  externalMediaUrl?: string | null;
}

// One entry of a meeting's agenda. Sections and items share this shape, and
// childItems nests entries of the same shape. hasChildItems is not used: it
// can be false even when childItems has entries.
interface CivicClerkAgendaEntry {
  id?: number | null;
  isDeleted?: boolean | null;
  agendaObjectItemName?: string | null; // HTML
  agendaObjectItemDescription?: string | null; // HTML
  childItems?: CivicClerkAgendaEntry[] | null;
}

interface CivicClerkAgenda {
  agendaIsPublish?: boolean | null;
  items?: CivicClerkAgendaEntry[];
}

// title is VARCHAR(1000) in agenda_items.
const MAX_TITLE_LENGTH = 1000;

interface CivicClerkPage {
  value?: CivicClerkEvent[];
  '@odata.nextLink'?: string;
}

// Empty or whitespace-only strings mean "not provided" (SRS-220.4).
function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

// CivicClerk has no cancellation field. Checked against Salem's whole listing (52
// events) and Brookline's newest 1,200 on 2026-12-10: no event field has a name about
// cancellation, and isDeleted, isPublished and isArchived are the same on every event.
// A town that cancels a meeting says so in text: "CANCELED" or "CANCELLED" in the
// event name, notice or description (30 of Brookline's 1,200 events, none of Salem's 52;
// six more Brookline events say postponed or rescheduled).
// So a meeting counts as canceled only when one of those three says the word, as a
// whole word: "cancellation" and "uncanceled" are not it, and neither is "postponed"
// or "rescheduled". A negation just before it ("has not been canceled", "isn't
// canceled") does not count. The agenda's name is not read: it names a file.
const CANCELED_WORD = /\bcancel+ed\b/gi;
const NEGATION_BEFORE = /(?:\bnot|\bnever|\bno longer|n['\u2019]t)\s+(?:\w+\s+){0,2}$/i;

export function isMarkedCanceled(...texts: (string | null | undefined)[]): boolean {
  for (const value of texts) {
    if (typeof value !== 'string') continue;
    for (const match of value.matchAll(CANCELED_WORD)) {
      if (!NEGATION_BEFORE.test(value.slice(Math.max(0, match.index - 40), match.index))) {
        return true;
      }
    }
  }
  return false;
}

function joinLocation(location: CivicClerkLocation | null | undefined): string | null {
  if (!location) {
    return null;
  }

  const stateZip = [text(location.state), text(location.zipCode)].filter(Boolean).join(' ');
  const cityLine = [text(location.city), text(stateZip)].filter(Boolean).join(', ');
  const parts = [text(location.address1), text(location.address2), text(cityLine)].filter(Boolean);

  return parts.length > 0 ? parts.join(', ') : null;
}

function eventId(event: CivicClerkEvent): string {
  if (event.id === null || event.id === undefined) {
    throw new Error('CivicClerk returned a meeting without an id');
  }

  return String(event.id);
}

function portalEventUrl(sourceAccountId: string, sourceMeetingId: string): string {
  return PORTAL_EVENT_URL.replace('{code}', sourceAccountId).replace('{id}', encodeURIComponent(sourceMeetingId));
}

function toSourceMeeting(event: CivicClerkEvent, sourceAccountId: string): SourceMeeting {
  const sourceMeetingId = eventId(event);

  return {
    sourceMeetingId,
    title: text(event.eventName),
    sourceBodyId: event.categoryId === null || event.categoryId === undefined ? null : String(event.categoryId),
    sourceBodyName: text(event.categoryName),
    sourceStartTime: text(event.startDateTime),
    location: joinLocation(event.eventLocation),
    onlineLink: toOnlineLink(event), // SRS-220.3: a join link in the media field, else none (zoomMeetingId is not a link)
    sourceUrl: portalEventUrl(sourceAccountId, sourceMeetingId),
    isCanceled: isMarkedCanceled(event.eventName, event.eventNotice, event.eventDescription),
    agendaRef:
      event.hasAgenda === true && typeof event.agendaId === 'number' && event.agendaId > 0
        ? String(event.agendaId)
        : null,
  };
}

// The largest link meeting_recordings and meetings.online_link store (VARCHAR(2048)).
const MAX_LINK_LENGTH = 2048;

// The media field's value, trimmed, when it is a link the database can store: an
// http(s) address within the columns' length. None when the field is empty. Anything
// else is logged and skipped, so one odd value never fails the whole page.
function storableMediaLink(event: CivicClerkEvent, sourceMeetingId: string): URL | null {
  const value = text(event.externalMediaUrl)?.trim();
  if (!value) {
    return null;
  }

  let link: URL | null = null;
  if (value.length <= MAX_LINK_LENGTH) {
    try {
      const parsed = new URL(value);
      link = /^https?:$/i.test(parsed.protocol) ? parsed : null;
    } catch {
      link = null;
    }
  }

  if (!link) {
    console.warn(`CivicClerk meeting ${sourceMeetingId} has a media value that is not an http(s) link, skipped`);
  }
  return link;
}

function isHostOrSubdomain(hostname: string, domain: string): boolean {
  const host = hostname.toLowerCase();
  return host === domain || host.endsWith(`.${domain}`);
}

// Whether a link joins a live meeting rather than playing a recording (SRS-220.3).
// Brookline puts both in the media field: Zoom and ZoomGov join links use /j/ or /w/,
// their recordings /rec/. Teams and Webex join addresses are counted too.
export function isMeetingJoinLink(link: URL): boolean {
  const path = link.pathname.toLowerCase();
  if (isHostOrSubdomain(link.hostname, 'zoom.us') || isHostOrSubdomain(link.hostname, 'zoomgov.com')) {
    return path.startsWith('/j/') || path.startsWith('/w/');
  }
  if (link.hostname.toLowerCase() === 'teams.microsoft.com') {
    return path.startsWith('/l/meetup-join/');
  }
  if (isHostOrSubdomain(link.hostname, 'webex.com')) {
    return path.startsWith('/meet/') || path.endsWith('/j.php');
  }
  return false;
}

// The meeting's online participation link: the media field when it holds a join
// link (SRS-220.3), or none. Salem's listing leaves the field empty.
function toOnlineLink(event: CivicClerkEvent): string | null {
  const link = storableMediaLink(event, eventId(event));
  return link && isMeetingJoinLink(link) ? text(event.externalMediaUrl)!.trim() : null;
}

// The event's recording link, trimmed, or none (SRS-220.10). A join link in the media
// field is the meeting's online link, not a recording.
function toSourceRecordings(event: CivicClerkEvent, sourceMeetingId: string): SourceRecording[] {
  const link = storableMediaLink(event, sourceMeetingId);
  if (!link || isMeetingJoinLink(link)) {
    return [];
  }

  return [{ recordingUrl: text(event.externalMediaUrl)!.trim() }];
}

function toDocumentType(sourceFileType: string | null): DocumentType {
  return (sourceFileType !== null && DOCUMENT_TYPES.get(sourceFileType)) || 'Other';
}

function toSourceFile(file: CivicClerkPublishedFile, sourceMeetingId: string, sourceAccountId: string): SourceFile {
  if (file.fileId === null || file.fileId === undefined) {
    throw new Error(`CivicClerk returned a file without an id under meeting ${sourceMeetingId}`);
  }

  const sourceFileId = String(file.fileId);
  const fileName = text(file.name);
  if (fileName === null) {
    throw new Error(`CivicClerk returned file ${sourceFileId} without a name under meeting ${sourceMeetingId}`);
  }

  const sourceFileType = text(file.type);

  return {
    sourceFileId,
    fileName,
    sourceFileType,
    documentType: toDocumentType(sourceFileType),
    downloadUrl: civicClerkFileUrl(sourceAccountId, sourceFileId),
    sourcePageUrl: portalEventUrl(sourceAccountId, sourceMeetingId), // no per-file page; the meeting's page for now
    sizeBytes: null, // CivicClerk sends no file size
  };
}

// Fetches one page of events. Throws on a failed request, a timeout and a
// page without a meeting list.
async function fetchEventPage(url: string): Promise<{ events: CivicClerkEvent[]; nextLink: string | undefined }> {
  // The same signal also covers reading the body, so a hung page fails.
  const signal = AbortSignal.timeout(PAGE_TIMEOUT_MS);

  let response: Response;
  try {
    response = await fetch(url, { headers: { Accept: 'application/json' }, signal });
  } catch (error) {
    throw new Error(`CivicClerk could not be reached: ${(error as Error).message}`);
  }

  if (!response.ok) {
    throw new Error(`CivicClerk request failed with status ${response.status}: ${url}`);
  }

  const page = (await response.json()) as CivicClerkPage;
  if (!Array.isArray(page.value)) {
    throw new Error(`CivicClerk returned a page without a meeting list: ${url}`);
  }

  return { events: page.value, nextLink: page['@odata.nextLink'] };
}

// Reads the source's events newest first, following @odata.nextLink, for at
// most maxPages pages (SRS-220.1). Each page is converted before the next one
// is fetched, and a page counts only if every event on it converted. complete
// is true only when a page with no next link is read within the bound. Pages
// left at the bound give false, with no read past it. A failed first page
// throws, since nothing was read. A later failed page or timeout is logged
// and ends the read with complete false, keeping the pages before it. With a
// window, the first request also filters startDateTime to the window, and the
// next link (which keeps the filter) is followed as given.
async function readEventPages<T>(
  sourceAccountId: string,
  maxPages: number,
  convert: (event: CivicClerkEvent) => T,
  window?: ListingWindow,
): Promise<{ items: T[]; complete: boolean; pagesRead: number }> {
  if (!/^[a-z0-9-]+$/i.test(sourceAccountId)) {
    throw new Error(`Invalid CivicClerk account id: "${sourceAccountId}"`);
  }

  // A bad bound is never "no bound".
  if (!Number.isSafeInteger(maxPages) || maxPages < 1) {
    throw new Error(`Invalid page bound: ${maxPages}`);
  }

  const baseUrl = API_BASE_URL.replace('{code}', sourceAccountId);
  const apiHost = new URL(baseUrl).host;
  const visited = new Set<string>();
  const items: T[] = [];
  let pagesRead = 0;
  const filter = window
    ? `$filter=${encodeURIComponent(`startDateTime ge ${window.from} and startDateTime le ${window.to}`)}&`
    : '';
  let nextUrl: string | undefined = `${baseUrl}/Events?${filter}$orderby=startDateTime desc`;

  while (nextUrl) {
    if (pagesRead === maxPages) {
      return { items, complete: false, pagesRead };
    }

    try {
      if (visited.has(nextUrl)) {
        throw new Error(`CivicClerk returned the same page link twice: ${nextUrl}`);
      }
      visited.add(nextUrl);

      if (new URL(nextUrl).host !== apiHost) {
        throw new Error(`CivicClerk next page link points to another host: ${nextUrl}`);
      }

      const page = await fetchEventPage(nextUrl);
      items.push(...page.events.map(convert));
      nextUrl = page.nextLink;
    } catch (error) {
      if (pagesRead === 0) {
        throw error;
      }
      console.error(`CivicClerk listing stopped after ${pagesRead} pages: ${(error as Error).message}`);
      return { items, complete: false, pagesRead };
    }

    pagesRead += 1;
  }

  return { items, complete: true, pagesRead };
}

// Returns the meetings on the first maxPages pages the source lists, newest
// first, and whether the whole list was read (SRS-220.1). Nothing is filtered
// out (SRS-220.2, SRS-220.8). With a window, only meetings in it are listed.
// Throws when the first page fails: a failed fetch is never "no meetings".
export async function fetchMeetings(
  sourceAccountId: string,
  maxPages: number,
  window?: ListingWindow,
): Promise<MeetingListing> {
  const { items, complete, pagesRead } = await readEventPages(
    sourceAccountId,
    maxPages,
    (event) => toSourceMeeting(event, sourceAccountId),
    window,
  );

  return { meetings: items, complete, pagesRead };
}

// Returns the files each meeting lists, keyed by source meeting id, read from
// the same pages and with the same bound as fetchMeetings (SRS-208.2,
// SRS-220.1), and whether the whole list was read. A meeting with no files
// maps to an empty list. Nothing is filtered out. A meeting without a file
// list or a file without an id or name fails its page. Throws when the first
// page fails: a failed listing is never "no files". With a window, only
// meetings in it are listed.
export async function fetchMeetingFiles(
  sourceAccountId: string,
  maxPages: number,
  window?: ListingWindow,
): Promise<MeetingFilesListing> {
  const { items, complete, pagesRead } = await readEventPages(
    sourceAccountId,
    maxPages,
    (event): [string, SourceFile[]] => {
      const sourceMeetingId = eventId(event);
      if (!Array.isArray(event.publishedFiles)) {
        throw new Error(`CivicClerk returned meeting ${sourceMeetingId} without a file list`);
      }

      return [sourceMeetingId, event.publishedFiles.map((file) => toSourceFile(file, sourceMeetingId, sourceAccountId))];
    },
    window,
  );

  return { filesByMeeting: new Map(items), complete, pagesRead };
}

// Returns the recording link each meeting lists, keyed by source meeting id, read
// from the same pages and with the same bound as fetchMeetings (SRS-220.10,
// SRS-220.1), and whether the whole list was read. A meeting with no recording maps
// to an empty list. Called only for a town verified to provide recordings. Throws
// when the first page fails: a failed listing is never "no recordings". With a
// window, only meetings in it are listed.
export async function fetchMeetingRecordings(
  sourceAccountId: string,
  maxPages: number,
  window?: ListingWindow,
): Promise<MeetingRecordingsListing> {
  const { items, complete, pagesRead } = await readEventPages(
    sourceAccountId,
    maxPages,
    (event): [string, SourceRecording[]] => {
      const sourceMeetingId = eventId(event);
      return [sourceMeetingId, toSourceRecordings(event, sourceMeetingId)];
    },
    window,
  );

  return { recordingsByMeeting: new Map(items), complete, pagesRead };
}

const NAMED_ENTITIES = new Map<string, string>([
  ['nbsp', ' '],
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
]);

function decodeEntity(entity: string, name: string): string {
  if (name.startsWith('#')) {
    const codePoint = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    return Number.isSafeInteger(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff
      ? String.fromCodePoint(codePoint)
      : entity;
  }
  return NAMED_ENTITIES.get(name.toLowerCase()) ?? entity;
}

// Turns an agenda HTML string into plain text: line-ending tags become
// newlines, table cell ends become spaces, every other tag is dropped, the
// common entities are decoded, and each line is trimmed with empty lines
// dropped. Returns '' when nothing is left.
function htmlToText(html: unknown): string {
  if (typeof html !== 'string') {
    return '';
  }

  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|tr|li|h[1-6])\s*>/gi, '\n')
    .replace(/<\/(?:td|th)\s*>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&(nbsp|amp|lt|gt|quot|#39|#\d+|#x[0-9a-f]+);/gi, decodeEntity)
    .replace(/ /g, ' ')
    .split(/\r\n|\r|\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .join('\n');
}

// Flattens the agenda depth first in array order: an entry, then its
// childItems. Deleted entries, entries with no title and repeated ids are
// skipped; skips are logged by id only. sortOrder is the position among the
// kept entries, starting at 1.
function toSourceAgendaItems(entries: CivicClerkAgendaEntry[], agendaRef: string): SourceAgendaItem[] {
  const items: SourceAgendaItem[] = [];
  const seen = new Set<string>();

  const visit = (list: CivicClerkAgendaEntry[]) => {
    for (const entry of list) {
      if (entry.id === null || entry.id === undefined) {
        throw new Error(`CivicClerk returned an agenda entry without an id in agenda ${agendaRef}`);
      }
      const sourceItemId = String(entry.id);

      if (entry.isDeleted === true) {
        // A deleted entry is skipped, but its children are still read.
      } else if (seen.has(sourceItemId)) {
        console.error(`CivicClerk agenda ${agendaRef} repeats item ${sourceItemId}, kept the first`);
      } else {
        seen.add(sourceItemId);
        const name = htmlToText(entry.agendaObjectItemName);
        const description = htmlToText(entry.agendaObjectItemDescription);
        const title = Array.from(name.split('\n')[0]).slice(0, MAX_TITLE_LENGTH).join('');

        if (title === '') {
          console.error(`CivicClerk agenda ${agendaRef} item ${sourceItemId} has no title, skipped`);
        } else {
          const itemText = [name, description].filter((part) => part !== '').join('\n\n');
          items.push({ sourceItemId, sortOrder: items.length + 1, title, itemText: itemText === '' ? null : itemText });
        }
      }

      if (Array.isArray(entry.childItems)) {
        visit(entry.childItems);
      }
    }
  };

  visit(entries);
  return items;
}

// Returns the agenda items of one meeting's agenda, in agenda order, with one
// request (SRS-220.9). agendaRef is the meeting's SourceMeeting.agendaRef. An
// agenda that is not published has no public items and gives an empty list.
// Throws on a failed request, a timeout, a body that is not JSON, and a body
// without an item list: a failed listing is never "no agenda items".
export async function fetchAgendaItems(sourceAccountId: string, agendaRef: string): Promise<SourceAgendaItem[]> {
  if (!/^[a-z0-9-]+$/i.test(sourceAccountId)) {
    throw new Error(`Invalid CivicClerk account id: "${sourceAccountId}"`);
  }
  if (!/^\d+$/.test(agendaRef)) {
    throw new Error(`Invalid CivicClerk agenda id: "${agendaRef}"`);
  }

  const url = `${API_BASE_URL.replace('{code}', sourceAccountId)}/Meetings/${agendaRef}`;
  // The same signal also covers reading the body.
  const signal = AbortSignal.timeout(PAGE_TIMEOUT_MS);

  let response: Response;
  try {
    response = await fetch(url, { headers: { Accept: 'application/json' }, signal });
  } catch (error) {
    throw new Error(`CivicClerk could not be reached: ${(error as Error).message}`);
  }

  if (!response.ok) {
    throw new Error(`CivicClerk agenda request failed with status ${response.status}: ${url}`);
  }

  let agenda: CivicClerkAgenda;
  try {
    agenda = (await response.json()) as CivicClerkAgenda;
  } catch (error) {
    throw new Error(`CivicClerk returned agenda ${agendaRef} that is not JSON: ${(error as Error).message}`);
  }

  if (agenda === null || typeof agenda !== 'object' || !Array.isArray(agenda.items)) {
    throw new Error(`CivicClerk returned agenda ${agendaRef} without an item list`);
  }

  if (agenda.agendaIsPublish !== true) {
    return [];
  }

  return toSourceAgendaItems(agenda.items, agendaRef);
}

// Reads a body with no declared size, chunk by chunk, and stops as soon as
// the total passes maxBytes: the read is cancelled and FileTooLargeError is
// thrown, so no more than about maxBytes is ever held.
async function readBodyWithLimit(response: Response, maxBytes: number): Promise<Uint8Array> {
  if (!response.body) {
    return new Uint8Array(0);
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }

    total += value.length;
    if (total > maxBytes) {
      reader.cancel().catch(() => {});
      throw new FileTooLargeError(null, maxBytes);
    }
    chunks.push(value);
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

// Downloads one file's bytes and returns them with the MIME type the source
// sent (SRS-208.2). The whole body is read before anything is returned, so a
// partial file is never kept. Throws on a failed request, a download that
// takes longer than the time limit, an empty body, a missing Content-Type,
// and a body that does not match Content-Length. With maxBytes, a file whose
// Content-Length is larger is never read, and a file with no Content-Length
// is read only until it passes the limit; both throw FileTooLargeError.
export async function downloadFile(
  file: SourceFile,
  options: DownloadOptions = {},
): Promise<{ bytes: Uint8Array; mimeType: string }> {
  const { maxBytes } = options;

  // The same signal also covers reading the body, so a hung download fails.
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new Error(`download took longer than ${DOWNLOAD_TIMEOUT_MS / 1000} s`)),
    DOWNLOAD_TIMEOUT_MS,
  );

  try {
    let response: Response;
    try {
      response = await fetch(file.downloadUrl, { signal: controller.signal });
    } catch (error) {
      throw new Error(`CivicClerk could not be reached for file ${file.sourceFileId}: ${(error as Error).message}`);
    }

    if (!response.ok) {
      throw new Error(`CivicClerk file ${file.sourceFileId} download failed with status ${response.status}`);
    }

    const mimeType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    if (!mimeType) {
      throw new Error(`CivicClerk returned file ${file.sourceFileId} without a Content-Type`);
    }

    const contentLength = response.headers.get('content-length');
    if (maxBytes !== undefined && contentLength !== null && Number(contentLength) > maxBytes) {
      response.body?.cancel().catch(() => {});
      throw new FileTooLargeError(Number(contentLength), maxBytes);
    }
    if (contentLength !== null && Number.isFinite(Number(contentLength))) {
      options.onDeclaredSize?.(Number(contentLength));
    }

    let bytes: Uint8Array;
    try {
      bytes =
        maxBytes !== undefined && contentLength === null
          ? await readBodyWithLimit(response, maxBytes)
          : new Uint8Array(await response.arrayBuffer());
    } catch (error) {
      if (error instanceof FileTooLargeError) {
        throw error;
      }
      throw new Error(`CivicClerk file ${file.sourceFileId} download did not finish: ${(error as Error).message}`);
    }

    if (bytes.length === 0) {
      throw new Error(`CivicClerk returned file ${file.sourceFileId} with an empty body`);
    }

    // A compressed response's Content-Length is not the body length.
    if (contentLength !== null && !response.headers.has('content-encoding') && Number(contentLength) !== bytes.length) {
      throw new Error(
        `CivicClerk file ${file.sourceFileId} is ${bytes.length} bytes but Content-Length is ${contentLength}`,
      );
    }

    return { bytes, mimeType };
  } finally {
    clearTimeout(timer);
  }
}
