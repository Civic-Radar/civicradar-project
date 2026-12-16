import { digestEmail, UNCHECKED_TOWNS } from '../../lib/digestEmail';
import {
  buildDigest,
  digestTopicOf,
  emailTypeOfUpdate,
  EMPTY_WEEK,
  FOLLOWED_MEETINGS_GROUP,
  INCOMPLETE_WEEK,
  type DigestInput,
  type DigestMeetingRow,
  type DigestUpdateRow,
} from '../../lib/weeklyDigest';
import type { DeliveryChoices } from '../../lib/emailPreferences';

// This digest goes out Sunday, Dec 20, 2026 at 6:00 PM Eastern; the period started
// at the previous one (Dec 13), and the next one is Dec 27.
const PERIOD_START = '2026-12-13T23:00:00.000Z';
const SCHEDULED_FOR = '2026-12-20T23:00:00.000Z';
const NEXT_DIGEST = '2026-12-27T23:00:00.000Z';
const ORIGIN = 'https://civicradar.onrender.com';
const ALL_DIGEST: DeliveryChoices = { upcoming: 'Weekly digest', materials: 'Weekly digest', records: 'Weekly digest' };

let nextId = 1;
function update(overrides: Partial<DigestUpdateRow> = {}): DigestUpdateRow {
  const id = nextId++;
  return {
    alert_id: id,
    created_at: '2026-12-15T14:00:00.000Z',
    update_type: 'Agenda item added',
    previous_value: null,
    new_value: `Agenda item ${id}`,
    material_type: null,
    summary_status: null,
    source_account_id: 'salemma',
    source_file_id: null,
    detected_at: '2026-12-15T14:00:00.000Z',
    meeting_id: 100 + id,
    meeting_title: 'Planning Board',
    start_at: '2026-12-23T00:00:00.000Z', // Tue, Dec 22, 7:00 PM ET
    town: 'Salem, MA',
    meeting_time_zone: 'America/New_York',
    topics: ['Housing'],
    material_url: null,
    ...overrides,
  };
}

function meeting(overrides: Partial<DigestMeetingRow> = {}): DigestMeetingRow {
  const id = nextId++;
  return {
    meeting_id: 500 + id,
    meeting_title: `Meeting ${id}`,
    town: 'Salem, MA',
    start_at: '2026-12-23T00:00:00.000Z',
    meeting_time_zone: 'America/New_York',
    is_canceled: false,
    location: 'City Hall, Room 313',
    ...overrides,
  };
}

function digest(overrides: Partial<DigestInput> = {}) {
  return buildDigest({
    choices: ALL_DIGEST,
    timeZone: 'America/New_York',
    periodStart: new Date(PERIOD_START),
    scheduledFor: new Date(SCHEDULED_FOR),
    updates: [],
    meetings: [],
    uncheckedTowns: [],
    origin: ORIGIN,
    ...overrides,
  });
}

const titles = (items: { meetingTitle: string }[]) => items.map((item) => item.meetingTitle);
const descriptions = (d: ReturnType<typeof digest>) => d.groups.flatMap((g) => g.items.map((item) => item.description));

describe('Digest content by choice (SRS-406.3)', () => {
  it('includes material updates set to Weekly digest and leaves out upcoming notices set to Individual', () => {
    const d = digest({
      choices: { upcoming: 'Individual', materials: 'Weekly digest', records: 'Weekly digest' },
      updates: [
        update({ update_type: 'Agenda item added', new_value: 'Rezoning of Canal Street' }),
        update({ update_type: 'Start time changed', previous_value: '2026-12-23T00:00:00Z', new_value: '2026-12-23T01:00:00Z' }),
      ],
      meetings: [meeting({ meeting_title: 'City Council' })],
    });
    expect(descriptions(d)).toEqual(['Rezoning of Canal Street']);
    expect(d.upcoming).toEqual([]);
  });

  it('includes a type set to Both and leaves out records set to Individual', () => {
    const d = digest({
      choices: { upcoming: 'Both', materials: 'Both', records: 'Individual' },
      updates: [
        update({ update_type: 'Document published', material_type: 'Minutes', new_value: 'Minutes', summary_status: 'Pending' }),
        update({ update_type: 'Document published', material_type: 'Packet', new_value: 'Packet', summary_status: 'Pending' }),
      ],
      meetings: [meeting({ meeting_title: 'City Council' })],
    });
    expect(d.groups.flatMap((g) => g.items.map((item) => item.updateType))).toEqual(['New document']);
    expect(titles(d.upcoming)).toEqual(['City Council']);
  });

  it('sorts updates into email types the same way the individual email queue does', () => {
    expect(emailTypeOfUpdate({ update_type: 'Recording published', material_type: 'Recording' })).toBe('records');
    expect(emailTypeOfUpdate({ update_type: 'Document published', material_type: 'Minutes' })).toBe('records');
    expect(emailTypeOfUpdate({ update_type: 'Document published', material_type: 'Agenda' })).toBe('materials');
    expect(emailTypeOfUpdate({ update_type: 'Agenda item added', material_type: null })).toBe('materials');
    expect(emailTypeOfUpdate({ update_type: 'Agenda item removed', material_type: null })).toBe('materials');
    expect(emailTypeOfUpdate({ update_type: 'Location changed', material_type: null })).toBe('upcoming');
  });
});

describe('Digest update selection (SRS-408.2)', () => {
  it('includes only the new agenda item first detected during the period, not an earlier document', () => {
    const d = digest({
      updates: [
        update({ update_type: 'Agenda item added', new_value: 'New crosswalk on Lafayette Street' }),
        update({ update_type: 'Document published', material_type: 'Agenda', summary_status: 'Complete',
          summary_text: 'Old agenda', detected_at: '2026-12-10T14:00:00.000Z' }),
      ],
    });
    expect(descriptions(d)).toEqual(['New crosswalk on Lafayette Street']);
  });

  it('counts the period from the previous digest (included) to this one (not included)', () => {
    const d = digest({
      updates: [
        update({ new_value: 'at the start', detected_at: PERIOD_START }),
        update({ new_value: 'at the end', detected_at: SCHEDULED_FOR }),
      ],
    });
    expect(descriptions(d)).toEqual(['at the start']);
  });

  it('leaves upcoming-meeting alerts to the upcoming meetings list', () => {
    expect(digest({ updates: [update({ update_type: null })] }).groups).toEqual([]);
  });
});

describe('Upcoming meetings first (SRS-408.3)', () => {
  it('lists the Tuesday meeting first and the Friday meeting second, above the material updates', () => {
    const d = digest({
      meetings: [
        meeting({ meeting_title: 'Friday meeting', start_at: '2026-12-25T15:00:00.000Z' }),
        meeting({ meeting_title: 'Tuesday meeting', start_at: '2026-12-22T23:00:00.000Z' }),
      ],
      updates: [update(), update({ update_type: 'Document published', material_type: 'Packet', summary_status: 'Pending' })],
    });
    expect(Object.keys(d).slice(0, 2)).toEqual(['upcoming', 'groups']);
    expect(titles(d.upcoming)).toEqual(['Tuesday meeting', 'Friday meeting']);
    expect(d.groups.flatMap((g) => g.items)).toHaveLength(2);
  });
});

describe('Digest item details (SRS-408.4)', () => {
  it('shows the title, town, update type, Pending in place of a summary, the start time, and both links', () => {
    const d = digest({
      updates: [update({ meeting_id: 42, update_type: 'Document published', material_type: 'Packet',
        new_value: 'Board packet', summary_status: 'Pending', material_url: `${ORIGIN}/api/pdf/ticket-1` })],
    });
    expect(d.groups[0].items[0]).toEqual({
      meetingId: 42,
      meetingTitle: 'Planning Board',
      town: 'Salem, MA',
      updateType: 'New document',
      description: 'Summary pending',
      start: '12/22/2026 7:00 PM ET',
      meetingLink: `${ORIGIN}/meetings/42`,
      materialLink: `${ORIGIN}/api/pdf/ticket-1`,
    });
  });

  it('shows a finished summary, a failed one, a change, and a recording in place of the summary', () => {
    const d = digest({
      updates: [
        update({ update_type: 'Document published', material_type: 'Agenda', summary_status: 'Complete',
          summary_text: '  The board will vote on the budget.  ', detected_at: '2026-12-19T10:00:00.000Z' }),
        update({ update_type: 'Document published', material_type: 'Agenda', summary_status: 'Failed',
          detected_at: '2026-12-18T10:00:00.000Z' }),
        update({ update_type: 'Location changed', previous_value: 'City Hall', new_value: 'Library',
          detected_at: '2026-12-17T10:00:00.000Z' }),
        update({ update_type: 'Recording published', material_type: 'Recording', new_value: 'https://example.com/rec',
          detected_at: '2026-12-16T10:00:00.000Z' }),
      ],
    });
    expect(descriptions(d)).toEqual([
      'The board will vote on the budget.',
      'Summary failed',
      'Before: City Hall · Now: Library',
      'Recordings are not summarized',
    ]);
  });

  it('gives an upcoming meeting its location and no material link, and says what the source left out', () => {
    const d = digest({ meetings: [meeting({ meeting_id: 7, meeting_title: '  ', location: null, start_at: '2026-12-23T00:00:00.000Z' })] });
    expect(d.upcoming[0]).toEqual({
      meetingId: 7,
      meetingTitle: 'Not provided by the source',
      town: 'Salem, MA',
      updateType: 'Upcoming meeting',
      description: 'Location: Not provided by the source',
      start: '12/22/2026 7:00 PM ET',
      meetingLink: `${ORIGIN}/meetings/7`,
      materialLink: null,
    });
  });
});

describe('Digest upcoming meeting selection (SRS-408.10)', () => {
  it('includes a relevant meeting that starts before the next scheduled digest', () => {
    expect(titles(digest({ meetings: [meeting({ meeting_title: 'School Committee' })] }).upcoming)).toEqual(['School Committee']);
  });

  it('leaves out a canceled meeting before the next digest', () => {
    expect(digest({ meetings: [meeting({ is_canceled: true })] }).upcoming).toEqual([]);
  });

  it('leaves out meetings that already started, start at or after the next digest, or have no start time', () => {
    const d = digest({
      meetings: [
        meeting({ meeting_title: 'already started', start_at: '2026-12-20T22:00:00.000Z' }),
        meeting({ meeting_title: 'at the digest', start_at: SCHEDULED_FOR }),
        meeting({ meeting_title: 'at the next digest', start_at: NEXT_DIGEST }),
        meeting({ meeting_title: 'no start', start_at: null }),
      ],
    });
    expect(titles(d.upcoming)).toEqual(['at the digest']);
  });

  it('ends the window at the next digest in the resident\'s own time zone', () => {
    // Pacific: this digest is Dec 21 02:00Z and the next is Dec 28 02:00Z.
    const d = digest({
      timeZone: 'America/Los_Angeles',
      periodStart: new Date('2026-12-14T02:00:00.000Z'),
      scheduledFor: new Date('2026-12-21T02:00:00.000Z'),
      meetings: [meeting({ meeting_title: 'Sunday night Eastern', start_at: '2026-12-28T01:00:00.000Z' })],
    });
    expect(titles(d.upcoming)).toEqual(['Sunday night Eastern']);
  });
});

describe('Update grouping by topic (SRS-408.11)', () => {
  it('puts Housing before Parking and the newer Housing update first', () => {
    const d = digest({
      updates: [
        update({ new_value: 'older housing', topics: ['Housing'], detected_at: '2026-12-14T10:00:00.000Z' }),
        update({ new_value: 'parking', topics: ['Parking'], detected_at: '2026-12-19T10:00:00.000Z' }),
        update({ new_value: 'newer housing', topics: ['Housing'], detected_at: '2026-12-18T10:00:00.000Z' }),
      ],
    });
    expect(d.groups.map((g) => [g.topic, g.items.map((item) => item.description)])).toEqual([
      ['Housing', ['newer housing', 'older housing']],
      ['Parking', ['parking']],
    ]);
  });

  it('lists an update once, under its first topic A to Z, with followed meetings last', () => {
    const d = digest({
      updates: [
        update({ new_value: 'followed directly', topics: [] }),
        update({ new_value: 'two topics', topics: ['parking', 'Housing'] }),
        update({ new_value: 'zoning', topics: ['Zoning'] }),
      ],
    });
    expect(d.groups.map((g) => [g.topic, g.items.map((item) => item.description)])).toEqual([
      ['Housing', ['two topics']],
      ['Zoning', ['zoning']],
      [FOLLOWED_MEETINGS_GROUP, ['followed directly']],
    ]);
    expect(digestTopicOf({ topics: ['parking', 'Housing'] })).toBe('Housing');
  });
});

const emailOf = (d: ReturnType<typeof digest>) =>
  digestEmail(d, { scheduledFor: new Date(SCHEDULED_FOR), timeZone: 'America/New_York', origin: ORIGIN });

describe('Empty week message (SRS-408.5)', () => {
  it('says no matching updates were found when every check succeeded and nothing qualifies', () => {
    const d = digest();
    expect(d.emptyMessage).toBe(EMPTY_WEEK);
    expect(d.incomplete).toBeNull();
    const email = emailOf(d);
    expect(email.html).toContain(EMPTY_WEEK);
    expect(email.text).toContain(EMPTY_WEEK);
  });

  it('shows no older content: an update from before the period is left out', () => {
    const d = digest({ updates: [update({ detected_at: '2026-12-12T14:00:00.000Z', new_value: 'last week' })] });
    expect(d.groups).toEqual([]);
    expect(d.emptyMessage).toBe(EMPTY_WEEK);
    expect(emailOf(d).html).not.toContain('last week');
  });

  it('has no message when an update or an upcoming meeting is in the digest', () => {
    expect(digest({ updates: [update()] }).emptyMessage).toBeNull();
    expect(digest({ meetings: [meeting()] }).emptyMessage).toBeNull();
  });

  it('has no message when a required check was not successful', () => {
    const d = digest({ uncheckedTowns: ['Brookline, MA'] });
    expect(d.emptyMessage).toBeNull();
    expect(emailOf(d).text).not.toContain(EMPTY_WEEK);
  });
});

describe('Incomplete week label (SRS-408.6)', () => {
  it("labels the digest when one followed town's check failed", () => {
    const d = digest({ uncheckedTowns: ['Brookline, MA'] });
    expect(d.incomplete?.label).toBe(INCOMPLETE_WEEK);
    const email = emailOf(d);
    expect(email.html).toContain(INCOMPLETE_WEEK);
    expect(email.text).toContain(INCOMPLETE_WEEK);
  });

  it('keeps the updates and meetings that were found', () => {
    const d = digest({ uncheckedTowns: ['Brookline, MA'], updates: [update()], meetings: [meeting({ meeting_title: 'Library Trustees' })] });
    expect(d.groups).toHaveLength(1);
    expect(titles(d.upcoming)).toEqual(['Library Trustees']);
    const { html } = emailOf(d);
    expect(html.indexOf(INCOMPLETE_WEEK)).toBeLessThan(html.indexOf('Library Trustees'));
    expect(html).toContain('Planning Board');
  });

  it('has no label when every required check succeeded', () => {
    const d = digest({ updates: [update()] });
    expect(d.incomplete).toBeNull();
    expect(emailOf(d).html).not.toContain(INCOMPLETE_WEEK);
  });

  it('gives the label a dark-mode background', () => {
    const { html } = emailOf(digest({ uncheckedTowns: ['Brookline, MA'] }));
    const dark = html.slice(html.indexOf('@media (prefers-color-scheme: dark)'), html.indexOf('</style>'));
    expect(html).toContain('class="notice"');
    expect(dark).toMatch(/\.notice\b[^}]*background:/);
  });
});

describe('Incomplete town list (SRS-408.12)', () => {
  it('names Brookline when its check failed', () => {
    const email = emailOf(digest({ uncheckedTowns: ['Brookline, MA'] }));
    expect(email.html).toContain(`${UNCHECKED_TOWNS}: Brookline, MA.`);
    expect(email.text).toContain(`${INCOMPLETE_WEEK}\n${UNCHECKED_TOWNS}: Brookline, MA.`);
  });

  it('names each town once, A to Z', () => {
    const d = digest({ uncheckedTowns: ['Salem, MA', 'Beverly, MA', 'Salem, MA'] });
    expect(d.incomplete?.towns).toEqual(['Beverly, MA', 'Salem, MA']);
    expect(emailOf(d).text).toContain(`${UNCHECKED_TOWNS}: Beverly, MA; Salem, MA.`);
  });

  it('escapes a town name in the HTML', () => {
    const { html } = emailOf(digest({ uncheckedTowns: ['Lee & <Lenox>'] }));
    expect(html).toContain('Lee &amp; &lt;Lenox&gt;');
    expect(html).not.toContain('<Lenox>');
  });
});
