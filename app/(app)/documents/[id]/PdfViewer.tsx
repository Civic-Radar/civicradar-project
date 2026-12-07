import { FileWarning } from 'lucide-react';
import { usePdfFileStatus } from './pdfFileCheck';

// SRS-218.1: the exact text shown in place of the PDF viewer.
export const PDF_LOAD_FAILURE_MESSAGE = "This document's file could not be loaded. The problem is with the file, not your connection.";

// SRS-218.1: shown where the viewer would be when the stored PDF cannot be
// retrieved or is not a readable PDF.
export function PdfLoadFailure() {
  return (
    <div
      role="alert"
      className="flex min-h-[220px] flex-col items-center justify-center gap-3 rounded-xl border border-line bg-card px-6 py-12 text-center shadow-sm"
    >
      <FileWarning className="h-8 w-8 text-warning" strokeWidth={1.5} aria-hidden="true" />
      <p className="max-w-prose font-semibold text-fg">{PDF_LOAD_FAILURE_MESSAGE}</p>
    </div>
  );
}

// The stored PDF inside the page (SRS-203.2), page 1 first. The viewer shows
// while the file is checked, and the failure message replaces it if the check
// fails (SRS-218.1).
export default function PdfViewer({ pdfUrl }: { pdfUrl: string | null }) {
  const status = usePdfFileStatus(pdfUrl);

  if (!pdfUrl || status === 'failed') return <PdfLoadFailure />;
  return (
    <iframe
      title="Document PDF"
      src={`${pdfUrl}#page=1`}
      className="block h-[75vh] min-h-[420px] w-full rounded-xl border border-line bg-card shadow-sm"
    />
  );
}
