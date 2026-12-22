// SRS-408.13, EG, Digest meeting cards
// A document summary cut down for the weekly digest. Pure: text in, text out.
// The full summary stays on the meeting's page.

export const SHORT_SUMMARY_MAX = 200;

// A period after one of these doesn't end a sentence: "93 St. Paul Street",
// "M.G.L. Chapter 40A". "7:00 P.M." can end one, so it isn't here.
const ABBREVIATION =
  /(?:^|[\s(])(?:St|Rd|Ave|Blvd|Dr|Ln|Ct|Pl|Sq|Mr|Mrs|Ms|Jr|Sr|Rev|Hon|No|Nos|Inc|Co|Corp|Dept|Sec|Art|Ch|vs?|(?![AP]\.M\.$)(?:[A-Z]\.)*[A-Z])\.$/;

// An opening sentence with this news is kept.
const SCHEDULE_NEWS = /\b(?:cancel|postpone|reschedule)/i;

function sentences(text: string): string[] {
  const found: string[] = [];
  let start = 0;
  for (const end of text.matchAll(/[.!?]["”’)]*(?= ["“(]?[A-Z0-9])/g)) {
    const stop = end.index + end[0].length;
    if (ABBREVIATION.test(text.slice(start, stop))) continue;
    found.push(text.slice(start, stop));
    start = stop + 1;
  }
  return [...found, text.slice(start)];
}

/**
 * The summary without its opening sentence, which only names the document and
 * its meeting ("This is the agenda for..."), in at most 200 characters. The
 * opening stays when it is the only sentence or says the meeting was canceled,
 * postponed or rescheduled. Whole sentences are kept when they fill at
 * least half the space; otherwise the text is cut after a word, with "…".
 */
export function shortSummary(summary: string): string {
  const all = sentences(summary.trim().replace(/\s+/g, ' '));
  const kept = all.length > 1 && !SCHEDULE_NEWS.test(all[0]) ? all.slice(1) : all;
  let whole = '';
  for (const sentence of kept) {
    const longer = whole ? `${whole} ${sentence}` : sentence;
    if (longer.length > SHORT_SUMMARY_MAX) break;
    whole = longer;
  }
  const text = kept.join(' ');
  if (whole === text || whole.length >= SHORT_SUMMARY_MAX / 2) return whole;

  const cut = text.slice(0, SHORT_SUMMARY_MAX - 1);
  const lastSpace = text[cut.length] === ' ' ? cut.length : cut.lastIndexOf(' ');
  return `${(lastSpace > 0 ? cut.slice(0, lastSpace) : cut).replace(/[\s,;:]+$/, '')}…`;
}
