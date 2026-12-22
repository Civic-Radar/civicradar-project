import { SHORT_SUMMARY_MAX, shortSummary } from '../../lib/shortSummary';

const OPENING = 'This is the agenda for the Planning Board meeting on Tuesday, December 22, 2026, at 7:00 PM.';

describe('Shortened digest summary (SRS-408.13)', () => {
  it('skips the opening sentence, which only names the document', () => {
    expect(shortSummary(`${OPENING} The board will vote on the budget.`)).toBe('The board will vote on the budget.');
  });

  it('keeps a summary of one sentence', () => {
    expect(shortSummary('  The board will vote\n on the budget.  ')).toBe('The board will vote on the budget.');
  });

  it('keeps an opening sentence that says the meeting was canceled', () => {
    const canceled = 'The Finance Subcommittee agenda for November 18 was canceled for lack of quorum.';
    expect(shortSummary(`${canceled} The meeting was to be remote.`)).toBe(`${canceled} The meeting was to be remote.`);
  });

  it('keeps the whole sentences that fit when they fill at least half the space', () => {
    const first = `The board will review ${'plans '.repeat(16)}today.`;
    expect(shortSummary(`${OPENING} ${first} ${'More detail follows here '.repeat(8)}.`)).toBe(first);
  });

  it('cuts after a word, with an ellipsis, when the whole sentences say too little', () => {
    const short = shortSummary(`${OPENING} Six members attended. The council approved ${'several licenses and '.repeat(20)}more.`);
    expect(short).toMatch(/^Six members attended\. The council approved .*(several|licenses|and)…$/);
    expect(short.length).toBeLessThanOrEqual(SHORT_SUMMARY_MAX);
    expect(short.length).toBeGreaterThan(SHORT_SUMMARY_MAX - 15);
  });

  it('never passes the limit, even without a space to cut at', () => {
    expect(shortSummary('x'.repeat(500))).toHaveLength(SHORT_SUMMARY_MAX);
  });

  it.each([
    'Parking changes at 93 St. Paul Street are listed.',
    'The hearing covers M.G.L. Chapter 40A cases.',
    'The council would discuss Durham v. City of Medford.',
  ])('does not end a sentence at an abbreviation: %s', (sentence) => {
    expect(shortSummary(`${sentence} A vote is expected.`)).toBe('A vote is expected.');
  });

  it('ends a sentence at P.M. before a new one', () => {
    expect(shortSummary('The council met at 7:00 P.M. The budget passed.')).toBe('The budget passed.');
  });
});
