import { useEffect, useState } from 'react';

// SRS-218.1: whether the stored PDF behind the viewer link can be shown.
//   loads    the file answered and starts like a PDF
//   failed   the file could not be retrieved, or it is not a readable PDF
//   checking the check has not finished; the viewer shows meanwhile
//   unknown  the request itself did not complete (for example, the user is
//            offline), so the problem may be the connection and the failure
//            message, which says it is not, is not shown
export type PdfFileStatus = 'checking' | 'loads' | 'failed' | 'unknown';

// A PDF has "%PDF-" in its first 1024 bytes (PDF 1.7, Annex H).
const PDF_HEADER = '%PDF-';
const HEADER_BYTES = 1024;

// Reads up to the first HEADER_BYTES bytes and stops, even if the server sent the
// whole file instead of the range asked for.
async function firstBytes(response: Response): Promise<Uint8Array> {
  if (!response.body) return new Uint8Array(await response.arrayBuffer()).slice(0, HEADER_BYTES);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (length < HEADER_BYTES) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    chunks.push(value);
    length += value.length;
  }
  reader.cancel().catch(() => {});
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes.slice(0, HEADER_BYTES);
}

// Asks the PDF route for the first 1 KB of the file. A refusal, a missing file
// (404/502 from GET /api/documents/[id]/pdf) or a file that is not a PDF fails.
export async function checkPdfFile(url: string, fetchFile: typeof fetch = fetch): Promise<Exclude<PdfFileStatus, 'checking'>> {
  let response: Response;
  try {
    response = await fetchFile(url, { headers: { Range: `bytes=0-${HEADER_BYTES - 1}` }, cache: 'no-store' });
  } catch {
    return 'unknown';
  }
  if (response.status !== 200 && response.status !== 206) return 'failed';
  try {
    const bytes = await firstBytes(response);
    return String.fromCharCode(...Array.from(bytes)).includes(PDF_HEADER) ? 'loads' : 'failed';
  } catch {
    return 'unknown';
  }
}

// The status of the stored PDF for the detail page. No link means there is no
// stored file to retrieve, so that fails without a request.
export function usePdfFileStatus(pdfUrl: string | null): PdfFileStatus {
  const [checked, setChecked] = useState<{ url: string; status: PdfFileStatus } | null>(null);

  useEffect(() => {
    if (!pdfUrl) return;
    // Ignores a late answer after the link changes or the page unmounts.
    let ignore = false;
    checkPdfFile(pdfUrl).then((status) => {
      if (!ignore) setChecked({ url: pdfUrl, status });
    });
    return () => { ignore = true; };
  }, [pdfUrl]);

  if (!pdfUrl) return 'failed';
  return checked?.url === pdfUrl ? checked.status : 'checking';
}
