// SRS-209.1: the Documents list is sorted by meeting date, newest first.
// With All towns (SRS-213.3) the one sort runs over every town's entries
// together, so the list is never grouped by town.
//
// SRS-209.2: documents that share a meeting date are ordered by retrieval time,
// newest first. Two documents share a date when their meetings fall on the same
// calendar day in the town's time zone, even if the meetings start at different
// times. Entries that also share a retrieval time keep their incoming order (the
// route passes them newest retrieved first, then newest document_id).
//
// SRS-209.3: an entry with no usable meeting start time goes after every dated
// entry, so the order is always complete.

import { meetingDateKey } from './documentDates';

type Dated = {
  meeting_start_at: string | null;
  // The town's time zone, for the meeting date. Without it the fallback zone is used.
  meeting_time_zone?: string | null;
  // The retrieval time, for entries that share a meeting date.
  retrieved_at?: string | null;
};

function retrievedTime(entry: Dated): number | null {
  if (!entry.retrieved_at) return null;
  const time = Date.parse(entry.retrieved_at);
  return Number.isNaN(time) ? null : time;
}

/** The entries sorted by meeting date, then retrieval time, newest first; a new array, the input is not changed. */
export function newestMeetingFirst<T extends Dated>(entries: T[]): T[] {
  return entries
    .map((entry, index) => ({
      entry,
      index,
      date: meetingDateKey(entry.meeting_start_at, entry.meeting_time_zone ?? null),
      retrieved: retrievedTime(entry),
    }))
    .sort((a, b) => {
      if (a.date === null && b.date !== null) return 1;
      if (a.date !== null && b.date === null) return -1;
      if (a.date !== null && b.date !== null && a.date !== b.date) return a.date < b.date ? 1 : -1;
      if (a.retrieved !== null && b.retrieved !== null && a.retrieved !== b.retrieved) return b.retrieved - a.retrieved;
      return a.index - b.index;
    })
    .map(({ entry }) => entry);
}
