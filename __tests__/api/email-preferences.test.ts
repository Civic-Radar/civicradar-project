// SRS-406.1: the resident's delivery choice (Individual, Weekly digest, or Both)
// is stored for each of the three email types when they save email preferences.
import { createRequire } from 'node:module';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// @types/react-dom is not installed, so react-dom/server is loaded with only the one function used here.
const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};

type Result = { data?: unknown; error: { message: string } | null };
type Call = { table: string; method: string; args: unknown[] };
type Row = { user_id: string; upcoming_delivery: string; materials_delivery: string; records_delivery: string; delivery_state: string; digest_time_zone: string };

// A small stand-in for email_preferences: upsert writes the row the way
// PostgREST does (insert with table defaults, or update only the given
// columns), and select reads it back. Other tables answer from db.results.
const db = vi.hoisted(() => ({
  rows: new Map<string, Row>(),
  results: {} as Record<string, Result>,
  calls: [] as Call[],
}));

vi.mock('../../lib/supabase', () => {
  function chain(table: string) {
    let operation = '';
    let payload: Record<string, string> | null = null;
    const filters: Record<string, unknown> = {};
    const builder: Record<string, unknown> = {};
    for (const method of ['select', 'upsert', 'insert', 'eq', 'update', 'single']) {
      builder[method] = (...args: unknown[]) => {
        if (!operation) operation = method;
        if (method === 'upsert') payload = args[0] as Record<string, string>;
        if (method === 'eq') filters[args[0] as string] = args[1];
        db.calls.push({ table, method, args });
        return builder;
      };
    }
    builder.then = (resolve: (value: Result) => unknown, reject: (reason: unknown) => unknown) => {
      const key = `${table}.${operation}`;
      let result: Result = db.results[key] ?? { data: null, error: null };
      if (!db.results[key] && table === 'email_preferences' && operation === 'upsert' && payload) {
        const existing = db.rows.get(payload.user_id);
        db.rows.set(payload.user_id, {
          ...(existing ?? { delivery_state: 'Active', digest_time_zone: 'America/New_York' }),
          ...payload,
        } as Row);
      }
      if (!db.results[key] && table === 'email_preferences' && operation === 'select') {
        const row = db.rows.get(filters.user_id as string);
        result = { data: row ? [row] : [], error: null };
      }
      return Promise.resolve(result).then(resolve, reject);
    };
    return builder;
  }

  return {
    getSupabaseClient: vi.fn(() => ({
      auth: {
        admin: { getUserById: async () => ({ data: { user: {
          email: 'resident@example.com', app_metadata: { verified_email: 'resident@example.com' },
        } } }) },
        getUser: vi.fn(async (token: string) => {
          if (token === 'valid-token') return { data: { user: { id: 'user-123', email: 'resident@example.com' } }, error: null };
          return { data: { user: null }, error: { message: 'Invalid token' } };
        }),
      },
      rpc: vi.fn(async () => ({ data: 1, error: null })),
      from: vi.fn((table: string) => chain(table)),
    })),
  };
});

import { getSupabaseClient } from '../../lib/supabase';
import { submitResidentEmail } from '../../lib/emailDelivery';
import { GET, PUT } from '../../app/api/email-preferences/route';
import { DigestScheduleSummary, EmailChoiceFields, TimeZoneField } from '../../app/(app)/preferences/EmailPreferences';
import {
  choicesFromRow,
  DEFAULT_DELIVERY,
  EMAIL_TYPES,
  type EmailTypeKey,
  parseDeliveryChoices,
  deliveryStateFromRow,
  describeNextDigest,
  nextDigestAt,
  rowFromChoices,
  timeZoneFromRow,
  TIME_ZONES,
} from '../../lib/emailPreferences';

const dbError = { message: 'relation "email_preferences" does not exist (42P01)' };

function req(method: string, body?: unknown, token: string | null = 'valid-token') {
  return new Request('http://localhost/api/email-preferences', {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
}

const writes = () => db.calls.filter((call) => call.method === 'upsert' || call.method === 'insert');

// Every test runs on Tuesday, December 15, 2026, 10:00 AM Eastern, so the next
// digest (SRS-408.8) is Sunday, December 20, 6:00 PM Eastern.
const NOW = new Date('2026-12-15T15:00:00Z');
const NEXT_SUNDAY_6PM_EASTERN = '2026-12-20T23:00:00.000Z';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  vi.stubGlobal('React', React);
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
  db.rows.clear();
  db.results = {};
  db.calls.length = 0;
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('Email choice per type (SRS-406.1)', () => {
  it('keeps all three choices after saving and reopening email preferences', async () => {
    const chosen = { upcoming: 'Individual', materials: 'Weekly digest', records: 'Both' };

    const saved = await PUT(req('PUT', chosen));
    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual({ emailVerified: false, choices: chosen, timeZone: 'America/New_York', nextDigestAt: NEXT_SUNDAY_6PM_EASTERN, deliveryState: 'Active' });

    const reopened = await GET(req('GET'));
    expect(reopened.status).toBe(200);
    expect(await reopened.json()).toEqual({ emailVerified: false, choices: chosen, timeZone: 'America/New_York', nextDigestAt: NEXT_SUNDAY_6PM_EASTERN, deliveryState: 'Active' });
  });

  it('shows Weekly digest for every type before the resident has saved, without saving anything', async () => {
    const response = await GET(req('GET'));

    expect(await response.json()).toEqual({
      emailVerified: false,
      choices: { upcoming: 'Weekly digest', materials: 'Weekly digest', records: 'Weekly digest' },
      timeZone: 'America/New_York', // SRS-408.7: the table default
      nextDigestAt: NEXT_SUNDAY_6PM_EASTERN, // SRS-408.8
      deliveryState: 'Active', // SRS-408.9: the table default
    });
    expect(writes()).toEqual([]);
  });

  it('changes only the three choices on a later save, keeping the delivery state and digest time zone', async () => {
    db.rows.set('user-123', {
      user_id: 'user-123',
      upcoming_delivery: 'Both',
      materials_delivery: 'Both',
      records_delivery: 'Both',
      delivery_state: 'Off',
      digest_time_zone: 'America/Chicago',
    });

    await PUT(req('PUT', { upcoming: 'Individual', materials: 'Individual', records: 'Weekly digest' }));

    expect(db.rows.get('user-123')).toMatchObject({
      upcoming_delivery: 'Individual',
      materials_delivery: 'Individual',
      records_delivery: 'Weekly digest',
      delivery_state: 'Off',
      digest_time_zone: 'America/Chicago',
    });
    const upsert = db.calls.find((call) => call.table === 'email_preferences' && call.method === 'upsert')!;
    expect(Object.keys(upsert.args[0] as object).sort()).toEqual(['materials_delivery', 'records_delivery', 'upcoming_delivery', 'user_id']);
    expect(upsert.args[1]).toEqual({ onConflict: 'user_id' });
  });

  it('records the save as a settings change in the activity history (SRS-105.1)', async () => {
    await PUT(req('PUT', { upcoming: 'Both', materials: 'Both', records: 'Both' }));

    const activity = db.calls.find((call) => call.table === 'account_activity' && call.method === 'insert');
    expect(activity?.args[0]).toEqual({ user_id: 'user-123', activity_type: 'Settings change' });
  });
});

describe('PUT /api/email-preferences rejects a bad save', () => {
  it.each([
    ['a missing type', { upcoming: 'Individual', materials: 'Both' }],
    ['an unknown choice', { upcoming: 'Daily', materials: 'Both', records: 'Both' }],
    ['a lower-case choice', { upcoming: 'individual', materials: 'Both', records: 'Both' }],
    ['a list', ['Individual', 'Both', 'Both']],
    ['not JSON', 'not json'],
  ])('with %s, and saves nothing', async (_label, body) => {
    const response = await PUT(req('PUT', body));

    expect(response.status).toBe(400);
    expect(writes()).toEqual([]);
  });
});

describe('sign-in and database errors', () => {
  it.each([
    ['GET', () => GET(req('GET', undefined, null))],
    ['PUT', () => PUT(req('PUT', { upcoming: 'Both', materials: 'Both', records: 'Both' }, null))],
    ['GET with a bad token', () => GET(req('GET', undefined, 'expired'))],
  ])('%s without a valid token is refused', async (_label, send) => {
    const response = await send();
    expect(response.status).toBe(401);
    expect(writes()).toEqual([]);
  });

  it('says the preferences could not be loaded when the read fails', async () => {
    db.results['email_preferences.select'] = { error: dbError };

    const response = await GET(req('GET'));

    expect(response.status).toBe(500);
    expect((await response.json()).error).toBe('Your email preferences could not be loaded. Please try again.');
  });

  it('says the preferences could not be saved when the write fails', async () => {
    db.results['email_preferences.upsert'] = { error: dbError };

    const response = await PUT(req('PUT', { upcoming: 'Both', materials: 'Both', records: 'Both' }));

    expect(response.status).toBe(500);
    expect((await response.json()).error).toBe('Your email preferences could not be saved. Please try again.');
  });
});

describe('lib/emailPreferences', () => {
  it('reads a stored row, and shows the default for a missing row or an unknown value', () => {
    expect(choicesFromRow({ upcoming_delivery: 'Individual', materials_delivery: 'Both', records_delivery: 'Weekly digest' })).toEqual({
      upcoming: 'Individual',
      materials: 'Both',
      records: 'Weekly digest',
    });
    expect(choicesFromRow(null)).toEqual({ upcoming: DEFAULT_DELIVERY, materials: DEFAULT_DELIVERY, records: DEFAULT_DELIVERY });
    expect(choicesFromRow({ upcoming_delivery: 'Daily', materials_delivery: 'Both', records_delivery: 'Both' }).upcoming).toBe(DEFAULT_DELIVERY);
  });

  it('turns choices into the three columns and back', () => {
    const choices = { upcoming: 'Both', materials: 'Individual', records: 'Weekly digest' } as const;
    expect(choicesFromRow(rowFromChoices(choices))).toEqual(choices);
    expect(parseDeliveryChoices({ ...choices, extra: 'ignored' })).toEqual(choices);
  });
});

describe('Email section on Preferences', () => {
  it('lists the three email types, each with Individual, Weekly digest, and Both, and checks the saved one', () => {
    const html = renderToStaticMarkup(
      React.createElement(EmailChoiceFields, {
        choices: { upcoming: 'Individual', materials: 'Weekly digest', records: 'Both' },
        onChange: () => {},
      }),
    );

    for (const type of EMAIL_TYPES) expect(html).toContain(type.label);
    expect((html.match(/type="radio"/g) ?? []).length).toBe(9);
    const checked = [...html.matchAll(/<input[^>]*checked=""[^>]*>/g)].map((m) => m[0]);
    expect(checked.some((tag) => tag.includes('name="email-upcoming"') && tag.includes('value="Individual"'))).toBe(true);
    expect(checked.some((tag) => tag.includes('name="email-materials"') && tag.includes('value="Weekly digest"'))).toBe(true);
    expect(checked.some((tag) => tag.includes('name="email-records"') && tag.includes('value="Both"'))).toBe(true);
    expect((html.match(/checked=""/g) ?? []).length).toBe(3);
  });
});

describe('Save digest time zone (SRS-408.7)', () => {
  const choices = { upcoming: 'Both', materials: 'Both', records: 'Both' };

  function savedRow(overrides: Partial<Row> = {}) {
    db.rows.set('user-123', {
      user_id: 'user-123',
      upcoming_delivery: 'Both',
      materials_delivery: 'Both',
      records_delivery: 'Both',
      delivery_state: 'Active',
      digest_time_zone: 'America/New_York',
      ...overrides,
    });
  }

  it('shows America/Chicago as selected after saving it and reopening email preferences', async () => {
    const saved = await PUT(req('PUT', { ...choices, timeZone: 'America/Chicago' }));
    expect(saved.status).toBe(200);
    expect((await saved.json()).timeZone).toBe('America/Chicago');

    const reopened = await GET(req('GET'));
    expect((await reopened.json()).timeZone).toBe('America/Chicago');
  });

  it.each([
    ['a made-up name', 'Mars/Olympus_Mons'],
    ['an abbreviation', 'EST'],
    ['a lowercase name', 'america/chicago'],
    ['a blank name', '   '],
    ['a city with no region', 'Chicago'],
    ['a number', 5],
  ])('keeps the previously saved time zone when the resident enters %s', async (_label, entered) => {
    savedRow({ digest_time_zone: 'America/Chicago' });

    const response = await PUT(req('PUT', { upcoming: 'Individual', materials: 'Individual', records: 'Individual', timeZone: entered }));

    expect(response.status).toBe(400);
    expect((await response.json()).error).toMatch(/is not a time zone we recognize.*Your saved time zone was kept\.$/);
    expect(writes()).toEqual([]);
    expect(db.rows.get('user-123')).toMatchObject({ digest_time_zone: 'America/Chicago', upcoming_delivery: 'Both' });
    expect((await (await GET(req('GET'))).json()).timeZone).toBe('America/Chicago');
  });

  it('names what the resident entered in the message', async () => {
    const response = await PUT(req('PUT', { ...choices, timeZone: 'Mars/Olympus_Mons' }));
    expect((await response.json()).error).toBe(
      '"Mars/Olympus_Mons" is not a time zone we recognize. Choose one from the list, like America/Chicago. Your saved time zone was kept.',
    );
  });

  it.each(['Asia/Kolkata', 'Asia/Calcutta', 'Europe/Kyiv', 'America/Argentina/Buenos_Aires', 'Etc/GMT+5', 'UTC'])(
    'saves %s, in old or new spelling, even when the runtime lists only one of them',
    async (zone) => {
      const response = await PUT(req('PUT', { ...choices, timeZone: zone }));
      expect(response.status).toBe(200);
      expect(db.rows.get('user-123')?.digest_time_zone).toBe(zone);
    },
  );

  it('ignores spaces around a valid name', async () => {
    await PUT(req('PUT', { ...choices, timeZone: '  America/Denver ' }));
    expect(db.rows.get('user-123')?.digest_time_zone).toBe('America/Denver');
  });

  it('leaves the saved time zone alone when a save sends none', async () => {
    savedRow({ digest_time_zone: 'America/Los_Angeles' });
    await PUT(req('PUT', choices));
    expect(db.rows.get('user-123')?.digest_time_zone).toBe('America/Los_Angeles');
  });

  it('shows the default for a missing row or a stored name that is not a named zone', () => {
    expect(timeZoneFromRow(null)).toBe('America/New_York');
    expect(timeZoneFromRow({ digest_time_zone: 'EST' })).toBe('America/New_York');
    expect(timeZoneFromRow({ digest_time_zone: 'Europe/Paris' })).toBe('Europe/Paris');
  });

  it('offers named zones only, America/Chicago among them', () => {
    expect(TIME_ZONES).toContain('America/Chicago');
    expect(TIME_ZONES).not.toContain('US/Eastern');
    expect(TIME_ZONES).not.toContain('EST');

    const html = renderToStaticMarkup(React.createElement(TimeZoneField, { value: 'America/Chicago', onChange: () => {} }));
    expect(html).toContain('Digest time zone');
    expect(html).toContain('value="America/Chicago"');
    expect(html).toContain('list="digest-time-zones"');
    expect((html.match(/<option /g) ?? []).length).toBe(TIME_ZONES.length);
  });
});

describe('Default digest time zone (SRS-408.8)', () => {
  it('creates a new resident\'s email preferences in America/New_York, with the first digest Sunday 6:00 PM Eastern', async () => {
    // A first save sends no time zone, so the row takes the table default.
    const created = await PUT(req('PUT', { upcoming: 'Individual', materials: 'Weekly digest', records: 'Both' }));

    expect(created.status).toBe(200);
    expect(db.rows.get('user-123')?.digest_time_zone).toBe('America/New_York');
    const body = await created.json();
    expect(body.timeZone).toBe('America/New_York');
    expect(body.nextDigestAt).toBe(NEXT_SUNDAY_6PM_EASTERN);
    expect(new Date(body.nextDigestAt).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'long', hour: 'numeric', minute: '2-digit' }))
      .toBe('Sunday 6:00 PM');
  });

  it('shows America/New_York and that first digest before anything is saved, without saving anything', async () => {
    const response = await GET(req('GET'));
    const body = await response.json();
    expect(body.timeZone).toBe('America/New_York');
    expect(body.nextDigestAt).toBe(NEXT_SUNDAY_6PM_EASTERN);
    expect(writes()).toEqual([]);
  });

  it('schedules the next digest from the saved time zone once the resident picks one', async () => {
    const response = await PUT(req('PUT', { upcoming: 'Both', materials: 'Both', records: 'Both', timeZone: 'America/Chicago' }));
    expect((await response.json()).nextDigestAt).toBe('2026-12-21T00:00:00.000Z'); // Sunday 6:00 PM Central
  });
});

describe('nextDigestAt (SRS-408.8)', () => {
  const at = (iso: string, zone = 'America/New_York') => nextDigestAt(zone, new Date(iso)).toISOString();

  it('is the coming Sunday at 6:00 PM in the digest time zone', () => {
    expect(at('2026-12-15T15:00:00Z')).toBe('2026-12-20T23:00:00.000Z'); // Tue 10 AM ET -> Sun 6 PM EST
    expect(at('2026-12-19T23:00:00Z')).toBe('2026-12-20T23:00:00.000Z'); // Sat 6 PM ET
  });

  it('is later the same day on a Sunday before 6:00 PM, and next week from 6:00 PM on', () => {
    expect(at('2026-12-20T22:59:00Z')).toBe('2026-12-20T23:00:00.000Z'); // Sun 5:59 PM
    expect(at('2026-12-20T23:00:00Z')).toBe('2026-12-27T23:00:00.000Z'); // Sun 6:00 PM exactly
    expect(at('2026-12-21T03:00:00Z')).toBe('2026-12-27T23:00:00.000Z'); // Sun 10 PM ET (already Monday in UTC)
  });

  it('follows daylight saving: 6:00 PM EDT on the Sunday clocks spring forward, EST on the Sunday they fall back', () => {
    expect(at('2026-03-07T17:00:00Z')).toBe('2026-03-08T22:00:00.000Z'); // Mar 8, 2026, 6 PM EDT
    expect(at('2026-10-31T16:00:00Z')).toBe('2026-11-01T23:00:00.000Z'); // Nov 1, 2026, 6 PM EST
  });

  it('uses the local day and hour of other time zones', () => {
    expect(at('2026-12-15T15:00:00Z', 'America/Chicago')).toBe('2026-12-21T00:00:00.000Z'); // Sun 6 PM CST
    expect(at('2026-12-15T15:00:00Z', 'Asia/Tokyo')).toBe('2026-12-20T09:00:00.000Z'); // Sun 6 PM JST
    expect(at('2026-12-20T08:00:00Z', 'Asia/Tokyo')).toBe('2026-12-20T09:00:00.000Z'); // Sun 5 PM JST, Sat in New York
    expect(at('2026-12-15T15:00:00Z', 'UTC')).toBe('2026-12-20T18:00:00.000Z');
  });
});

describe('Digest schedule display (SRS-408.9)', () => {
  const draw = (schedule: { timeZone: string; nextDigestAt: string; deliveryState: 'Active' | 'Paused' | 'Off' }) =>
    renderToStaticMarkup(React.createElement(DigestScheduleSummary, { schedule })).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

  it('shows America/New_York, the next Sunday 6:00 PM digest with that date\'s UTC offset, and Active', async () => {
    db.rows.set('user-123', {
      user_id: 'user-123', upcoming_delivery: 'Both', materials_delivery: 'Both', records_delivery: 'Both',
      delivery_state: 'Active', digest_time_zone: 'America/New_York',
    });

    const body = await (await GET(req('GET'))).json();
    expect(body).toMatchObject({ timeZone: 'America/New_York', nextDigestAt: NEXT_SUNDAY_6PM_EASTERN, deliveryState: 'Active' });

    const text = draw({ timeZone: body.timeZone, nextDigestAt: body.nextDigestAt, deliveryState: body.deliveryState });
    expect(text).toContain('Digest schedule');
    expect(text).toContain('Time zone America/New_York');
    expect(text).toContain('Next digest Sunday, December 20, 2026, 6:00 PM (UTC-05:00)');
    expect(text).toContain('Delivery Active');
  });

  it('returns Paused and Off as saved, and Active when there is no row or the value is unknown', async () => {
    for (const state of ['Paused', 'Off']) {
      db.rows.set('user-123', {
        user_id: 'user-123', upcoming_delivery: 'Both', materials_delivery: 'Both', records_delivery: 'Both',
        delivery_state: state, digest_time_zone: 'America/New_York',
      });
      expect((await (await GET(req('GET'))).json()).deliveryState).toBe(state);
    }
    // The route asks the database for the state, rather than relying on a default.
    const selected = db.calls.filter((call) => call.table === 'email_preferences' && call.method === 'select').map((call) => String(call.args[0]));
    expect(selected.every((columns) => columns.split(',').map((c) => c.trim()).includes('delivery_state'))).toBe(true);
    db.rows.clear();
    expect((await (await GET(req('GET'))).json()).deliveryState).toBe('Active');
    expect(deliveryStateFromRow({ delivery_state: 'Snoozed' })).toBe('Active');
    expect(deliveryStateFromRow(null)).toBe('Active');
  });

  it('shows Paused and Off with what they mean', () => {
    expect(draw({ timeZone: 'America/New_York', nextDigestAt: NEXT_SUNDAY_6PM_EASTERN, deliveryState: 'Paused' }))
      .toContain('Delivery Paused · No emails until the pause ends');
    expect(draw({ timeZone: 'America/New_York', nextDigestAt: NEXT_SUNDAY_6PM_EASTERN, deliveryState: 'Off' }))
      .toContain('Delivery Off · No emails are sent');
  });

  it('says Active emails start only after verification, and not to verified residents (SRS-407.6)', () => {
    const schedule = { timeZone: 'America/New_York', nextDigestAt: NEXT_SUNDAY_6PM_EASTERN, deliveryState: 'Active' as const };
    const drawn = (emailVerified: boolean) =>
      renderToStaticMarkup(React.createElement(DigestScheduleSummary, { schedule, emailVerified })).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    expect(drawn(false)).toContain('Delivery Active · Emails start once your email is verified');
    expect(drawn(true)).toContain('Delivery Active · Emails go out as chosen above');
  });

  it('gives the UTC offset of the digest\'s own date, so a summer digest shows daylight time', () => {
    expect(describeNextDigest('America/New_York', '2026-12-20T23:00:00Z')).toEqual({
      when: 'Sunday, December 20, 2026, 6:00 PM', offset: 'UTC-05:00',
    });
    expect(describeNextDigest('America/New_York', '2026-07-19T22:00:00Z')).toEqual({
      when: 'Sunday, July 19, 2026, 6:00 PM', offset: 'UTC-04:00',
    });
  });

  it('writes the offset the same way for every zone, including half hours and UTC', () => {
    expect(describeNextDigest('Asia/Kolkata', '2026-12-20T12:30:00Z')).toEqual({ when: 'Sunday, December 20, 2026, 6:00 PM', offset: 'UTC+05:30' });
    expect(describeNextDigest('America/St_Johns', '2026-12-20T21:30:00Z').offset).toBe('UTC-03:30');
    expect(describeNextDigest('UTC', '2026-12-20T18:00:00Z')).toEqual({ when: 'Sunday, December 20, 2026, 6:00 PM', offset: 'UTC+00:00' });
  });

  it('shows the saved schedule from the route, which changes only after a save', async () => {
    const saved = await (await PUT(req('PUT', { upcoming: 'Both', materials: 'Both', records: 'Both', timeZone: 'America/Chicago' }))).json();
    const text = draw({ timeZone: saved.timeZone, nextDigestAt: saved.nextDigestAt, deliveryState: saved.deliveryState });
    expect(text).toContain('Time zone America/Chicago');
    expect(text).toContain('Next digest Sunday, December 20, 2026, 6:00 PM (UTC-06:00)');
  });
});

describe('Email suppression (SRS-407.1, 407.2, 407.3)', () => {
  const choices = { upcoming: 'Both', materials: 'Weekly digest', records: 'Individual' };
  const friday = '2026-12-18T23:00:00.000Z';
  const load = async () => (await GET(req('GET'))).json();

  it('keeps the chosen types through Off, a reload and manual resume', async () => {
    await PUT(req('PUT', { ...choices, deliveryState: 'Off' }));
    expect(await load()).toMatchObject({ deliveryState: 'Off', choices });
    await PUT(req('PUT', { ...choices, deliveryState: 'Active' }));
    expect(await load()).toMatchObject({ deliveryState: 'Active', choices });
  });

  it('pauses through Thursday, then resumes at exactly Friday 6 PM Eastern without a write', async () => {
    await PUT(req('PUT', { ...choices, deliveryState: 'Paused', pausedUntil: friday }));
    vi.setSystemTime(new Date('2026-12-17T23:00:00Z'));
    expect(await load()).toMatchObject({ deliveryState: 'Paused', pausedUntil: friday });
    vi.setSystemTime(new Date(friday));
    db.calls.length = 0;
    expect(await load()).toMatchObject({ deliveryState: 'Active', choices });
    expect(writes()).toEqual([]);
  });

  it.each(['Active', 'Off'])('clears the pause deadline when switching to %s', async (deliveryState) => {
    await PUT(req('PUT', { ...choices, deliveryState: 'Paused', pausedUntil: friday }));
    await PUT(req('PUT', { ...choices, deliveryState }));
    expect(db.rows.get('user-123')).toMatchObject({ delivery_state: deliveryState, paused_until: null });
  });

  it.each([
    { deliveryState: 'Other' }, { deliveryState: 'Paused' }, { pausedUntil: friday },
    { deliveryState: 'Off', pausedUntil: friday },
    ...['invalid', '2026-12-18T18:00', '2027-02-30T12:00:00.000Z', NOW.toISOString()].map(pausedUntil => ({ deliveryState: 'Paused', pausedUntil })),
  ])('rejects invalid changes without writing %j', async (change) => {
    expect((await PUT(req('PUT', { ...choices, ...change }))).status).toBe(400);
    expect(writes()).toEqual([]);
  });
});

describe('Email submission (SRS-407.1–3)', () => {
  const choices = { upcoming: 'Both', materials: 'Weekly digest', records: 'Individual' };
  const friday = '2026-12-18T23:00:00.000Z';

  it.each(['Off', 'Paused'] as const)('blocks both kinds while %s and uses the saved choices on resume', async (state) => {
    const client = getSupabaseClient()!;
    const submit = vi.fn(async () => 'Accepted' as const);
    const send = (kind: EmailTypeKey | 'digest') => submitResidentEmail(
      client, 'user-123', kind === 'digest' ? { kind, digestId: 1 } : { kind, alertId: 1 }, submit,
    );
    await PUT(req('PUT', { ...choices, deliveryState: state, ...(state === 'Paused' ? { pausedUntil: friday } : {}) }));
    vi.setSystemTime(new Date('2026-12-17T23:00:00Z'));
    await send('upcoming');
    await send('digest');
    expect(submit).not.toHaveBeenCalled();

    if (state === 'Off') await PUT(req('PUT', { ...choices, deliveryState: 'Active' }));
    else vi.setSystemTime(new Date(friday));
    await send('materials');
    expect(submit).not.toHaveBeenCalled();
    await send('digest');
    expect(submit).toHaveBeenCalledWith(['upcoming', 'materials'], 'resident@example.com', expect.any(AbortSignal));
    await send('records');
    expect(submit).toHaveBeenLastCalledWith(['records'], 'resident@example.com', expect.any(AbortSignal));
  });

  it('does not send when the preference lookup fails', async () => {
    db.results['email_preferences.select'] = { error: dbError };
    const submit = vi.fn();
    await expect(submitResidentEmail(getSupabaseClient()!, 'user-123', { kind: 'digest', digestId: 1 }, submit)).rejects.toThrow();
    expect(submit).not.toHaveBeenCalled();
  });
});
