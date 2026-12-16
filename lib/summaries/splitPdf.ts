import { PDFDocument } from 'pdf-lib';

// The most parts one large PDF is split into (SRS-204.6). A stored file is at
// most 50 MB (SRS-208.2), so 3 parts of 20 MB is the usual case; the extra
// room is for files whose pages share fonts or images that each part repeats.
export const MAX_PDF_PARTS = 8;

export type SplitPdfResult =
  | { ok: true; parts: Uint8Array[] }
  // A single page is over maxBytes, or more than MAX_PDF_PARTS parts are needed.
  | { ok: false; reason: 'too_large' }
  // pdf-lib could not read the file.
  | { ok: false; reason: 'unreadable' };

class TooLarge extends Error {}

// Splits a PDF into parts of whole pages, in page order, each at most maxBytes
// as saved. Starts from the whole file and halves any page range whose saved
// part is still too large, so the number of parts stays small.
export async function splitPdf(pdfBytes: Uint8Array, maxBytes: number): Promise<SplitPdfResult> {
  let source: PDFDocument;
  try {
    // ignoreEncryption: many council packets carry an owner password that only
    // limits editing; their pages still copy.
    source = await PDFDocument.load(pdfBytes, { ignoreEncryption: true, updateMetadata: false });
  } catch {
    return { ok: false, reason: 'unreadable' };
  }

  let pageCount: number;
  try {
    // pdf-lib loads some damaged files without error and fails here instead.
    pageCount = source.getPageCount();
  } catch {
    return { ok: false, reason: 'unreadable' };
  }
  if (pageCount === 0) {
    return { ok: false, reason: 'unreadable' };
  }

  async function savePages(start: number, end: number): Promise<Uint8Array> {
    const part = await PDFDocument.create();
    const indices = Array.from({ length: end - start }, (_, i) => start + i);
    const pages = await part.copyPages(source, indices);
    for (const page of pages) {
      part.addPage(page);
    }
    return part.save();
  }

  const parts: Uint8Array[] = [];

  // Pages start (inclusive) to end (exclusive), added to parts in order.
  async function addRange(start: number, end: number): Promise<void> {
    const saved = await savePages(start, end);
    if (saved.length <= maxBytes) {
      if (parts.length >= MAX_PDF_PARTS) {
        throw new TooLarge();
      }
      parts.push(saved);
      return;
    }
    if (end - start === 1) {
      throw new TooLarge();
    }
    const middle = start + Math.ceil((end - start) / 2);
    await addRange(start, middle);
    await addRange(middle, end);
  }

  try {
    await addRange(0, pageCount);
  } catch (error: unknown) {
    if (error instanceof TooLarge) {
      return { ok: false, reason: 'too_large' };
    }
    return { ok: false, reason: 'unreadable' };
  }

  return { ok: true, parts };
}
