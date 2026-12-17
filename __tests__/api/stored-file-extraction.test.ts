// Tests for SRS-301.9, AO, Extraction from the stored file:
// "The system shall extract officials from the stored copy of a document's PDF
//  when the document's text cannot be read from the town's portal."
//
// Acceptance: Given a document whose portal text is empty and whose stored PDF
// has text, When the user's extraction runs, Then the extraction is Completed
// with the officials named in the stored PDF.
import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { runExtraction, type RunDeps } from '../../lib/extraction/runExtraction';
import { DocumentTextError } from '../../lib/sources/civicclerkFiles';
import type { FoundOfficial } from '../../lib/extraction/findOfficials';

const readStoredPdf = vi.fn();
vi.mock('../../lib/summaries/readStoredPdf', () => ({ readStoredPdf: (...args: unknown[]) => readStoredPdf(...args) }));

import { pdfText, readStoredPdfText } from '../../lib/extraction/storedPdfText';

// A real one-page PDF whose text layer holds `line` (no text when line is null).
function makePdf(line: string | null): Uint8Array {
  const content = line === null ? '' : `BT /F1 12 Tf 72 720 Td (${line}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}

const CLERK_LINE = 'Attest: Maureen Elizabeth Fisher, City Clerk';

type Row = Record<string, unknown>;

// Small in-memory stand-in for the tables runExtraction uses.
function createDb() {
  const tables: Record<string, Row[]> = {
    extractions: [{ extraction_id: 7, user_id: 'user-1', document_id: 25, status: 'Queued', failure_cause: null, completed_at: null }],
    documents: [{ document_id: 25, town_id: 1, source_file_id: '4417', file_size_bytes: 900_000, storage_path: '1/4417.pdf', mime_type: 'application/pdf' }],
    towns: [{ town_id: 1, source_account_id: 'salemma' }],
    extracted_officials: [],
  };
  function from(table: string) {
    let op = 'select';
    let values: Row | Row[] | null = null;
    const filters: [string, unknown][] = [];
    const matches = (row: Row) => filters.every(([c, v]) => row[c] === v);
    const run = (): Row[] => {
      const rows = tables[table];
      if (op === 'insert') { const added = values as Row[]; rows.push(...added); return added; }
      const hit = rows.filter(matches);
      if (op === 'update') hit.forEach((row) => Object.assign(row, values));
      if (op === 'delete') tables[table] = rows.filter((row) => !matches(row));
      return hit;
    };
    const query = {
      select: () => query,
      update: (v: Row) => { op = 'update'; values = v; return query; },
      insert: (v: Row[]) => { op = 'insert'; values = v; return query; },
      delete: () => { op = 'delete'; return query; },
      eq: (c: string, v: unknown) => { filters.push([c, v]); return query; },
      maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
      then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: run(), error: null }).then(resolve),
    };
    return query;
  }
  return { supabase: { from } as unknown as SupabaseClient, tables };
}

const CLERK: FoundOfficial = { full_name: 'Maureen Elizabeth Fisher', title: 'City Clerk', role: null, email: null, phone: null };

function deps(overrides: Partial<RunDeps> = {}): RunDeps {
  return {
    fetchText: vi.fn(async () => { throw new DocumentTextError('Unreadable file', 'no text'); }),
    fetchStoredText: vi.fn(async () => CLERK_LINE),
    findOfficials: vi.fn(async () => [CLERK]),
    now: () => '2026-12-07T20:00:00.000Z',
    shareOfficials: async () => undefined,
    ...overrides,
  };
}

beforeEach(() => {
  readStoredPdf.mockReset();
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role';
});

describe('SRS-301.9: reading the text of a stored PDF', () => {
  it('pulls the text out of a PDF', async () => {
    expect(await pdfText(makePdf(CLERK_LINE))).toContain('Maureen Elizabeth Fisher, City Clerk');
  });

  it('reads the document\'s stored file, with the standard path as the fallback', async () => {
    readStoredPdf.mockResolvedValue({ ok: true, pdfBytes: makePdf(CLERK_LINE), sizeBytes: 600 });
    const text = await readStoredPdfText({} as SupabaseClient, { town_id: 1, source_file_id: '4417', storage_path: 'old/place.pdf', mime_type: 'application/pdf' });
    expect(text).toContain('City Clerk');
    expect(readStoredPdf).toHaveBeenCalledWith({}, { storagePath: 'old/place.pdf', mimeType: 'application/pdf', fallbackPath: '1/4417.pdf' });
  });

  it('a scanned PDF with no text layer is an Unreadable file', async () => {
    readStoredPdf.mockResolvedValue({ ok: true, pdfBytes: makePdf(null), sizeBytes: 300 });
    await expect(readStoredPdfText({} as SupabaseClient, { town_id: 1, source_file_id: '4417', storage_path: '1/4417.pdf', mime_type: 'application/pdf' }))
      .rejects.toMatchObject({ failureCause: 'Unreadable file' });
  });

  it('a file that is not really a PDF is an Unreadable file', async () => {
    readStoredPdf.mockResolvedValue({ ok: true, pdfBytes: new TextEncoder().encode('%PDF-1.4 broken'), sizeBytes: 15 });
    await expect(readStoredPdfText({} as SupabaseClient, { town_id: 1, source_file_id: '4417', storage_path: '1/4417.pdf', mime_type: 'application/pdf' }))
      .rejects.toMatchObject({ failureCause: 'Unreadable file' });
  });

  it('no stored file is a Missing source file', async () => {
    readStoredPdf.mockResolvedValue({ ok: false, reason: 'missing' });
    await expect(readStoredPdfText({} as SupabaseClient, { town_id: 1, source_file_id: '4417', storage_path: '1/4417.pdf', mime_type: 'application/pdf' }))
      .rejects.toMatchObject({ failureCause: 'Missing source file' });
  });

  it('a Storage error is Other, with no details', async () => {
    readStoredPdf.mockRejectedValue(new Error('Storage download failed for 1/4417.pdf: bucket timeout'));
    const error = await readStoredPdfText({} as SupabaseClient, { town_id: 1, source_file_id: '4417', storage_path: '1/4417.pdf', mime_type: 'application/pdf' }).catch((e) => e);
    expect(error).toMatchObject({ failureCause: 'Other' });
    expect(error.message).not.toContain('bucket');
  });
});

describe('SRS-301.9: an extraction falls back to the stored file', () => {
  it('portal text empty, stored PDF has text: Completed with its officials (the acceptance example)', async () => {
    const { supabase, tables } = createDb();
    const stubs = deps();
    const result = await runExtraction(supabase, 7, 'user-1', stubs);
    expect(result).toEqual({ outcome: 'ran', status: 'Completed', officialsFound: 1 });
    expect(stubs.findOfficials).toHaveBeenCalledWith(CLERK_LINE);
    expect(tables.extractions[0]).toMatchObject({ status: 'Completed', failure_cause: null });
    expect(tables.extracted_officials[0]).toMatchObject({ extraction_id: 7, full_name: 'Maureen Elizabeth Fisher' });
  });

  it('is given the document\'s stored file details', async () => {
    const { supabase } = createDb();
    const stubs = deps();
    await runExtraction(supabase, 7, 'user-1', stubs);
    expect(stubs.fetchStoredText).toHaveBeenCalledWith(supabase, expect.objectContaining({ town_id: 1, source_file_id: '4417', storage_path: '1/4417.pdf', mime_type: 'application/pdf' }));
  });

  it('also falls back when the portal cannot be reached', async () => {
    const { supabase, tables } = createDb();
    await runExtraction(supabase, 7, 'user-1', deps({ fetchText: vi.fn(async () => { throw new DocumentTextError('Other', 'timeout'); }) }));
    expect(tables.extractions[0].status).toBe('Completed');
  });

  it('the portal\'s text is used when it has some, and the stored file is not read', async () => {
    const { supabase } = createDb();
    const stubs = deps({ fetchText: vi.fn(async () => 'Portal text naming the City Clerk') });
    await runExtraction(supabase, 7, 'user-1', stubs);
    expect(stubs.fetchStoredText).not.toHaveBeenCalled();
    expect(stubs.findOfficials).toHaveBeenCalledWith('Portal text naming the City Clerk');
  });

  it('when neither has text, it Fails with the portal\'s cause', async () => {
    const { supabase, tables } = createDb();
    const stubs = deps({ fetchStoredText: vi.fn(async () => { throw new DocumentTextError('Missing source file', 'none'); }) });
    const result = await runExtraction(supabase, 7, 'user-1', stubs);
    expect(result).toMatchObject({ status: 'Failed' });
    expect(tables.extractions[0]).toMatchObject({ status: 'Failed', failure_cause: 'Unreadable file' });
    expect(stubs.findOfficials).not.toHaveBeenCalled();
  });
});
