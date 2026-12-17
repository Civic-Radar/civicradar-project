import { ExternalLink, PlayCircle } from 'lucide-react';
import type { MeetingRecording } from './useMeetingDetails';

const EYEBROW = 'text-xs font-semibold uppercase tracking-[0.17em] text-accent';

// SRS-502.7, YA, Recording display: the meeting's recording links, for towns
// whose source provides recordings. Each opens in a new tab.
export const NO_RECORDINGS = 'No recording has been published for this meeting yet.';

export function recordingLabel(url: string, index: number, total: number): { title: string; host: string } {
  let host = '';
  try {
    host = new URL(url).hostname.replace(/^www\./, '');
  } catch {
    host = '';
  }
  return { title: total > 1 ? `Meeting recording ${index + 1}` : 'Meeting recording', host };
}

export default function MeetingRecordings({ recordings }: { recordings: MeetingRecording[] }) {
  return (
    <section aria-labelledby="recordings-heading">
      <div className="mt-10 flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className={EYEBROW}>Watch or listen</p>
          <h2 id="recordings-heading" className="mt-2 font-display text-3xl font-normal leading-tight tracking-tight">Recordings</h2>
        </div>
        <p className="text-sm text-fg-muted">
          {recordings.length} {recordings.length === 1 ? 'recording' : 'recordings'}
        </p>
      </div>
      {recordings.length === 0 ? (
        <p className="mt-4 rounded-xl border border-dashed border-line bg-card px-5 py-6 text-sm text-fg-muted">{NO_RECORDINGS}</p>
      ) : (
        <ul className="mt-4 grid list-none gap-2 p-0 sm:grid-cols-2">
          {recordings.map((recording, index) => {
            const { title, host } = recordingLabel(recording.recording_url, index, recordings.length);
            return (
              <li key={recording.recording_id}>
                <a
                  href={recording.recording_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="group flex min-h-16 items-center gap-3 rounded-xl border border-line bg-card px-4 py-3 transition hover:border-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-accent-wash text-accent-strong">
                    <PlayCircle className="h-5 w-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold text-fg">{title}</span>
                    {host ? <span className="block truncate text-xs text-fg-muted">{host}</span> : null}
                  </span>
                  <ExternalLink className="h-4 w-4 shrink-0 text-fg-subtle group-hover:text-accent" aria-hidden="true" />
                  <span className="sr-only">(opens in a new tab)</span>
                </a>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

