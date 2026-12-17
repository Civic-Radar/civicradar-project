// How the Preferences cards (towns, topics, email) read a response from their
// routes, now shared in lib/preferenceForm.ts. Each case matches what the cards
// did on their own before (refactor, no behavior change).
import { createRequire } from 'node:module';
import * as React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import OptionBox from '../../app/(app)/preferences/OptionBox';
import { readResponse } from '../../lib/preferenceForm';

const towns = (data: Record<string, unknown>) => (data.towns as unknown[] | undefined) ?? [];
const choices = (data: Record<string, unknown>) => (data.choices ? data.choices : null);
const FALLBACK = 'Your followed towns could not be loaded. Please try again.';

describe('readResponse', () => {
  it('reads the value from a successful response', () => {
    expect(readResponse({ status: 200, ok: true }, { towns: [{ town_id: 1 }] }, towns, FALLBACK, true)).toEqual({
      kind: 'ok',
      value: [{ town_id: 1 }],
    });
  });

  it('treats a successful response with no list as an empty list (towns and topics)', () => {
    expect(readResponse({ status: 200, ok: true }, {}, towns, FALLBACK, true)).toEqual({ kind: 'ok', value: [] });
  });

  it('treats a successful response with no choices as an error (email)', () => {
    expect(readResponse({ status: 200, ok: true }, {}, choices, FALLBACK, true)).toEqual({ kind: 'error', message: FALLBACK });
  });

  it('means signed out on a 401 when the card handles signing in (towns, email)', () => {
    expect(readResponse({ status: 401, ok: false }, { error: 'Unauthorized' }, towns, FALLBACK, true)).toEqual({ kind: 'signedOut' });
  });

  it("shows the route's error on a 401 when the card leaves signing in to towns (topics)", () => {
    expect(readResponse({ status: 401, ok: false }, { error: 'Unauthorized' }, towns, FALLBACK, false)).toEqual({
      kind: 'error',
      message: 'Unauthorized',
    });
  });

  it("shows the route's error message, or the card's own when the route gave none", () => {
    expect(readResponse({ status: 500, ok: false }, { error: 'Database is down.' }, towns, FALLBACK, true)).toEqual({
      kind: 'error',
      message: 'Database is down.',
    });
    expect(readResponse({ status: 500, ok: false }, {}, towns, FALLBACK, true)).toEqual({ kind: 'error', message: FALLBACK });
    expect(readResponse({ status: 500, ok: false }, null, towns, FALLBACK, true)).toEqual({ kind: 'error', message: FALLBACK });
  });
});

// OptionBox replaced the same <label> written out in TownOption, TopicOption,
// and the email choices. These pin its classes to what those labels had.
const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};

const BOX = 'flex min-h-12 items-center gap-3 rounded-md border border-line p-3 text-sm text-fg has-[:checked]:border-line-strong has-[:checked]:bg-accent-wash/50';

describe('OptionBox', () => {
  beforeEach(() => vi.stubGlobal('React', React));

  it('keeps the bordered box that tints when checked, with a pointer cursor', () => {
    expect(renderToStaticMarkup(React.createElement(OptionBox, { children: 'Salem' }))).toBe(`<label class="${BOX} cursor-pointer">Salem</label>`);
  });

  it('shows a plain cursor on a locked (shared) choice', () => {
    expect(renderToStaticMarkup(React.createElement(OptionBox, { locked: true, children: 'Salem' }))).toBe(`<label class="${BOX} cursor-default">Salem</label>`);
  });

  it('can line its content up at the top, for choices with a hint underneath', () => {
    expect(renderToStaticMarkup(React.createElement(OptionBox, { align: 'start', children: 'Both' }))).toContain('flex min-h-12 items-start gap-3');
  });
});
