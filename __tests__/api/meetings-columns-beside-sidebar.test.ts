import { createRequire } from 'node:module';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Meeting, MeetingTown, MeetingsListState } from '../../app/(app)/meetings/useMeetingsList';

// Bug, MS, Meeting titles squeezed beside the sidebar: from 768px (md) the
// sidebar takes 240px, and the Meetings list's fixed Date & time and Materials
// columns left the Meeting column almost no width, so titles showed one letter
// per line (0px wide at 800px, 9px at 871px on the live site). The column
// layout now starts at 1024px (lg), with narrower fixed columns until 1280px (xl).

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
  const row = markup.match(/<div class="([^"]*)"><span class="w-14[\s\S]*?<\/div>/);
  const cells = Array.from(row![0].matchAll(/<span class="([^"]*)"[^>]*>([^<]*)<\/span>/g), ([, cls, text]) => ({ cls: cls.split(/\s+/), text }));
  return { cls: row![1].split(/\s+/), cells };
}

// The meeting row's link, its column wrapper and the Date & time and Materials cells.
function row(markup: string) {
  const li = markup.match(/<li\b[^>]*>([\s\S]*?)<\/li>/)![1];
  const divs = Array.from(li.matchAll(/<(a|div|svg)\b([^>]*)>/g), ([, tag, attributes]) => ({ tag, cls: classes(attributes) }));
  const link = divs.find((d) => d.tag === 'a')!.cls;
  const columns = divs.find((d) => d.cls.includes('flex-col') && d.cls.includes('flex-1'))!.cls;
  const date = divs.find((d) => d.cls.includes('text-sm') && d.cls.some((c) => /w-\d+$/.test(c)))!.cls;
  const materials = divs.filter((d) => d.tag === 'div' && d.cls.some((c) => /^lg:w-32$|^md:w-36$/.test(c)))[0]?.cls ?? [];
  const arrow = divs.filter((d) => d.tag === 'svg').pop()!.cls;
  return { link, columns, date, materials, arrow };
}

const widths = (cls: string[]) => cls.filter((c) => /^(lg:|xl:)?w-\d+$/.test(c)).map((c) => (c.includes(':') ? c : `lg:${c}`)).sort();

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Meetings list beside the sidebar', () => {
  it('shows the column headings only from lg, where the columns fit beside the sidebar', () => {
    const { cls } = header(render());

    expect(cls).toContain('hidden');
    expect(cls).toContain('lg:flex');
    expect(cls).not.toContain('md:flex');
  });

  it('lays a row out in columns only from lg; below that it stacks, as on a phone', () => {
    const { columns, arrow } = row(render());

    expect(columns).toEqual(expect.arrayContaining(['flex-col', 'lg:flex-row']));
    expect(columns.some((c) => c.startsWith('md:'))).toBe(false);
    expect(arrow).toContain('lg:block');
    expect(arrow).not.toContain('md:block');
  });

  it('keeps the Date & time and Materials columns narrower at lg and full width from xl', () => {
    const { date, materials } = row(render());

    expect(date).toEqual(expect.arrayContaining(['lg:w-40', 'lg:shrink-0', 'xl:w-48']));
    expect(materials).toEqual(expect.arrayContaining(['lg:w-32', 'lg:shrink-0', 'xl:w-36']));
  });

  it('keeps the headings in line with the row columns at lg and xl', () => {
    const markup = render();
    const { cls: headerClasses, cells } = header(markup);
    const { link, columns, date, materials } = row(markup);

    expect(cells.map((cell) => cell.text)).toEqual(['', 'Meeting', 'Date &amp; time', 'Materials', '']);
    expect(widths(cells[2].cls)).toEqual(widths(date));
    expect(widths(cells[3].cls)).toEqual(widths(materials));
    // The same gaps: 16px at lg, 24px from xl, in the headings, between tile, columns
    // and arrow, and between the columns.
    for (const cls of [headerClasses, link]) expect(cls).toEqual(expect.arrayContaining(['gap-4', 'xl:gap-6']));
    expect(columns).toEqual(expect.arrayContaining(['lg:gap-4', 'xl:gap-6']));
  });
});
