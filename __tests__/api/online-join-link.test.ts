import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchMeetingRecordings, fetchMeetings, isMeetingJoinLink } from '../../lib/sources/civicclerk';

// SRS-220.3: a meeting's online participation link is stored when the source provides
// it. Brookline's live listing (checked 2026-12-17) puts Zoom join links in
// externalMediaUrl, the same field it uses for recordings (SRS-220.10): join links use
// /j/, recordings /rec/. Salem leaves the field empty. The links below are invented,
// with the same shapes.
const FIRST_URL = 'https://town-a.api.civicclerk.com/v1/Events?$orderby=startDateTime desc';

const JOIN = 'https://town-a-org.zoom.us/j/92194515211?pwd=abc123';
const RECORDING = 'https://town-a.zoomgov.com/rec/share/abcdef';

function event(id: number, externalMediaUrl: string | null | undefined) {
  return { id, eventName: `Meeting ${id}`, startDateTime: '2026-12-10T19:00:00Z', publishedFiles: [], externalMediaUrl };
}

function stubEvents(events: unknown[]) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request) => {
      if (String(input) !== FIRST_URL) throw new Error(`Unexpected URL: ${String(input)}`);
      return new Response(JSON.stringify({ value: events }), { status: 200 });
    }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('isMeetingJoinLink (SRS-220.3)', () => {
  it.each([
    'https://town-a-org.zoom.us/j/92194515211?pwd=abc',
    'https://zoom.us/j/4807989970#success',
    'https://us02web.zoom.us/w/123456',
    'https://town-a.zoomgov.com/j/1612345678',
    'https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc/0',
    'https://town-a.webex.com/meet/clerk',
    'https://town-a.webex.com/town-a/j.php?MTID=m123',
  ])('counts %s as a join link', (url) => {
    expect(isMeetingJoinLink(new URL(url))).toBe(true);
  });

  it.each([
    RECORDING,
    'https://town-a-org.zoom.us/rec/play/xyz',
    'https://www.youtube.com/watch?v=abc',
    'https://youtu.be/abc?t=970',
    'https://town-a-interactive.org/school-committee-meeting/',
    'https://evilzoom.us/j/123',
    'https://url.us.m.mimecastprotect.com/s/abc?domain=us02web.zoom.us',
    'https://teams.microsoft.com/l/channel/abc',
  ])('does not count %s as a join link', (url) => {
    expect(isMeetingJoinLink(new URL(url))).toBe(false);
  });
});

describe('CivicClerk client: online participation link (SRS-220.3)', () => {
  it('stores a join link in the media field as the online link, trimmed', async () => {
    stubEvents([event(1, `  ${JOIN}  `)]);

    const [m] = (await fetchMeetings('town-a', 5)).meetings;

    expect(m.onlineLink).toBe(JOIN);
  });

  it('stores no online link for a recording, another link, an empty field or a non-link', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    stubEvents([event(1, RECORDING), event(2, 'https://youtu.be/abc'), event(3, ''), event(4, null), event(5, 'Remote via Zoom')]);

    const { meetings } = await fetchMeetings('town-a', 5);

    expect(meetings.map((m) => m.onlineLink)).toEqual([null, null, null, null, null]);
  });

  it('keeps a join link out of the recordings and still lists real recordings', async () => {
    stubEvents([event(1, JOIN), event(2, RECORDING)]);

    const listing = await fetchMeetingRecordings('town-a', 5);

    expect(listing.recordingsByMeeting.get('1')).toEqual([]);
    expect(listing.recordingsByMeeting.get('2')).toEqual([{ recordingUrl: RECORDING }]);
  });
});
