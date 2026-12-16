import { describe, expect, it } from 'vitest';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { MAX_PDF_PARTS, splitPdf } from '../../lib/summaries/splitPdf';

// SRS-204.6: a PDF over the request size limit is split into parts of whole
// pages, in order, each within the limit. Built with pdf-lib, no files read.

// Each page carries its own number in a text run, plus filler so pages have
// a predictable size.
async function makePdf(pageCount: number, fillerChars = 0): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= pageCount; i++) {
    const page = doc.addPage([300, 300]);
    page.drawText(`PAGE-${i}`, { x: 20, y: 260, size: 12, font });
    if (fillerChars > 0) {
      // Random-looking filler, so compression cannot shrink it away.
      const filler = Array.from({ length: fillerChars }, (_, k) => String.fromCharCode(65 + ((k * 7919 + i * 104729) % 26))).join('');
      page.drawText(filler, { x: 20, y: 20, size: 1, font });
    }
  }
  return doc.save({ useObjectStreams: false });
}

async function pageNumbers(part: Uint8Array): Promise<number> {
  return (await PDFDocument.load(part)).getPageCount();
}

describe('splitPdf (SRS-204.6)', () => {
  it('returns the whole file as one part when it is within the limit', async () => {
    const pdf = await makePdf(3);
    const result = await splitPdf(pdf, 10 * 1024 * 1024);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.parts).toHaveLength(1);
    expect(await pageNumbers(result.parts[0])).toBe(3);
  });

  it('splits into parts within the limit that together keep every page', async () => {
    const pdf = await makePdf(12, 4000);
    const onePage = (await splitPdf(await makePdf(1, 4000), 10 * 1024 * 1024)) as { ok: true; parts: Uint8Array[] };
    // A limit of about 4 pages forces several parts.
    const limit = onePage.parts[0].length * 4;
    const result = await splitPdf(pdf, limit);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.parts.length).toBeGreaterThan(1);
    expect(result.parts.length).toBeLessThanOrEqual(MAX_PDF_PARTS);
    for (const part of result.parts) {
      expect(part.length).toBeLessThanOrEqual(limit);
    }

    const counts = await Promise.all(result.parts.map(pageNumbers));
    expect(counts.reduce((a, b) => a + b, 0)).toBe(12);
  });

  it('returns too_large when a single page is over the limit', async () => {
    const pdf = await makePdf(2, 4000);
    expect(await splitPdf(pdf, 500)).toEqual({ ok: false, reason: 'too_large' });
  });

  it(`returns too_large when more than ${MAX_PDF_PARTS} parts would be needed`, async () => {
    const pdf = await makePdf(MAX_PDF_PARTS + 4, 4000);
    const onePage = (await splitPdf(await makePdf(1, 4000), 10 * 1024 * 1024)) as { ok: true; parts: Uint8Array[] };
    // Room for one page per part (each page's filler is far over the margin),
    // so the pages need more parts than allowed.
    const result = await splitPdf(pdf, onePage.parts[0].length + 100);
    expect(result).toEqual({ ok: false, reason: 'too_large' });
  });

  it('returns unreadable for bytes that are not a PDF', async () => {
    const result = await splitPdf(new TextEncoder().encode('%PDF-1.4 not really a pdf'), 1024);
    expect(result).toEqual({ ok: false, reason: 'unreadable' });
  });
});
