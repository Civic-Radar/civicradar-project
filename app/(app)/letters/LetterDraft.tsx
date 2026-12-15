'use client';

import { useState } from 'react';
import { Check, Copy, Info } from 'lucide-react';
import { buttonClasses } from '../../components/ui/Button';

// SRS-508.4: the generated draft, shown in an editable text area (SRS-509.1).
// SRS-509.2: Copy copies the text as it is now, edits included.
// SRS-509.3: the Copy control exists only here, so it shows only once a draft
// is displayed; never while one is being generated.

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the older way
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

export default function LetterDraft({
  draft,
  onChange,
  recipient,
}: {
  draft: string;
  onChange: (text: string) => void;
  recipient: string;
}) {
  const [copied, setCopied] = useState<'idle' | 'copied' | 'failed'>('idle');

  async function copy() {
    setCopied((await copyText(draft)) ? 'copied' : 'failed');
    window.setTimeout(() => setCopied('idle'), 2500);
  }

  return (
    <section aria-labelledby="draft-heading" className="mt-8 rounded-xl border border-line bg-card p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="draft-heading" className="font-display text-2xl font-normal tracking-tight">
          Your draft
        </h2>
        <button
          type="button"
          onClick={copy}
          className={buttonClasses({ variant: 'secondary', className: 'min-h-10 gap-2 px-4 text-sm' })}
        >
          {copied === 'copied' ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
          {copied === 'copied' ? 'Copied' : 'Copy'}
        </button>
      </div>

      <p className="mt-3 flex items-start gap-2 rounded-lg bg-accent-wash px-3 py-2 text-sm text-fg">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
        <span>
          Written with AI. Read it over and make it yours before you send it: check the facts, change anything that isn&apos;t what you mean,
          and fill in <strong>[Your name]</strong> and <strong>[Your address]</strong>.
        </span>
      </p>

      <label htmlFor="letter-draft" className="sr-only">
        Letter to {recipient} (you can edit it)
      </label>
      <textarea
        id="letter-draft"
        value={draft}
        onChange={(event) => onChange(event.target.value)}
        rows={16}
        spellCheck
        className="mt-4 block w-full resize-y rounded-lg border border-line bg-surface px-4 py-3 font-body text-[15px] leading-relaxed text-fg focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/30"
      />
      <p role="status" aria-live="polite" className="mt-2 min-h-5 text-sm text-fg-muted">
        {copied === 'copied'
          ? 'Copied to your clipboard, with your edits.'
          : copied === 'failed'
            ? 'Copying didn’t work here. Select the text and copy it yourself.'
            : `${draft.trim() ? draft.trim().split(/\s+/).length : 0} words`}
      </p>
    </section>
  );
}
