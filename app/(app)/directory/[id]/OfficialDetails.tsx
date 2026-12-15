import Link from 'next/link';
import { PenLine } from 'lucide-react';
import {
  NO_VOTES_RECORDED,
  NOT_PROVIDED,
  VOTES_NOT_AVAILABLE,
  formatMeetingStart,
  officialRole,
  type OfficialInfo,
} from '../../../../lib/officialsDirectory';

const LABEL = 'text-xs font-semibold uppercase tracking-[0.14em] text-fg-muted';

// The colors of each vote value.
const VOTE_CLASS: Record<string, string> = {
  Yes: 'bg-accent-wash text-accent-strong',
  No: 'bg-danger-wash text-danger-soft',
};

// SRS-505.1: the official's role. SRS-505.2: their recorded votes when the town's
// source publishes vote records. SRS-505.3: "Not available from this source" in
// the voting record area when it doesn't.
export default function OfficialDetails({ official }: { official: OfficialInfo }) {
  const role = officialRole(official);
  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-center gap-5">
        <span aria-hidden="true" className="grid h-20 w-20 shrink-0 place-items-center rounded-full bg-accent-wash font-display text-4xl text-accent-strong">
          {official.full_name.trim()[0]?.toUpperCase()}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold uppercase tracking-[0.17em] text-accent">Official</p>
          <h1 className="mt-1 break-words font-display text-4xl font-normal leading-tight tracking-tight">{official.full_name}</h1>
          <p className="mt-1 text-fg-muted">{[official.body_name, official.town_name].filter(Boolean).join(' · ')}</p>
        </div>
        {/* UR-508: write to this official (SRS-508.2 pre-selects them). */}
        <Link
          href={`/letters?official=${official.official_id}`}
          className="inline-flex min-h-11 items-center gap-2 rounded-md border border-accent-strong bg-accent-strong px-4 text-sm font-semibold text-on-dark hover:bg-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <PenLine className="h-4 w-4" aria-hidden="true" />
          Write a letter
        </Link>
      </header>

      <dl className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-line bg-card p-4">
          <dt className={LABEL}>Role</dt>
          <dd data-testid="official-role" className="m-0 mt-1.5 font-semibold text-fg">
            {role ?? <span className="font-normal italic text-fg-muted">{NOT_PROVIDED}</span>}
          </dd>
        </div>
        <div className="rounded-xl border border-line bg-card p-4">
          <dt className={LABEL}>Contact</dt>
          <dd className="m-0 mt-1.5 flex flex-col gap-0.5 break-words text-fg">
            {official.email ? <a href={`mailto:${official.email}`} className="text-accent hover:underline">{official.email}</a> : null}
            {official.phone ? <span>{official.phone}</span> : null}
            {!official.email && !official.phone ? <span className="italic text-fg-muted">{NOT_PROVIDED}</span> : null}
          </dd>
        </div>
      </dl>

      <section aria-labelledby="votes-heading" className="rounded-xl border border-line bg-card p-5">
        <h2 id="votes-heading" className="font-display text-2xl font-normal tracking-tight">Voting record</h2>
        {!official.publishes_vote_records ? (
          <p data-testid="votes-unavailable" className="mt-2 italic text-fg-muted">{VOTES_NOT_AVAILABLE}</p>
        ) : official.votes.length === 0 ? (
          <p className="mt-2 text-sm text-fg-muted">{NO_VOTES_RECORDED}</p>
        ) : (
          <ul aria-label="Recorded votes" className="m-0 mt-3 flex list-none flex-col divide-y divide-line p-0">
            {official.votes.map((vote) => {
              const when = formatMeetingStart(vote.meeting_start_at, official.meeting_time_zone);
              return (
                <li key={vote.vote_id} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-sm font-semibold text-fg">{vote.agenda_item_title}</p>
                    {vote.meeting_id ? (
                      <Link href={`/meetings/${vote.meeting_id}`} className="text-xs text-accent hover:underline">
                        {[vote.meeting_title, when].filter(Boolean).join(' · ') || 'Open meeting'}
                      </Link>
                    ) : null}
                  </div>
                  <span className={`rounded-md px-2.5 py-0.5 text-xs font-semibold ${VOTE_CLASS[vote.vote_value] ?? 'bg-surface text-fg-muted'}`}>
                    {vote.vote_value}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
