'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { Landmark, PenLine, Sparkles } from 'lucide-react';
import LeafLoader from '../../components/art/LeafLoader';
import Alert from '../../components/ui/Alert';
import PageShell from '../../components/ui/PageShell';
import SignedOutNotice from '../../components/ui/SignedOutNotice';
import { buttonClasses } from '../../components/ui/Button';
import { inputClasses } from '../../components/ui/TextField';
import { formatDashboardStart } from '../../../lib/dashboardMeetings';
import {
  DRAFT_FAILED,
  MAX_POINTS_LENGTH,
  meetingsForTown,
  recipientLabel,
  subjectLabel,
  type MeetingOption,
  type RecipientOption,
  type SendInfo,
} from '../../../lib/letters';
import HowToSend from './HowToSend';
import LetterDraft from './LetterDraft';

// UR-508 / UR-509, YA: write a letter to a local official about a meeting or
// agenda item, with an AI draft the resident edits and copies.
//   SRS-508.1  the "Generate draft" control
//   SRS-508.2  choose the official: "To: …"
//   SRS-508.3  choose the meeting or agenda item: "About: …"
//   SRS-508.4  the draft is shown (LetterDraft)
//   SRS-508.5  "The draft could not be generated. Please try again."
//   SRS-509.1-3 editable draft, Copy, Copy only once the draft is shown (LetterDraft)
// ?official=ID and ?meeting=ID pre-select, e.g. from an official's page.

type Town = { town_id: number; name: string; meeting_time_zone: string | null };
type AgendaOption = { agenda_item_id: number; title: string };

type Load =
  | { status: 'loading' }
  | { status: 'signedOut' }
  | { status: 'error' }
  | { status: 'loaded'; officials: RecipientOption[]; meetings: MeetingOption[]; towns: Town[] };

type Draft = { status: 'idle' } | { status: 'generating' } | { status: 'failed' } | { status: 'ready'; text: string };

const SECTION = 'rounded-xl border border-line bg-card p-5 sm:p-6';
const LABEL = 'block text-sm font-semibold text-fg';
const HELP = 'mt-1 text-sm text-fg-muted';
const STEP = 'grid h-7 w-7 shrink-0 place-items-center rounded-full bg-accent-wash text-sm font-semibold text-accent-strong';

const meetingName = (m: MeetingOption) => m.title?.trim() || m.source_body_name || 'Untitled meeting';

export default function LettersPage() {
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [officialId, setOfficialId] = useState<number | null>(null);
  const [meetingId, setMeetingId] = useState<number | null>(null);
  const [agenda, setAgenda] = useState<AgendaOption[] | null>(null);
  const [agendaItemId, setAgendaItemId] = useState<number | null>(null);
  const [points, setPoints] = useState('');
  const [draft, setDraft] = useState<Draft>({ status: 'idle' });
  const [send, setSend] = useState<SendInfo | null>(null);

  // Officials (SRS-508.2) and meetings (SRS-508.3).
  useEffect(() => {
    const token = localStorage.getItem('access_token');
    if (!token) return setLoad({ status: 'signedOut' });
    const headers = { Authorization: `Bearer ${token}` };
    const params = new URLSearchParams(window.location.search);
    Promise.all([
      fetch('/api/directory', { headers, cache: 'no-store' }),
      fetch('/api/meetings', { headers, cache: 'no-store' }),
    ])
      .then(async ([o, m]) => {
        if (o.status === 401 || m.status === 401) return setLoad({ status: 'signedOut' });
        const [od, md] = await Promise.all([o.json(), m.json()]);
        if (!o.ok || !m.ok || !Array.isArray(od.officials) || !Array.isArray(md.meetings)) return setLoad({ status: 'error' });
        setLoad({ status: 'loaded', officials: od.officials, meetings: md.meetings, towns: md.towns ?? [] });
        const pickedOfficial = Number(params.get('official'));
        if (od.officials.some((x: RecipientOption) => x.official_id === pickedOfficial)) setOfficialId(pickedOfficial);
        const pickedMeeting = Number(params.get('meeting'));
        if (md.meetings.some((x: MeetingOption) => x.meeting_id === pickedMeeting)) setMeetingId(pickedMeeting);
      })
      .catch(() => setLoad({ status: 'error' }));
  }, []);

  // The chosen meeting's agenda items, for choosing one (SRS-508.3).
  useEffect(() => {
    setAgenda(null);
    setAgendaItemId(null);
    if (meetingId === null) return;
    const token = localStorage.getItem('access_token');
    let cancelled = false;
    fetch(`/api/meetings/${meetingId}`, { headers: token ? { Authorization: `Bearer ${token}` } : {}, cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled) setAgenda(Array.isArray(data?.agenda_items) ? data.agenda_items : []);
      })
      .catch(() => !cancelled && setAgenda([]));
    return () => {
      cancelled = true;
    };
  }, [meetingId]);

  // How to send it (team add-on): the chosen official's contact and the chosen
  // meeting's links, for the box beside the form. General until then.
  useEffect(() => {
    if (officialId === null) return setSend(null);
    const token = localStorage.getItem('access_token');
    const query = new URLSearchParams({ official_id: String(officialId) });
    if (meetingId !== null) query.set('meeting_id', String(meetingId));
    let cancelled = false;
    fetch(`/api/letters/send-info?${query}`, { headers: token ? { Authorization: `Bearer ${token}` } : {}, cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled) setSend(data?.send ?? null);
      })
      .catch(() => !cancelled && setSend(null));
    return () => {
      cancelled = true;
    };
  }, [officialId, meetingId]);

  const loaded = load.status === 'loaded' ? load : null;
  const official = loaded?.officials.find((o) => o.official_id === officialId) ?? null;
  const town = loaded?.towns.find((t) => t.name === official?.town_name) ?? null;
  const meetingChoices = useMemo(
    () => (loaded ? meetingsForTown(loaded.meetings, town?.town_id ?? null) : []),
    [loaded, town?.town_id],
  );
  const meeting = loaded?.meetings.find((m) => m.meeting_id === meetingId) ?? null;
  const meetingTown = loaded?.towns.find((t) => t.town_id === meeting?.town_id) ?? null;
  const when = (m: MeetingOption) =>
    m.start_at ? formatDashboardStart(m.start_at, loaded?.towns.find((t) => t.town_id === m.town_id)?.meeting_time_zone || 'America/New_York') : null;
  const agendaItem = agenda?.find((a) => a.agenda_item_id === agendaItemId) ?? null;
  const ready = official !== null && meeting !== null;

  // A new official's town may not include the chosen meeting.
  useEffect(() => {
    if (meetingId !== null && meeting && town && meeting.town_id !== town.town_id) setMeetingId(null);
  }, [town?.town_id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function generate() {
    if (!ready) return;
    setDraft({ status: 'generating' });
    try {
      const res = await fetch('/api/letters/draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('access_token') ?? ''}` },
        body: JSON.stringify({ official_id: officialId, meeting_id: meetingId, agenda_item_id: agendaItemId, points }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && typeof data?.draft === 'string' && data.draft.trim()) setDraft({ status: 'ready', text: data.draft });
      else setDraft({ status: 'failed' });
    } catch {
      setDraft({ status: 'failed' });
    }
  }

  return (
    <PageShell title="Write a letter">
      <p className="mt-3 max-w-2xl text-sm leading-relaxed text-fg-muted">
        Tell a local official what you think about a meeting or an agenda item. Choose who it&apos;s to and what it&apos;s about, and Civic Radar
        drafts a short letter you can edit and copy.
      </p>

      {load.status === 'loading' ? (
        <LeafLoader label="Loading officials and meetings…" />
      ) : load.status === 'signedOut' ? (
        <SignedOutNotice className="mt-8" message="You must be logged in to write a letter." />
      ) : load.status === 'error' ? (
        <Alert tone="error" role="alert" className="mt-8">The officials and meetings could not be loaded. Please try again.</Alert>
      ) : (
        <div className="mt-8 grid gap-4 xl:grid-cols-[minmax(0,48rem)_20rem] xl:items-start xl:gap-6">
          <div className="flex min-w-0 flex-col gap-4">
            {/* SRS-508.2: the recipient. */}
            <section className={SECTION} aria-labelledby="to-heading">
              <div className="flex items-start gap-3">
                <span className={STEP} aria-hidden="true">1</span>
                <div className="min-w-0 flex-1">
                  <label id="to-heading" htmlFor="letter-official" className={LABEL}>Who is it to?</label>
                  <p className={HELP}>Officials from your directory.</p>
                  {load.officials.length === 0 ? (
                    <p className="mt-3 text-sm text-fg-muted">
                      No officials yet. <Link href="/directory" className="font-semibold text-accent hover:underline">Open the officials directory</Link>
                    </p>
                  ) : (
                    <select
                      id="letter-official"
                      value={officialId ?? ''}
                      onChange={(e) => setOfficialId(e.target.value ? Number(e.target.value) : null)}
                      className={inputClasses('mt-3 cursor-pointer')}
                    >
                      <option value="">Choose an official</option>
                      {[...new Set(load.officials.map((o) => o.town_name ?? 'Other'))].sort().map((townName) => (
                        <optgroup key={townName} label={townName}>
                          {load.officials
                            .filter((o) => (o.town_name ?? 'Other') === townName)
                            .sort((a, b) => a.full_name.localeCompare(b.full_name))
                            .map((o) => (
                              <option key={o.official_id} value={o.official_id}>{recipientLabel(o)}</option>
                            ))}
                        </optgroup>
                      ))}
                    </select>
                  )}
                  {official ? (
                    <p data-testid="letter-recipient" className="mt-3 flex items-center gap-2 rounded-lg bg-accent-wash px-3 py-2 text-sm text-fg">
                      <Landmark className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
                      <span><span className="font-semibold">To:</span> {recipientLabel(official)}</span>
                    </p>
                  ) : null}
                </div>
              </div>
            </section>

            {/* SRS-508.3: the subject. */}
            <section className={SECTION} aria-labelledby="about-heading">
              <div className="flex items-start gap-3">
                <span className={STEP} aria-hidden="true">2</span>
                <div className="min-w-0 flex-1">
                  <label id="about-heading" htmlFor="letter-meeting" className={LABEL}>What is it about?</label>
                  <p className={HELP}>{town ? `Meetings in ${town.name}, upcoming first.` : 'Choose an official to see their town’s meetings first.'}</p>
                  <select
                    id="letter-meeting"
                    value={meetingId ?? ''}
                    onChange={(e) => setMeetingId(e.target.value ? Number(e.target.value) : null)}
                    className={inputClasses('mt-3 cursor-pointer')}
                  >
                    <option value="">Choose a meeting</option>
                    {meetingChoices.map((m) => (
                      <option key={m.meeting_id} value={m.meeting_id}>{[meetingName(m), when(m)].filter(Boolean).join(' · ')}</option>
                    ))}
                  </select>
                  {meeting && agenda && agenda.length > 0 ? (
                    <>
                      <label htmlFor="letter-agenda" className="mt-4 block text-sm font-semibold text-fg">Agenda item (optional)</label>
                      <select
                        id="letter-agenda"
                        value={agendaItemId ?? ''}
                        onChange={(e) => setAgendaItemId(e.target.value ? Number(e.target.value) : null)}
                        className={inputClasses('mt-2 cursor-pointer')}
                      >
                        <option value="">The whole meeting</option>
                        {agenda.map((a) => (
                          <option key={a.agenda_item_id} value={a.agenda_item_id}>{a.title}</option>
                        ))}
                      </select>
                    </>
                  ) : null}
                  {meeting ? (
                    <p data-testid="letter-subject" className="mt-3 flex items-center gap-2 rounded-lg bg-accent-wash px-3 py-2 text-sm text-fg">
                      <PenLine className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
                      <span>
                        <span className="font-semibold">About:</span> {subjectLabel(meetingName(meeting), when(meeting), agendaItem?.title ?? null)}
                        {meetingTown && meetingTown.name !== official?.town_name ? ` (${meetingTown.name})` : ''}
                      </span>
                    </p>
                  ) : null}
                </div>
              </div>
            </section>

            {/* The resident's own point, optional. */}
            <section className={SECTION} aria-labelledby="say-heading">
              <div className="flex items-start gap-3">
                <span className={STEP} aria-hidden="true">3</span>
                <div className="min-w-0 flex-1">
                  <label id="say-heading" htmlFor="letter-points" className={LABEL}>What do you want to say? (optional)</label>
                  <p id="letter-points-help" className={HELP}>A sentence or two is enough, like “I support the bike lanes but I’m worried about parking.”</p>
                  <textarea
                    id="letter-points"
                    aria-describedby="letter-points-help"
                    value={points}
                    maxLength={MAX_POINTS_LENGTH}
                    onChange={(e) => setPoints(e.target.value)}
                    rows={3}
                    className={inputClasses('mt-3 min-h-24 resize-y py-2.5')}
                  />
                  <p className="mt-1 text-right text-xs text-fg-muted">{points.length}/{MAX_POINTS_LENGTH}</p>
                </div>
              </div>
            </section>

            {/* SRS-508.1: the Generate draft control. */}
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={generate}
                disabled={!ready || draft.status === 'generating'}
                aria-describedby={!ready ? 'generate-help' : undefined}
                className={buttonClasses({ className: 'min-h-11 gap-2 px-5 disabled:cursor-not-allowed disabled:opacity-60' })}
              >
                <Sparkles className="h-4 w-4" aria-hidden="true" />
                {draft.status === 'generating' ? 'Generating draft…' : draft.status === 'ready' ? 'Generate a new draft' : 'Generate draft'}
              </button>
              {!ready ? <span id="generate-help" className="text-sm text-fg-muted">Choose an official and a meeting first.</span> : null}
            </div>

            <div aria-live="polite">
              {draft.status === 'generating' ? (
                <p className="rounded-xl border border-dashed border-line bg-card px-5 py-6 text-sm text-fg-muted">Writing your draft. This takes a few seconds…</p>
              ) : draft.status === 'failed' ? (
                // SRS-508.5
                <Alert tone="error" role="alert">{DRAFT_FAILED}</Alert>
              ) : null}
            </div>

            {/* SRS-508.4, SRS-509.1-509.3: the draft, editable, with Copy. */}
            {draft.status === 'ready' && official ? (
              <LetterDraft draft={draft.text} onChange={(text) => setDraft({ ...draft, text })} recipient={official.full_name} />
            ) : null}
          </div>

          {/* Team add-on: how to get the letter to the official. Beside the form on wide screens, below it on small ones. */}
          <aside className="xl:sticky xl:top-24">
            <HowToSend send={send && official && send.officialName === official.full_name ? send : null} letter={draft.status === 'ready' ? draft.text : null} />
          </aside>
        </div>
      )}
    </PageShell>
  );
}
