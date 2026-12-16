// The look of the summary card. "The short version" and the AI summary tag are
// drawn by the summary-card classes in globals.css, so the section's markup
// (heading, disclaimer, text) stays exactly as the SRS checks expect.
const SECTION_CLASS = 'summary-card mt-8 break-words rounded-xl border border-line bg-accent-wash/20';
const HEADING_CLASS = 'w-fit text-xs font-semibold uppercase tracking-[0.1em] text-fg-muted overline';

function summaryParagraphs(text: string | null): string[] {
  return (text ?? '').split(/[\r\n]+/).map((line) => line.trim()).filter(Boolean);
}

// Summary section of the document detail page (SRS-204.2). Shows the stored text
// as plain text, one paragraph per line; renders nothing when there is no text.
// SRS-207.1: a View source PDF link follows the text when there is a PDF link.
// SRS-207.2: the link opens that stored PDF in a new tab.
// SRS-210.2: a Failed document with no text shows the Failed message instead.
// SRS-206.1: a Pending document with no text shows the Pending message instead.
export default function DocumentSummary({
  text,
  sourcePdfUrl = null,
  summaryStatus = null,
}: {
  text: string | null;
  sourcePdfUrl?: string | null;
  summaryStatus?: 'Pending' | 'Complete' | 'Failed' | null;
}) {
  const paragraphs = summaryParagraphs(text);
  if (paragraphs.length === 0) {
    if (summaryStatus !== 'Failed' && summaryStatus !== 'Pending') return null;
    // No disclaimer and no View source PDF link: no summary is displayed, and
    // the PDF viewer follows directly below.
    return (
      <section aria-labelledby="summary-heading" className={SECTION_CLASS}>
        <h2 id="summary-heading" className={HEADING_CLASS}>Summary</h2>
        {/* SRS-210.2 and SRS-206.1: the message text must stay word for word. */}
        <p className="mt-3 text-fg-muted">
          {summaryStatus === 'Failed'
            ? 'A summary could not be generated for this document. You can still read the original PDF below.'
            : 'Summary pending'}
        </p>
      </section>
    );
  }

  return (
    <section aria-labelledby="summary-heading" className={`${SECTION_CLASS} summary-card-ai`}>
      <h2 id="summary-heading" className={HEADING_CLASS}>Summary</h2>
      {/* SRS-204.4: the disclaimer text must stay word for word. */}
      <p className="mt-3 text-[13px] text-fg-muted">AI-generated summary. Verify against the source document.</p>
      <div className="mt-5 space-y-4 text-base leading-loose text-fg md:text-lg md:leading-[1.95]">
        {paragraphs.map((paragraph, index) => <p key={index}>{paragraph}</p>)}
      </div>
      {sourcePdfUrl ? (
        <p className="mt-5">
          {/* Points to the stored copy the summary was generated from, never the source site. */}
          <a href={sourcePdfUrl} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline">View source PDF</a>
        </p>
      ) : null}
    </section>
  );
}
