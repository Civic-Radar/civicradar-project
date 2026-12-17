import { beforeEach, describe, expect, it, vi } from 'vitest';

// SRS-204.6: a stored PDF over MAX_PDF_BYTES is summarized from a
// time-limited link the AI service downloads, not from the file encoded into
// the request. Attempts, the file read and the summarizer are mocked.
const mocks = vi.hoisted(() => ({
  readStoredPdf: vi.fn(),
  summarizeDocument: vi.fn(),
  finishAttempt: vi.fn(),
  createSignedUrl: vi.fn(),
}));

vi.mock('../../lib/summaries/attempts', () => ({
  claimAttempt: vi.fn(async (_supabase: unknown, attempt: unknown) => attempt),
  finishAttempt: mocks.finishAttempt,
  insertFirstAttempt: vi.fn(),
  isAbandoned: vi.fn(() => false),
}));
// A small stand-in for the 20 MB limit, so the tests need no 20 MB arrays.
vi.mock('../../lib/summaries/readStoredPdf', () => ({ readStoredPdf: mocks.readStoredPdf, MAX_PDF_BYTES: 1000 }));
vi.mock('../../lib/summaries/summarize', () => ({ summarizeDocument: mocks.summarizeDocument }));

import { PDF_LINK_SECONDS, runSummaryJob } from '../../lib/summaries/runSummaryJob';

const ATTEMPT = { attemptId: 7, documentId: 42, startedAt: '2026-12-16T10:00:00.000Z', claimedAt: null };
const DOCUMENT = {
  document_id: 42,
  town_id: 1,
  source_file_id: '5001',
  title: 'City Council Packet',
  document_type: 'Packet',
  storage_path: '1/5001.pdf',
  mime_type: 'application/pdf',
  summary_status: 'Pending',
};
const SIGNED_URL = 'https://storage.example.test/signed/1/5001.pdf?token=LINK-MARKER';

function fakeSupabase() {
  const row = (table: string) => (table === 'documents' ? DOCUMENT : { name: 'Salem' });
  return {
    from: (table: string) => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row(table), error: null }) }) }),
    }),
    storage: { from: vi.fn(() => ({ createSignedUrl: mocks.createSignedUrl })) },
  } as never;
}

function stored(sizeBytes: number) {
  return { ok: true, pdfBytes: new Uint8Array(sizeBytes), sizeBytes, path: '1/5001.pdf' };
}

describe('runSummaryJob with a PDF over MAX_PDF_BYTES (SRS-204.6)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.finishAttempt.mockResolvedValue('closed');
    mocks.summarizeDocument.mockResolvedValue({ ok: true, text: 'A summary.', wordCount: 2 });
    mocks.createSignedUrl.mockResolvedValue({ data: { signedUrl: SIGNED_URL }, error: null });
  });

  it('sends a link to the stored PDF, valid for the stale window, and stores the summary', async () => {
    mocks.readStoredPdf.mockResolvedValue(stored(1001));

    const outcome = await runSummaryJob(fakeSupabase(), ATTEMPT);

    expect(mocks.createSignedUrl).toHaveBeenCalledWith('1/5001.pdf', PDF_LINK_SECONDS);
    expect(PDF_LINK_SECONDS).toBe(15 * 60);
    expect(mocks.summarizeDocument).toHaveBeenCalledWith(
      expect.objectContaining({ pdfUrl: SIGNED_URL, documentType: 'Packet', title: 'City Council Packet', townName: 'Salem' }),
    );
    expect(mocks.finishAttempt).toHaveBeenCalledWith(expect.anything(), ATTEMPT, {
      outcome: 'Succeeded',
      summaryText: 'A summary.',
    });
    expect(outcome.kind).toBe('succeeded');
  });

  it('never logs the link', async () => {
    mocks.readStoredPdf.mockResolvedValue(stored(1001));

    await runSummaryJob(fakeSupabase(), ATTEMPT);

    const logged = [...vi.mocked(console.log).mock.calls, ...vi.mocked(console.error).mock.calls].flat().join(' ');
    expect(logged).not.toContain('LINK-MARKER');
  });

  it('sends a PDF of exactly MAX_PDF_BYTES as before, with no link', async () => {
    mocks.readStoredPdf.mockResolvedValue(stored(1000));

    await runSummaryJob(fakeSupabase(), ATTEMPT);

    expect(mocks.createSignedUrl).not.toHaveBeenCalled();
    expect(mocks.summarizeDocument.mock.calls[0][0]).not.toHaveProperty('pdfUrl');
  });

  it('fails the attempt at the read stage without summarizing when the link cannot be made', async () => {
    mocks.readStoredPdf.mockResolvedValue(stored(1001));
    mocks.createSignedUrl.mockResolvedValue({ data: null, error: { message: 'Object not found' } });
    mocks.finishAttempt.mockResolvedValue('failed');

    const outcome = await runSummaryJob(fakeSupabase(), ATTEMPT);

    expect(mocks.summarizeDocument).not.toHaveBeenCalled();
    expect(mocks.finishAttempt).toHaveBeenCalledWith(expect.anything(), ATTEMPT, { outcome: 'Failed', failureReason: 'File unreadable' });
    expect(outcome).toMatchObject({ kind: 'failed', stage: 'read', reason: 'error' });
  });
});
