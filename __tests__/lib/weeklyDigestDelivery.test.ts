import { digestEmail } from '../../lib/digestEmail';
import { buildDigest, EMPTY_WEEK } from '../../lib/weeklyDigest';
import {
  DIGEST_GRACE_MS,
  digestChoices,
  digestOccurrence,
  digestResidents,
  digestUpdateFromRow,
  dueDigests,
  type DigestRecord,
  type DigestUpdateSqlRow,
} from '../../lib/weeklyDigestDelivery';

const NEW_YORK = 'America/New_York';
const CHICAGO = 'America/Chicago';
const ORIGIN = 'https://civicradar.example';
const iso = (date: Date) => date.toISOString();

// Sunday, Dec 20, 2026: 6:00 PM Eastern is 23:00 UTC, 6:00 PM Central is 00:00 UTC Monday.
const NY_SIX = '2026-12-20T23:00:00.000Z';
const NY_PREVIOUS = '2026-12-13T23:00:00.000Z';
const CHICAGO_SIX = '2026-12-21T00:00:00.000Z';
const at = (text: string, minutes = 0) => new Date(Date.parse(text) + minutes * 60_000);

function record(overrides: Partial<DigestRecord> = {}): DigestRecord {
  return { digest_id: 7, user_id: 'resident', scheduled_for: NY_SIX, handled_at: null, ...overrides };
}

describe('when a digest is due (SRS-408.1)', () => {
  it('is the latest Sunday 6:00 PM in the resident zone, starting at the one before', () => {
    expect(digestOccurrence(NEW_YORK, at(NY_SIX, 5))).toEqual({ periodStart: new Date(NY_PREVIOUS), scheduledFor: new Date(NY_SIX) });
    expect(iso(digestOccurrence(NEW_YORK, at(NY_SIX)).scheduledFor)).toBe(NY_SIX);
    expect(iso(digestOccurrence(NEW_YORK, at(NY_SIX, -1)).scheduledFor)).toBe(NY_PREVIOUS);
    expect(iso(digestOccurrence(CHICAGO, at(CHICAGO_SIX, 5)).scheduledFor)).toBe(CHICAGO_SIX);
  });

  it('follows daylight saving: 6:00 PM EDT on the Sunday clocks spring forward', () => {
    // March 8, 2026: 6:00 PM EDT is 22:00 UTC; the week before was 6:00 PM EST (23:00 UTC).
    const occurrence = digestOccurrence(NEW_YORK, new Date('2026-03-08T22:03:00.000Z'));
    expect(iso(occurrence.scheduledFor)).toBe('2026-03-08T22:00:00.000Z');
    expect(iso(occurrence.periodStart)).toBe('2026-03-01T23:00:00.000Z');
  });

  it('is due at 6:00 PM, not before, and for up to a day after', () => {
    const residents = [{ userId: 'resident', timeZone: NEW_YORK }];
    expect(dueDigests(residents, [], at(NY_SIX, -1))).toEqual([]);
    expect(dueDigests(residents, [], at(NY_SIX))).toEqual([
      { userId: 'resident', timeZone: NEW_YORK, periodStart: new Date(NY_PREVIOUS), scheduledFor: new Date(NY_SIX), digestId: null },
    ]);
    expect(dueDigests(residents, [], new Date(Date.parse(NY_SIX) + DIGEST_GRACE_MS - 1))).toHaveLength(1);
    expect(dueDigests(residents, [], new Date(Date.parse(NY_SIX) + DIGEST_GRACE_MS))).toEqual([]);
  });

  it('each resident at 6:00 PM in their own zone', () => {
    const residents = [{ userId: 'east', timeZone: NEW_YORK }, { userId: 'central', timeZone: CHICAGO }];
    expect(dueDigests(residents, [], at(NY_SIX, 5)).map((d) => d.userId)).toEqual(['east']);
    expect(dueDigests(residents, [], at(CHICAGO_SIX, 5)).map((d) => d.userId)).toEqual(['east', 'central']);
  });

  it('sends one digest per resident per week', () => {
    const residents = [{ userId: 'resident', timeZone: NEW_YORK }];
    const now = at(NY_SIX, 5);
    expect(dueDigests(residents, [record({ handled_at: NY_SIX })], now)).toEqual([]);
    expect(dueDigests(residents, [record()], now)[0].digestId).toBe(7); // still open: try again
    // Moved to Chicago after this week's Eastern digest: no second one an hour later.
    const moved = [{ userId: 'resident', timeZone: CHICAGO }];
    expect(dueDigests(moved, [record({ handled_at: NY_SIX })], at(CHICAGO_SIX, 5))).toEqual([]);
    // An Eastern digest still open (rate-limited) is continued at its own time after the move.
    expect(dueDigests(moved, [record()], at(CHICAGO_SIX, 5))).toEqual([
      { userId: 'resident', timeZone: CHICAGO, periodStart: new Date('2026-12-14T00:00:00.000Z'), scheduledFor: new Date(NY_SIX), digestId: 7 },
    ]);
    // Another resident's digest does not count.
    expect(dueDigests(residents, [record({ user_id: 'other', handled_at: NY_SIX })], now)).toHaveLength(1);
  });

  it("starts the period where the resident's previous digest ended", () => {
    // Last week's digest went out in Chicago; this week's is Eastern.
    const lastWeek = record({ digest_id: 3, scheduled_for: '2026-12-14T00:00:00.000Z', handled_at: '2026-12-14T00:01:00.000Z' });
    const [due] = dueDigests([{ userId: 'resident', timeZone: NEW_YORK }], [lastWeek], at(NY_SIX, 5));
    expect(iso(due.periodStart)).toBe('2026-12-14T00:00:00.000Z');
    expect(iso(due.scheduledFor)).toBe(NY_SIX);
  });

  it('uses each account with its saved zone, New York when none is saved', () => {
    const accounts = [{ user_id: 'a', email: 'A@example.invalid' }, { user_id: 'b', email: 'b@example.invalid' }];
    const preferences = [{ user_id: 'b', digest_time_zone: CHICAGO }];
    expect(digestResidents(accounts, preferences)).toEqual([
      { userId: 'a', timeZone: NEW_YORK },
      { userId: 'b', timeZone: CHICAGO },
    ]);
    expect(digestResidents(accounts, preferences, 'a@example.invalid')).toEqual([{ userId: 'a', timeZone: NEW_YORK }]);
  });

  it('builds the digest from the types allowed in it', () => {
    expect(digestChoices(['materials'])).toEqual({ upcoming: 'Individual', materials: 'Weekly digest', records: 'Individual' });
  });
});

function sqlRow(overrides: Partial<DigestUpdateSqlRow> = {}): DigestUpdateSqlRow {
  return {
    alert_id: 1, created_at: '2026-12-15T14:00:00.000Z', update_type: 'Document published', previous_value: null,
    new_value: 'Agenda', material_type: 'Agenda', summary_status: 'Complete', summary_text: 'Budget items.',
    source_account_id: 'salemma', source_file_id: 'f1', detected_at: '2026-12-15T14:00:00.000Z', meeting_id: 10,
    meeting_title: 'City Council', start_at: '2026-12-17T23:00:00.000Z', town: 'Salem, MA',
    meeting_time_zone: NEW_YORK, topics: ['Budget'], document_id: 55, recording_url: null, ...overrides,
  };
}

describe('the combined digest email (SRS-408.1)', () => {
  it('links a document to its page on our site and a recording to its address', () => {
    expect(digestUpdateFromRow(sqlRow(), ORIGIN).material_url).toBe(`${ORIGIN}/documents/55`);
    const recording = sqlRow({ document_id: null, recording_url: 'https://video.example/1', update_type: 'Recording published' });
    expect(digestUpdateFromRow(recording, ORIGIN).material_url).toBe('https://video.example/1');
    expect(digestUpdateFromRow(sqlRow({ document_id: null, update_type: 'Location changed' }), ORIGIN).material_url).toBeNull();
    expect(digestUpdateFromRow(sqlRow(), ORIGIN)).not.toHaveProperty('document_id');
  });

  function twoTownEmail() {
    const updates = [
      sqlRow(),
      sqlRow({ alert_id: 2, meeting_id: 20, town: 'Beverly, MA', meeting_title: 'Planning <Board>', topics: ['Housing'] }),
    ].map((row) => digestUpdateFromRow(row, ORIGIN));
    const digest = buildDigest({
      choices: digestChoices(['upcoming', 'materials', 'records']), timeZone: NEW_YORK,
      periodStart: new Date(NY_PREVIOUS), scheduledFor: new Date(NY_SIX), updates, meetings: [], uncheckedTowns: [], origin: ORIGIN,
    });
    return digestEmail(digest, { scheduledFor: new Date(NY_SIX), timeZone: NEW_YORK, origin: ORIGIN });
  }

  it('puts meetings from two towns in one email', () => {
    const email = twoTownEmail();
    expect(email.subject).toBe('Your weekly roundup — Sunday, December 20, 2026');
    expect(email.html).toContain('>Your weekly roundup</h1>');
    expect(email.html).toContain('Your weekly digest arrives every Sunday at 6:00 PM (America/New_York).');
    for (const body of [email.html, email.text]) {
      expect(body).toContain('Salem, MA');
      expect(body).toContain('Beverly, MA');
      expect(body).toContain(`${ORIGIN}/documents/55`);
      expect(body).toContain(`${ORIGIN}/preferences`);
    }
    expect(email.html).toContain('Planning &lt;Board&gt;');
    expect(email.html).not.toContain('Planning <Board>');
    expect(email.text.indexOf('Budget')).toBeLessThan(email.text.indexOf('Housing'));
  });

  it('gives every dark green or gray element a dark-mode color', () => {
    const { html } = twoTownEmail();
    const dark = html.slice(html.indexOf('@media (prefers-color-scheme: dark)'), html.indexOf('</style>'));
    const tags = html.match(/<[a-z0-9]+ [^>]*color:#(2e533b|697269)[^>]*>/g) ?? [];
    expect(tags.length).toBeGreaterThan(5); // the brand, date, topics, town lines and links
    for (const tag of tags) {
      const name = tag.match(/class="([a-z]+)"/)?.[1];
      expect(name, tag).toBeDefined();
      expect(dark, tag).toMatch(new RegExp(`\\.${name}\\b[^}]*color:`));
    }
  });

  it('says so when there is nothing this week', () => {
    const digest = buildDigest({
      choices: digestChoices(['materials']), timeZone: NEW_YORK, periodStart: new Date(NY_PREVIOUS),
      scheduledFor: new Date(NY_SIX), updates: [], meetings: [], uncheckedTowns: [], origin: ORIGIN,
    });
    const email = digestEmail(digest, { scheduledFor: new Date(NY_SIX), timeZone: NEW_YORK, origin: ORIGIN });
    expect(email.html).toContain(`${EMPTY_WEEK}.`);
    expect(email.text).toContain(`${EMPTY_WEEK}.`);
  });
});
