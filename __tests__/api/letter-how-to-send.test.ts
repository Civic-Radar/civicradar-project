// Team add-on, YA: "How to send it" on the letter page (see also letter-send-info.test.ts). With a listed
// email: an Email button (mailto with subject and letter) and any phone. With
// no contact: "Can't find … contact in Civic Radar?" and the usual ways to reach
// the board: written public comment, the clerk's office, speaking at the meeting.
import { createRequire } from 'node:module';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mailtoLink, sendInfo } from '../../lib/letters';

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => React.createElement('a', { href, ...rest }, children),
}));
const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};
import HowToSend from '../../app/(app)/letters/HowToSend';

const NOW = Date.parse('2026-12-15T12:00:00Z');
const base = {
  officialName: 'Alice Merkl',
  email: null as string | null,
  phone: null as string | null,
  bodyName: 'Salem City Council',
  townName: 'Salem',
  meetingId: 1192,
  meetingTitle: 'City Council Regular Meeting',
  meetingDate: '12/17/2026 7:00 PM ET',
  startAt: '2026-12-18T00:00:00Z',
  location: 'City Hall, 93 Washington St',
  sourceUrl: 'https://salemma.portal.civicclerk.com/event/1/overview',
  now: NOW,
};
const LETTER = 'Dear Councilor Merkl,\n\nI support the bike lanes.\n\nSincerely,\n[Your name]';
const render = (info: ReturnType<typeof sendInfo>) => renderToStaticMarkup(React.createElement(HowToSend, { send: info, letter: LETTER }));

beforeEach(() => vi.stubGlobal('React', React));
afterEach(() => vi.unstubAllGlobals());

describe('when no contact is listed (most officials)', () => {
  it("says the contact isn't in Civic Radar and gives the three usual ways", () => {
    const html = render(sendInfo(base));
    expect(html).toContain('Can&#x27;t find Alice Merkl&#x27;s contact in Civic Radar?');
    expect(html).toContain('Send it as a written public comment');
    expect(html).toContain('Comment</span> button next to an agenda item');
    expect(html).toContain('email it to the clerk or staff contact listed on the agenda');
    expect(html).toContain('Many boards set a deadline');
    expect(html).toContain('Ask the City Clerk&#x27;s office to pass it on');
    expect(html).toContain('Read it at the meeting');
    expect(html).toContain('12/17/2026 7:00 PM ET, City Hall, 93 Washington St');
    expect(html).toContain('href="https://salemma.portal.civicclerk.com/event/1/overview"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('href="/meetings/1192"');
    expect(html).not.toContain('mailto:');
  });

  it('points to the next meeting when this one has passed, and says Town Clerk for a town', () => {
    const html = render(sendInfo({ ...base, townName: 'Brookline', bodyName: 'Select Board', startAt: '2026-12-01T00:00:00Z' }));
    expect(html).toContain('Read it at the next meeting');
    expect(html).toContain('This meeting has passed');
    expect(html).toContain('Ask the Town Clerk');
  });

  it("drops a link that isn't a web address", () => {
    expect(sendInfo({ ...base, sourceUrl: 'javascript:alert(1)' }).sourceUrl).toBeNull();
    expect(render(sendInfo({ ...base, sourceUrl: null }))).not.toContain('Meeting on Salem');
  });
});

describe('when the documents list a contact', () => {
  it('shows an Email button with the subject and letter, and the phone', () => {
    const html = render(sendInfo({ ...base, email: 'amerkl@salem.com', phone: '(978) 555-0142' }));
    expect(html).toContain('Email Alice Merkl');
    expect(html).toMatch(/href="mailto:amerkl%40salem\.com\?subject=Regarding%3A%20City%20Council%20Regular%20Meeting%2C%2012%2F17%2F2026%207%3A00%20PM%20ET&amp;body=Dear%20Councilor%20Merkl/);
    expect(html).toContain('href="tel:9785550142"');
    expect(html).toContain('You can also send it as a written public comment');
    expect(html).not.toContain('Can&#x27;t find');
  });

  it('ignores an email that is not an address', () => {
    expect(sendInfo({ ...base, email: 'see website' }).email).toBeNull();
  });

  it('keeps very long letters out of the email link and says the full letter is on the clipboard', () => {
    const link = mailtoLink('a@b.co', 'Hi', 'x'.repeat(5000));
    expect(link.length).toBeLessThan(2000);
    expect(decodeURIComponent(link)).toContain('The full letter is on your clipboard');
  });
});
