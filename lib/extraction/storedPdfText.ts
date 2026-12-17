// SRS-301.9, AO, Extraction from the stored file.
// "The system shall extract officials from the stored copy of a document's PDF
//  when the document's text cannot be read from the town's portal."
//
// CivicClerk's text endpoint returns no text for many agenda packets, although
// the PDF stored at retrieval has plenty. This reads the text out of that stored
// PDF instead. The file is read with readStoredPdf (lib/summaries, MS) and its
// text layer is pulled out page by page with unpdf; nothing is sent to Claude
// but the text, as with the portal's text.
//
// A scanned PDF has no text layer, so it is still "Unreadable file".
import type { SupabaseClient } from '@supabase/supabase-js';
import { extractText, getDocumentProxy } from 'unpdf';
import { readStoredPdf } from '../summaries/readStoredPdf';
import { standardStoragePath } from '../retrieval/storeDocumentFile';
import { DocumentTextError } from '../sources/civicclerkFiles';

// The same floor as the portal's text: fewer readable characters is no text.
const MIN_TEXT_LENGTH = 20;

export type StoredDocument = {
  town_id: number;
  source_file_id: string;
  storage_path: string | null;
  mime_type: string;
};

// Pulls the text out of PDF bytes, one page after another. Exported for tests.
export async function pdfText(bytes: Uint8Array): Promise<string> {
  const pdf = await getDocumentProxy(bytes);
  const { text } = await extractText(pdf, { mergePages: false });
  return text
    .map((page) => page.replace(/[ \t]+/g, ' ').trim())
    .filter((page) => page !== '')
    .join('\n\n');
}

// The stored PDF's text, or a DocumentTextError with the extraction's failure cause.
export async function readStoredPdfText(supabase: SupabaseClient, document: StoredDocument): Promise<string> {
  const fallbackPath = standardStoragePath(document.town_id, document.source_file_id, document.mime_type);
  let stored;
  try {
    stored = await readStoredPdf(supabase, {
      storagePath: document.storage_path ?? fallbackPath,
      mimeType: document.mime_type,
      fallbackPath,
    });
  } catch {
    throw new DocumentTextError('Other', 'The stored file could not be read.');
  }

  if (!stored.ok) {
    if (stored.reason === 'missing') throw new DocumentTextError('Missing source file', 'No stored file.');
    throw new DocumentTextError('Unreadable file', 'The stored file cannot be read.');
  }

  let text: string;
  try {
    text = await pdfText(stored.pdfBytes);
  } catch {
    throw new DocumentTextError('Unreadable file', 'The stored PDF could not be opened.');
  }
  if (text.replace(/\s/g, '').length < MIN_TEXT_LENGTH) {
    throw new DocumentTextError('Unreadable file', 'The stored PDF has no text layer.');
  }
  return text;
}
