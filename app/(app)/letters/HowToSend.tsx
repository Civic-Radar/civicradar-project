'use client';

import Link from 'next/link';
import { ExternalLink, Mail, Phone, Send } from 'lucide-react';
import { mailtoLink, type SendInfo } from '../../../lib/letters';
import { copyText } from './LetterDraft';

// How to send it (team add-on, YA): always on the letter page, beside the
// form on wide screens and below it on small ones. It starts general and fills
// in as the resident chooses an official (their contact, town, clerk) and a
// meeting (its links, date and place). When the official's documents list an
// email, an Email button opens the resident's own email app with the letter
// (copied first, in case a long letter is cut off); a listed phone is shown.
// Otherwise, the usual ways to reach a board: a written public comment for the
// meeting, the clerk's office, or speaking at the meeting. Civic Radar never
// sends anything itself.

const STEP = 'grid h-6 w-6 shrink-0 place-items-center rounded-full bg-accent-wash text-xs font-semibold text-accent-strong';

export default function HowToSend({ send, letter, className = '' }: { send: SendInfo | null; letter: string | null; className?: string }) {
  const town = send?.townName ?? 'your town';
  const board = send ? send.bodyName ?? `the ${send.townName} board` : 'the board';
  const clerk = send?.clerk ?? 'City or Town Clerk';
  const hasContact = Boolean(send?.email || send?.phone);

  return (
    <section aria-labelledby="send-heading" className={`rounded-xl border border-line bg-card p-5 ${className}`}>
      <h2 id="send-heading" className="flex items-center gap-2 text-lg font-semibold tracking-tight">
        <Send className="h-4 w-4 text-accent" aria-hidden="true" />
        How to send it
      </h2>

      {!send ? (
        <p className="mt-3 text-sm text-fg-muted">
          Choose an official to see how to reach them. Most officials&apos; contact details aren&apos;t in their town&apos;s documents, so residents
          usually reach a board one of these ways:
        </p>
      ) : hasContact ? (
        <div className="mt-3 flex flex-col gap-2">
          <p className="text-sm text-fg-muted">{send.townName}&apos;s documents list a contact for {send.officialName}.</p>
          <div className="flex flex-wrap gap-2">
            {send.email ? (
              <a
                href={mailtoLink(send.email, send.subject, letter ?? '')}
                onClick={() => {
                  if (letter) void copyText(letter);
                }}
                className="inline-flex min-h-10 items-center gap-2 rounded-md border border-accent-strong bg-accent-strong px-4 text-sm font-semibold text-on-dark hover:bg-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <Mail className="h-4 w-4" aria-hidden="true" />
                Email {send.officialName}
              </a>
            ) : null}
            {send.phone ? (
              <a
                href={`tel:${send.phone.replace(/[^\d+]/g, '')}`}
                className="inline-flex min-h-10 items-center gap-2 rounded-md border border-line px-4 text-sm font-semibold text-fg hover:border-accent"
              >
                <Phone className="h-4 w-4" aria-hidden="true" />
                {send.phone}
              </a>
            ) : null}
          </div>
          {send.email ? (
            <p className="text-xs text-fg-muted">
              {letter
                ? `Opens your own email app with the letter and the subject “${send.subject}” filled in. The letter is copied too, in case your app shortens it.`
                : 'Generate your draft first, and this button fills it in for you.'}
            </p>
          ) : null}
          <p className="mt-1 border-t border-line pt-3 text-sm text-fg-muted">You can also send it as a written public comment for the meeting, below.</p>
        </div>
      ) : (
        <p className="mt-3 text-sm text-fg-muted">
          Can&apos;t find {send.officialName}&apos;s contact in Civic Radar? {send.townName}&apos;s documents don&apos;t list one. Here&apos;s how residents usually
          reach {board}:
        </p>
      )}

      <ol className="m-0 mt-3 flex list-none flex-col gap-3 p-0">
        <li className="flex gap-3">
          <span className={STEP} aria-hidden="true">1</span>
          <div className="min-w-0 text-sm text-fg">
            <p className="font-semibold">Send it as a written public comment</p>
            <p className="mt-0.5 text-fg-muted">
              Most boards accept written comments, and they become part of the meeting record. Open the agenda on {town}&apos;s site; the
              notice at the top usually says how and by when.
            </p>
            <ul className="mt-1 list-disc pl-5 text-fg-muted">
              <li>If there&apos;s a <span className="font-semibold text-fg">Comment</span> button next to an agenda item, use it.</li>
              <li>
                Otherwise, email it to the clerk or staff contact listed on the agenda, with the meeting date in the subject line and your
                name and address in the letter.
              </li>
              <li>Send it before the meeting. Many boards set a deadline, often the day before.</li>
            </ul>
            {send?.meetingPage ? (
            <p className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
              {send.sourceUrl ? (
                <a href={send.sourceUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-semibold text-accent hover:underline">
                  Meeting on {send.townName}&apos;s site
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="sr-only">(opens in a new tab)</span>
                </a>
              ) : null}
              <Link href={send.meetingPage} className="font-semibold text-accent hover:underline">
                Meeting in Civic Radar
              </Link>
            </p>
            ) : send ? (
              <p className="mt-1.5 text-fg-muted">Choose a meeting for a link to its agenda.</p>
            ) : null}
          </div>
        </li>
        <li className="flex gap-3">
          <span className={STEP} aria-hidden="true">2</span>
          <div className="min-w-0 text-sm text-fg">
            <p className="font-semibold">Ask the {clerk}&apos;s office to pass it on</p>
            <p className="mt-0.5 text-fg-muted">
              The {clerk} {send ? `in ${town} ` : ''}keeps the board&apos;s records and can forward a letter to {board}. Their contact is on{' '}
              {`${town}'s`} website.
            </p>
          </div>
        </li>
        <li className="flex gap-3">
          <span className={STEP} aria-hidden="true">3</span>
          <div className="min-w-0 text-sm text-fg">
            <p className="font-semibold">{send?.meetingTitle && !send.upcoming ? 'Read it at the next meeting' : 'Read it at the meeting'}</p>
            <p className="mt-0.5 text-fg-muted">
              {send?.meetingTitle
                ? send.upcoming
                  ? `During public comment at ${send.meetingTitle}${send.meetingDate ? `, ${send.meetingDate}` : ''}${send.location ? `, ${send.location}` : ''}.`
                  : 'This meeting has passed. Most boards hold a public comment period at each meeting; find the next one on the Meetings page.'
                : 'Most boards set aside time for public comment at each meeting, where residents can read a letter aloud.'}
            </p>
          </div>
        </li>
      </ol>
    </section>
  );
}
