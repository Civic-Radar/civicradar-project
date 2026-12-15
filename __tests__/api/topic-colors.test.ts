// Team add-on, YA: each topic has its own color wherever its tag appears.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TOPIC_TONES, topicClass, topicDotClass, topicTone } from '../../lib/topicColors';

const CATALOG = [
  'Housing',
  'Transportation & Parking',
  'Zoning & Land Use',
  'Environment',
  'Parks & Recreation',
  'Public Safety',
  'School Budget',
  'Taxes & Municipal Budget',
];
const css = readFileSync('app/globals.css', 'utf8');

describe('topic colors', () => {
  it("gives each of the catalog's eight topics a different color", () => {
    const tones = CATALOG.map(topicTone);
    expect(new Set(tones).size).toBe(8);
    expect(topicTone('Housing')).toBe('rust');
    expect(topicTone('School Budget')).toBe('violet');
  });

  it('ignores letter case and spaces around the name', () => {
    expect(topicTone('  housing ')).toBe(topicTone('Housing'));
  });

  it('gives any other topic the same color every time', () => {
    const tone = topicTone('Libraries');
    expect(TOPIC_TONES).toContain(tone);
    expect(topicTone('Libraries')).toBe(tone);
    expect(topicClass('Libraries')).toBe(`topic-${tone}`);
    expect(topicDotClass('Libraries')).toBe(`topic-dot-${tone}`);
  });

  it('has a light and a dark version of every color, for tags and dots', () => {
    for (const tone of TOPIC_TONES) {
      expect(css).toContain(`.topic-${tone} {`);
      expect(css).toContain(`.topic-dot-${tone} {`);
      expect(css).toContain(`:root[data-theme='dark'] .topic-${tone} {`);
      expect(css).toContain(`:root[data-theme='dark'] .topic-dot-${tone} {`);
    }
  });

  it('passes WCAG AA (4.5:1) for small text in both themes', () => {
    const luminance = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const pairs = [...css.matchAll(/\.topic-[a-z]+ \{ background-color: (#[0-9a-f]{6}); color: (#[0-9a-f]{6}); \}/g)];
    expect(pairs).toHaveLength(16);
    for (const [, bg, fg] of pairs) {
      const [a, b] = [luminance(bg), luminance(fg)].sort((x, y) => y - x);
      expect((a + 0.05) / (b + 0.05)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('is used on the dashboard, meeting details, profile and preferences', () => {
    expect(readFileSync('app/(app)/dashboard/DashboardMeetings.tsx', 'utf8')).toContain('className={topicClass(tag.topic)}');
    expect(readFileSync('app/(app)/meetings/[id]/page.tsx', 'utf8')).toContain('${topicClass(tag.topic)}');
    expect(readFileSync('app/(app)/profile/page.tsx', 'utf8')).toContain('${topicClass(name)}');
    expect(readFileSync('app/(app)/preferences/TopicOption.tsx', 'utf8')).toContain('${topicDotClass(topic.name)}');
  });
});
