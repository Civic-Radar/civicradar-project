import { FileWarning } from 'lucide-react';
import { buttonClasses } from '../../../components/ui/Button';
import { usePdfFileStatus } from './pdfFileCheck';

// SRS-218.1: the exact text shown in place of the PDF viewer.
export const PDF_LOAD_FAILURE_MESSAGE = "This document's file could not be loaded. The problem is with the file, not your connection.";

// SRS-218.2: the exact text of the link inside the failure message.
export const CIVICCLERK_FALLBACK_LINK_TEXT = 'Open on CivicClerk';

// The document's own page on CivicClerk, where the file can still be read. Only an
// http(s) address is linked, the same rule as the link under the title (SRS-207.4).
function civicClerkHref(sourceUrl: string | null): string | null {
  return typeof sourceUrl === 'string' && /^https?:\/\//.test(sourceUrl) ? sourceUrl : null;
}

// SRS-218.1: shown where the viewer would be when the stored PDF cannot be
// retrieved or is not a readable PDF. SRS-218.2: it always carries the
// Open on CivicClerk link, which opens the document's CivicClerk page in a new tab.
export function PdfLoadFailure({ sourceUrl }: { sourceUrl: string | null }) {
  const href = civicClerkHref(sourceUrl);
  return (
    <div
      role="alert"
      className="order-2 flex min-h-[220px] flex-col items-center justify-center gap-3 rounded-b-xl border border-t-0 border-line bg-raised px-6 py-12 text-center"
    >
      <FileWarning className="h-8 w-8 text-warning" strokeWidth={1.5} aria-hidden="true" />
      <p className="max-w-prose font-semibold text-fg">{PDF_LOAD_FAILURE_MESSAGE}</p>
      {href ? (
        <a href={href} target="_blank" rel="noopener noreferrer" className={buttonClasses({ variant: 'secondary', className: 'mt-1' })}>
          {CIVICCLERK_FALLBACK_LINK_TEXT}
        </a>
      ) : null}
    </div>
  );
}

// The stored PDF inside the page (SRS-203.2), page 1 first. The viewer shows
// while the file is checked, and the failure message replaces it if the check
// fails (SRS-218.1), with the document's CivicClerk link (SRS-218.2).
export default function PdfViewer({ pdfUrl, sourceUrl }: { pdfUrl: string | null; sourceUrl: string | null }) {
  const status = usePdfFileStatus(pdfUrl);

  if (!pdfUrl || status === 'failed') return <PdfLoadFailure sourceUrl={sourceUrl} />;
  return (
    <iframe
      title="Document PDF"
      src={`${pdfUrl}#page=1`}
      className="order-2 block h-[75vh] min-h-[420px] w-full rounded-b-xl border border-t-0 border-line bg-raised"
    />
  );
}
