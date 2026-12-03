// Shared constants for the Officials & Contact Extractions area (AO).

// SRS-301.6 — exact wording required by the SRS.
export const UNSUPPORTED_FORMAT_MESSAGE = "This file can't be extracted. Only PDF documents are supported.";

// SRS-301.7 — exact wording when the user has reached the daily extraction limit.
export const DAILY_LIMIT_MESSAGE = "You've reached today's extraction limit. Please try again tomorrow.";

// SRS-303.2 — where the source link on an extraction result goes: the source
// document's detail page (SRS-203.1). null when the extraction has no source
// document any more (documents.document_id was removed), so nothing is linked.
export function sourceDocumentHref(extraction: { document_id: number | null }): string | null {
  return extraction.document_id === null ? null : `/documents/${extraction.document_id}`;
}

// SRS-303.3 — shown when the user selects the source link of an extraction whose
// source document was removed from Civic Radar (document_id is null).
export const SOURCE_UNAVAILABLE_MESSAGE = 'The source document is no longer available.';

// SRS-310.2 — returned (with HTTP 403) when the signed-in user doesn't own the extraction.
export const ACCESS_DENIED_MESSAGE = "You don't have access to this extraction.";

// SRS-306.3 — shown when the same document is already Queued or Processing.
export const ALREADY_IN_PROGRESS_MESSAGE = 'An extraction for this document is already in progress.';

// SRS-306.1 — the four statuses an extraction can have, in the order they happen.
// Matches the CHECK constraint on extractions.status in supabase/schema.sql.
export const EXTRACTION_STATUSES = ['Queued', 'Processing', 'Completed', 'Failed'] as const;

export type ExtractionStatus = (typeof EXTRACTION_STATUSES)[number];

// SRS-306.2 — statuses that mean the extraction is still running.
export function isInProgress(status: ExtractionStatus): boolean {
  return status === 'Queued' || status === 'Processing';
}

export type Extraction = {
  extraction_id: number;
  user_id: string;
  document_id: number | null;
  source_document_title: string;
  status: ExtractionStatus;
  requested_at: string;
  completed_at: string | null;
};

// Badge colors for each status, shared by the request list and the extraction page.
export const STATUS_STYLES: Record<ExtractionStatus, string> = {
  Queued: 'border-warning-vivid/40 bg-warning-vivid/10 text-warning-soft',
  Processing: 'border-info-vivid/40 bg-info-vivid/10 text-info-soft',
  Completed: 'border-accent-vivid/40 bg-accent-vivid/10 text-accent-soft',
  Failed: 'border-danger-vivid/40 bg-danger-vivid/10 text-danger-soft',
};

// SRS-304.1 — one entry on the Saved Extractions page (GET /api/extractions?saved=1),
// with how many officials it found (Task 304.1-5).
export type SavedExtraction = Extraction & { officials_found: number };

// Task 304.1-5 — "1 official found" / "3 officials found" / "No officials found".
export function officialsFoundLabel(count: number): string {
  if (count === 0) return 'No officials found';
  return `${count} ${count === 1 ? 'official' : 'officials'} found`;
}

// Task 304.1-5 — saved extractions whose source document title contains the search
// text, ignoring letter case. An empty search shows them all.
export function filterSavedExtractions<T extends { source_document_title: string }>(list: T[], search: string): T[] {
  const text = search.trim().toLowerCase();
  return text ? list.filter((e) => e.source_document_title.toLowerCase().includes(text)) : list;
}

// SRS-305.2 — the deletion confirmation names the extraction's source document.
export function deletionConfirmationMessage(sourceDocumentTitle: string): string {
  return `Delete your extraction of "${sourceDocumentTitle}"?`;
}

// SRS-305.3 — the Escape key cancels the deletion confirmation, like Cancel.
export function isDeletionCancelKey(key: string): boolean {
  return key === 'Escape';
}

// SRS-305.5 — shown on the Saved tab once the server confirms a deletion.
export const DELETION_SUCCESS_MESSAGE = 'Extraction deleted.';

// SRS-305.6 — shown on the Saved tab when a confirmed deletion fails. The
// extraction stays in the list.
export const DELETION_FAILURE_MESSAGE = 'The extraction could not be deleted. Please try again.';

// SRS-304.1 — when an extraction was performed: when it finished, or when it was
// requested if it hasn't finished.
export function extractionDate(extraction: { requested_at: string; completed_at: string | null }): string {
  return extraction.completed_at ?? extraction.requested_at;
}

// MM/DD/YYYY h:mm AM, the date format used throughout the SRS.
export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  const date = d.toLocaleDateString('en-US', { month: '2-digit', day: '2-digit', year: 'numeric' });
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return `${date} ${time}`;
}

// SRS-302.1 — one official found by an extraction. null means the document
// didn't give that detail; the page shows NOT_FOUND_LABEL in its place.
export type ExtractedOfficial = {
  extracted_official_id: number;
  full_name: string;
  title: string | null;
  role: string | null;
  email: string | null;
  phone: string | null;
};

// SRS-302.1 — the five fields, in display order, each shown next to its name.
export const OFFICIAL_FIELDS = [
  { key: 'full_name', label: 'Name' },
  { key: 'title', label: 'Title' },
  { key: 'role', label: 'Role' },
  { key: 'email', label: 'Email address' },
  { key: 'phone', label: 'Telephone number' },
] as const;

export const NOT_FOUND_LABEL = 'Not found';

// SRS-302.4 — exact wording when a completed extraction found nobody.
export const NO_OFFICIALS_MESSAGE = 'No officials could be extracted from this document.';

// The causes an extraction can fail with (extractions.failure_cause CHECK constraint).
export type FailureCause = 'Unreadable file' | 'File too large' | 'Missing source file' | 'Other';

// One extraction as returned by GET /api/extractions/[id].
export type ExtractionDetail = Extraction & {
  failure_cause: FailureCause | null;
  // SRS-307.2 / SRS-307.3: for a Failed extraction, the cause in plain words, or
  // "Something went wrong. Please try again." when it is not a known one. Null
  // for an extraction that did not fail.
  failure_message: string | null;
};

// SRS-307.2 — the known causes, in plain words. No error codes or technical details.
// 'Other' is not a known cause (SRS-307.3), so it has no message here.
export const FAILURE_CAUSE_MESSAGES: Record<Exclude<FailureCause, 'Other'>, string> = {
  'Unreadable file': 'The file could not be read.',
  'File too large': 'The file is larger than the 25 MB size limit.',
  'Missing source file': 'The source file could not be found.',
};

export function failureCauseMessage(cause: string | null): string | null {
  return cause && cause in FAILURE_CAUSE_MESSAGES ? FAILURE_CAUSE_MESSAGES[cause as keyof typeof FAILURE_CAUSE_MESSAGES] : null;
}

// SRS-307.3 — a failure whose cause is not one of the known causes (for example
// 'Other', or no cause recorded) shows this instead.
export const UNKNOWN_FAILURE_MESSAGE = 'Something went wrong. Please try again.';

// The message shown under a failed extraction: the known cause (SRS-307.2), or
// the unknown-cause message (SRS-307.3).
export function failedExtractionMessage(cause: string | null): string {
  return failureCauseMessage(cause) ?? UNKNOWN_FAILURE_MESSAGE;
}

// GET /api/extractions/[id] response: officials is filled once the extraction is Completed.
export type ExtractionDetailResponse = {
  extraction: ExtractionDetail;
  officials: ExtractedOfficial[];
};

export type ExtractableDocument = {
  document_id: number;
  title: string;
  document_type: 'Agenda' | 'Minutes' | 'Packet' | 'Other';
  mime_type: string;
  retrieved_at: string;
  // The meeting the document belongs to, for grouping on the extraction page.
  meeting: { meeting_id: number; title: string; start_at: string } | null;
  // The stored file's size, shown in the list so long packets stand out.
  file_size_bytes?: number;
  // The document's town, shown with its meeting and used by the town tabs.
  town_id: number;
  town_name?: string;
};

// Fix: readable document names. Towns upload files with names like "Agenda V2" or
// "10.28.26 SC Packet"; these name a document by what it is instead.
const DOCUMENT_TYPE_LABELS: Record<string, string> = { Agenda: 'Agenda', Packet: 'Agenda packet', Minutes: 'Minutes', Other: 'Document' };

// Fix: when a town posts a corrected document it marks the title "AMENDED"
// (or "REVISED", "UPDATED") and keeps the original too. Within one meeting and
// one document type, the marked one is the latest and the others are earlier
// versions. Nothing is guessed when no title in the group is marked.
const AMENDED = /\b(amended|revised|updated)\b/i;

export function isAmendedTitle(title: string): boolean {
  return AMENDED.test(title);
}

export type VersionLabel = 'latest' | 'earlier';

export function versionLabels(
  documents: { document_id: number; title: string; document_type: string; meeting: { meeting_id: number } | null }[],
): Map<number, VersionLabel> {
  const groups = new Map<string, typeof documents>();
  for (const doc of documents) {
    if (!doc.meeting) continue;
    const key = `${doc.meeting.meeting_id}|${doc.document_type}`;
    groups.set(key, [...(groups.get(key) ?? []), doc]);
  }
  const labels = new Map<number, VersionLabel>();
  for (const group of groups.values()) {
    const amended = group.filter((d) => isAmendedTitle(d.title));
    if (amended.length === 0 || amended.length === group.length) continue;
    for (const doc of group) labels.set(doc.document_id, isAmendedTitle(doc.title) ? 'latest' : 'earlier');
  }
  return labels;
}

// Fix: in the extraction list the meeting heading already shows the date, so a
// date inside a document or meeting name is only repeated. These remove it:
// "Monday October 19, 2026", "October 22, 2026", "10.28.26", "10/27/2026",
// "2026 10 21", "2026-10-21". A name that would be left empty is kept as is.
const MONTHS = 'January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec';
const DATE_PATTERNS = [
  new RegExp(`\\b(?:(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),?\\s+)?(?:${MONTHS})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{4}\\b`, 'gi'),
  /\b\d{1,2}[./-]\d{1,2}[./-](?:\d{4}|\d{2})\b/g,
  /\b\d{4}[ .-]\d{1,2}[ .-]\d{1,2}\b/g,
];

export function withoutDates(name: string): string {
  let out = name;
  for (const pattern of DATE_PATTERNS) out = out.replace(pattern, ' ');
  out = out
    .replace(/\s{2,}/g, ' ')
    .replace(/\s*,\s*(?=[–—-]\s)/g, ' ') // "Meeting, - Rev 2" -> "Meeting - Rev 2"
    .replace(/\s+,/g, ',') // "Packet II , x" -> "Packet II, x"
    .replace(/[\s,;–—-]+$/, '') // a separator left dangling at the end
    .replace(/^[\s,;–—-]+/, '') // or at the start
    .trim();
  return out || name;
}

// "120 KB", "6.7 MB" — a file's size in the units people read.
export function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function documentTypeLabel(type: string): string {
  return DOCUMENT_TYPE_LABELS[type] ?? 'Document';
}

// "Brookline · Bicycle Advisory Committee Meeting · Oct 28, 2026 · Agenda". The
// date is left out when the meeting title already has a year in it. Without a
// meeting, the original file name is kept.
export function readableDocumentName(document: {
  title: string;
  document_type: string;
  town_name?: string | null;
  meeting: { title: string; start_at: string } | null;
}): string {
  if (!document.meeting) return document.title;
  const meetingTitle = document.meeting.title.trim();
  const date = /\b(19|20)\d\d\b/.test(meetingTitle)
    ? null
    : new Date(document.meeting.start_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' });
  return [document.town_name, meetingTitle, date, documentTypeLabel(document.document_type)].filter(Boolean).join(' · ');
}

// SRS-301.8 — a document can be extracted once its meeting has started. A
// document with no meeting (or no start time) can't be placed in time, so it isn't listed.
export function hasMeetingTakenPlace(document: { meeting: { start_at: string } | null }, now: Date): boolean {
  const start = document.meeting?.start_at ? Date.parse(document.meeting.start_at) : NaN;
  return Number.isFinite(start) && start <= now.getTime();
}

const DOCUMENT_TYPE_ORDER: Record<string, number> = { Agenda: 0, Packet: 1, Minutes: 2, Other: 3 };

// Extraction page document list: newest meeting first, then within a meeting
// the agenda, packet, minutes, and anything else.
export function sortDocuments(documents: ExtractableDocument[]): ExtractableDocument[] {
  return [...documents].sort(
    (a, b) =>
      (b.meeting?.start_at ?? '').localeCompare(a.meeting?.start_at ?? '') ||
      (a.meeting?.meeting_id ?? 0) - (b.meeting?.meeting_id ?? 0) ||
      (DOCUMENT_TYPE_ORDER[a.document_type] ?? 9) - (DOCUMENT_TYPE_ORDER[b.document_type] ?? 9) ||
      // An amended version comes before the original it corrects.
      Number(isAmendedTitle(b.title)) - Number(isAmendedTitle(a.title)) ||
      a.title.localeCompare(b.title),
  );
}

// Formats a meeting's start time as "Mon, Oct 19, 2026" in the user's time zone.
export function formatMeetingDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}

// SRS-302.1 — officials with the most details found are listed first, so the
// most useful contacts are at the top. Ties keep the order they were found in.
export function sortByDetailsFound(officials: ExtractedOfficial[]): ExtractedOfficial[] {
  const found = (o: ExtractedOfficial) => [o.title, o.role, o.email, o.phone].filter(Boolean).length;
  const contact = (o: ExtractedOfficial) => (o.email || o.phone ? 1 : 0);
  return [...officials].sort((a, b) => contact(b) - contact(a) || found(b) - found(a));
}
