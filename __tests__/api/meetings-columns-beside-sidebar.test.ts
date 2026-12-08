import { createRequire } from 'node:module';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Meeting, MeetingTown, MeetingsListState } from '../../app/(app)/meetings/useMeetingsList';

// Bug, MS, Meeting titles squeezed beside the sidebar (#896): from 768px (md) the
// sidebar takes 240px, and the Meetings list's fixed Date & time and Materials
// columns left the Meeting column almost no width, so titles showed one letter
// per line (0px wide at 800px, 9px at 871px on the live site). PR #891 moved the
// columns to 1024px (lg), which hid the column headings from 768px to 1023px.
// Now the columns and their headings show from md, in a compact form until lg:
// no date tile and no arrow, 16px padding, and 128px Date & time and Materials
// columns.

const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};

const hooks = vi.hoisted(() => ({ state: { status: 'loading' } as MeetingsListState }));
vi.mock('../../app/(app)/meetings/useMeetingsList', () => ({ useMeetingsList: () => hooks.state }));
vi.mock('../../app/admin/retrieval/useIsAdministrator', () => ({ useIsAdministrator: () => false }));
vi.mock('../../app/(app)/meetings/meetingsByDate', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../app/(app)/meetings/meetingsByDate')>();
  return { ...actual, splitMeetingsByDate: <T>(meetings: T[]) => ({ upcoming: meetings, past: [] as T[] }) };
});

import MeetingsPage from '../../app/(app)/meetings/page';

const SALEM: MeetingTown = { town_id: 1, name: 'Salem', meeting_time_zone: 'America/New_York' };
const MEETING: Meeting = {
  meeting_id: 7, town_id: 1, title: 'Town-School Partnership Remote Meeting', source_body_name: 'Town / School Partnership Committee',
  source_start_time: null, start_at: '2026-12-07T21:00:00+00:00', location: null, online_link: null,
  source_url: 'https://example.com/meeting', document_count: 2,
};

function render(): string {
  vi.stubGlobal('React', React);
  hooks.state = { status: 'loaded', towns: [SALEM], meetings: [MEETING], followedTownIds: [1] };
  return renderToStaticMarkup(React.createElement(MeetingsPage));
}

const classes = (attributes: string) => (attributes.match(/class="([^"]*)"/)?.[1] ?? '').split(/\s+/);

// The column headings row and its five cells.
function header(markup: string) {
  const row = markup.match(/<div class="([^"]*)"><span class="[^"]*w-14[\s\S]*?<\/div>/);
  const cells = Array.from(row![0].matchAll(/<span class="([^"]*)"[^>]*>([^<]*)<\/span>/g), ([, cls, text]) => ({ cls: cls.split(/\s+/), text }));
  return { cls: row![1].split(/\s+/), cells };
}

// The meeting row's link, date tile, column wrapper, Date & time and Materials cells, and arrow.
function row(markup: string) {
  const li = markup.match(/<li\b[^>]*>([\s\S]*?)<\/li>/)![1];
  const tags = Array.from(li.matchAll(/<(a|div|svg)\b([^>]*)>/g), ([, tag, attributes]) => ({ tag, cls: classes(attributes) }));
  const link = tags.find((t) => t.tag === 'a')!.cls;
  const tile = tags.find((t) => t.cls.includes('w-14'))!.cls;
  const columns = tags.find((t) => t.cls.includes('flex-col') && t.cls.includes('flex-1'))!.cls;
  const date = tags.find((t) => t.cls.includes('text-sm') && t.cls.includes('md:w-32'))!.cls;
  const materials = tags.find((t) => t.tag === 'div' && !t.cls.includes('text-sm') && t.cls.includes('md:w-32'))!.cls;
  const arrow = tags.filter((t) => t.tag === 'svg').pop()!.cls;
  return { link, tile, columns, date, materials, arrow };
}

// Width classes by breakpoint; an unprefixed width in the headings row applies from md,
// since the row is hidden below md.
const widths = (cls: string[]) =>
  cls.filter((c) => /^(md:|lg:|xl:)?w-\d+$/.test(c)).map((c) => (c.includes(':') ? c : `md:${c}`)).sort();

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Meetings list beside the sidebar', () => {
  it('shows the Meeting, Date & time and Materials headings from md, wherever the sidebar shows', () => {
    const { cls, cells } = header(render());

    expect(cls).toEqual(expect.arrayContaining(['hidden', 'md:flex']));
    expect(cls).not.toContain('lg:flex');
    expect(cells.map((cell) => cell.text)).toEqual(['', 'Meeting', 'Date &amp; time', 'Materials', '']);
  });

  it('lays a row out in columns from md; below that (phones, no sidebar) it stacks', () => {
    const { link, columns } = row(render());

    expect(columns).toEqual(expect.arrayContaining(['flex-col', 'md:flex-row']));
    expect(link).toContain('md:items-center');
  });

  it('keeps rows compact from md to lg: no date tile, no arrow and 16px padding, in the headings too', () => {
    const markup = render();
    const { tile, arrow, link } = row(markup);
    const { cls, cells } = header(markup);

    expect(tile).toEqual(expect.arrayContaining(['md:hidden', 'lg:flex']));
    expect(arrow).toEqual(expect.arrayContaining(['hidden', 'lg:block']));
    expect(cells[0].cls).toEqual(expect.arrayContaining(['hidden', 'lg:block']));
    expect(cells[4].cls).toEqual(expect.arrayContaining(['hidden', 'lg:block']));
    expect(link).toEqual(expect.arrayContaining(['p-4', 'lg:px-6', 'lg:py-5']));
    expect(cls).toEqual(expect.arrayContaining(['px-4', 'lg:px-6']));
  });

  it('makes Date & time 128px, then 160px at lg and 192px at xl, and Materials 128px, then 144px at xl', () => {
    const { date, materials } = row(render());

    expect(widths(date)).toEqual(['lg:w-40', 'md:w-32', 'xl:w-48']);
    expect(widths(materials)).toEqual(['md:w-32', 'xl:w-36']);
  });

  it('keeps the headings in line with the row columns at md, lg and xl', () => {
    const markup = render();
    const { cls: headerClasses, cells } = header(markup);
    const { link, columns, date, materials } = row(markup);

    expect(widths(cells[2].cls)).toEqual(widths(date));
    expect(widths(cells[3].cls)).toEqual(widths(materials));
    // The same gaps: 16px, then 24px from xl, in the headings, around the columns and between them.
    for (const cls of [headerClasses, link]) expect(cls).toEqual(expect.arrayContaining(['gap-4', 'xl:gap-6']));
    expect(columns).toEqual(expect.arrayContaining(['md:gap-4', 'xl:gap-6']));
  });
});
