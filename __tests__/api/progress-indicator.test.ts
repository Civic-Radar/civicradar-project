// Tests for SRS-306.2, AO, Progress indicator:
// "The system shall display a progress indicator while an extraction's status is
//  Queued or Processing."
//
// Acceptance: Given an extraction's status is Queued, When the user views the
// request, Then a progress indicator is visible. Given an extraction's status is
// Completed, When the user views the request, Then no progress indicator is
// visible.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import * as React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExtractionStatus } from '../../lib/extractions';

const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};

import ExtractionStatusBadge from '../../app/components/ExtractionStatusBadge';

beforeEach(() => {
  vi.stubGlobal('React', React);
});

const badge = (status: ExtractionStatus) => renderToStaticMarkup(React.createElement(ExtractionStatusBadge, { status }));
const hasIndicator = (html: string) => html.includes('data-testid="progress-indicator"');

describe('SRS-306.2: a progress indicator while the extraction is running', () => {
  it('a Queued extraction shows the progress indicator (acceptance example 1)', () => {
    expect(hasIndicator(badge('Queued'))).toBe(true);
  });

  it('a Processing extraction shows the progress indicator', () => {
    expect(hasIndicator(badge('Processing'))).toBe(true);
  });

  it('a Completed extraction shows no progress indicator (acceptance example 2)', () => {
    expect(hasIndicator(badge('Completed'))).toBe(false);
  });

  it('a Failed extraction shows no progress indicator', () => {
    expect(hasIndicator(badge('Failed'))).toBe(false);
  });

  it('the indicator spins, and keeps the status text next to it', () => {
    const html = badge('Processing');
    expect(html).toContain('animate-spin');
    expect(html).toContain('>Processing</span>');
  });

  it('the spin stops for users who ask for reduced motion', () => {
    expect(badge('Queued')).toContain('motion-safe:animate-spin');
    expect(badge('Queued')).not.toMatch(/class="[^"]*(?<!:)animate-spin/);
  });

  it('screen readers hear that it is in progress', () => {
    expect(badge('Queued')).toContain('aria-label="In progress"');
  });

  it('the request page shows the status with the indicator', () => {
    const page = readFileSync(join(process.cwd(), 'app/(app)/extractions/[id]/page.tsx'), 'utf8');
    expect(page).toContain('<ExtractionStatusBadge status={extraction.status} testId="extraction-status" />');
  });

  it('"My extraction requests" shows the indicator on each running request', () => {
    const page = readFileSync(join(process.cwd(), 'app/(app)/extract/page.tsx'), 'utf8');
    expect(page).toContain('<ExtractionStatusBadge status={e.status} />');
  });

  it('the request page keeps checking the status, so the indicator goes away when it finishes', () => {
    const page = readFileSync(join(process.cwd(), 'app/(app)/extractions/[id]/page.tsx'), 'utf8');
    expect(page).toContain('if (!token || !extraction || !isInProgress(extraction.status)) return;');
    expect(page).toContain('setInterval(() => load(token), REFRESH_MS)');
  });
});
