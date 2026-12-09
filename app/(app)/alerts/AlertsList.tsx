"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Clock3, MapPin } from "lucide-react";
import EmptyArt from "../../components/art/EmptyArt";
import LeafLoader from "../../components/art/LeafLoader";
import Badge, { type BadgeTone } from "../../components/ui/Badge";
import Button from "../../components/ui/Button";
import { cardClasses } from "../../components/ui/Card";
import SignedOutNotice from "../../components/ui/SignedOutNotice";
import { announceAlertsSeen, onAlertsSeen } from "../../components/AlertNotifications";
import {
  describeAlerts,
  layoutAlerts,
  meetingLabel,
  NOT_PROVIDED,
  sectionAlertIds,
  upcomingMeetingRows,
  type AlertKind,
  type AlertRow,
  type AlertSections,
  type AlertView,
  type MeetingCard,
  type MeetingRecord,
  type UpcomingMeeting,
} from "../../../lib/alerts";

type Status = "loading" | "signedOut" | "error" | "ready";

// SRS-404.3: loads the resident's in-app alerts with their token, and marks
// them as seen (SRS-405.6). This is the shell: it only fetches and keeps the
// result. lib/alerts.ts decides what each alert says and how the page groups
// them, and AlertCards below draws it.
export default function AlertsList() {
  const [status, setStatus] = useState<Status>("loading");
  const [alerts, setAlerts] = useState<AlertView[]>([]);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);

  useEffect(() => {
    const token = localStorage.getItem("access_token");
    if (!token) {
      setStatus("signedOut");
      return;
    }
    loadAlerts(token);
  }, []);

  // SRS-405.7: the bell marked some as seen, so reload to move them down.
  useEffect(
    () =>
      onAlertsSeen("page", () => {
        const token = localStorage.getItem("access_token");
        if (token) loadAlerts(token);
      }),
    [],
  );

  // SRS-405.7: an alert opened from the bell is at /alerts#alert-<id>. Once the
  // alerts are drawn, unfold the seen section if it is in there, then scroll to it.
  useEffect(() => {
    if (status !== "ready") return;
    const target = window.location.hash.startsWith("#alert-") ? document.getElementById(window.location.hash.slice(1)) : null;
    if (!target) return;
    const folded = target.closest("details");
    if (folded) folded.open = true;
    target.scrollIntoView({ block: "center" });
  }, [status, alerts]);

  async function loadAlerts(accessToken: string) {
    try {
      const res = await fetch("/api/alerts", { headers: { Authorization: `Bearer ${accessToken}` } });
      if (res.status === 401) {
        setStatus("signedOut");
        return;
      }
      const data = await res.json();
      if (!res.ok || !Array.isArray(data.alerts)) {
        setStatus("error");
        return;
      }
      setAlerts(describeAlerts(data.alerts as AlertRow[]));
      setStatus("ready");
    } catch {
      setStatus("error");
    }
  }

  // The alerts only show as seen once the server has saved it, so the page
  // never says something is seen that will come back as new on reload.
  async function markSeen(alertIds: number[]) {
    const token = localStorage.getItem("access_token");
    if (!token) {
      setStatus("signedOut");
      return;
    }
    setSaving(true);
    setSaveError(false);
    try {
      const res = await fetch("/api/alerts/seen", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ alertIds }),
      });
      if (res.status === 401) {
        setStatus("signedOut");
        return;
      }
      if (!res.ok) {
        setSaveError(true);
        return;
      }
      const marked = new Set(alertIds);
      setAlerts((current) => current.map((alert) => (marked.has(alert.id) ? { ...alert, seen: true } : alert)));
      announceAlertsSeen("page"); // SRS-405.7: the bell's count goes down too
    } catch {
      setSaveError(true);
    } finally {
      setSaving(false);
    }
  }

  if (status === "loading") return <LeafLoader label="Loading alerts…" />;
  if (status === "signedOut") return <SignedOutNotice message="Sign in to see updates about your meetings." />;
  if (status === "error") {
    return (
      <p className="rounded-md bg-warning/10 px-5 py-4 text-sm leading-relaxed text-warning">
        Could not load alerts. Please try again later.
      </p>
    );
  }

  return (
    <>
      {saveError ? (
        <p role="alert" className="mb-4 rounded-md bg-warning/10 px-5 py-4 text-sm leading-relaxed text-warning">
          Could not mark those updates as seen. Please try again.
        </p>
      ) : null}
      <AlertCards alerts={alerts} now={new Date()} onMarkSeen={markSeen} saving={saving} />
    </>
  );
}

type CardsProps = {
  alerts: AlertView[];
  now?: Date;
  onMarkSeen?: (alertIds: number[]) => void;
  saving?: boolean;
};

/**
 * The Alerts page body (#828). A summary of schedule changes to check comes
 * first, linking down to each meeting. Then news about upcoming meetings,
 * grouped by day with the soonest first, and news from past meetings. Each
 * meeting is one card: its name on top, then its alerts with schedule changes
 * first. Every alert keeps its own details: what is new (SRS-404.3), that the
 * meeting is coming up with its details (SRS-402.1, SRS-402.2), a change's previous and new values
 * (SRS-402.7), or a meeting record's date, type, summary, and file link
 * (SRS-403.2). Seen alerts (SRS-405.6) fold away at the bottom.
 */
export function AlertCards({ alerts, now = new Date(), onMarkSeen, saving = false }: CardsProps) {
  if (alerts.length === 0) {
    return (
      <div className="flex min-h-[260px] flex-col items-center justify-center gap-3 px-6 py-12 text-center text-fg-muted">
        <EmptyArt scene="tree" />
        <p className="text-base font-semibold text-fg">No updates yet.</p>
        <p className="max-w-sm text-sm">
          When a meeting that matters to you is coming up, changes, or gets a new agenda item, document, or recording, it will show up here.
        </p>
      </div>
    );
  }

  const page = layoutAlerts(alerts, now);
  const unseenIds = sectionAlertIds(page.unseen);
  const changeCount = page.changes.length;

  return (
    <div className="flex flex-col gap-8">
      {changeCount > 0 ? (
        <nav aria-labelledby="changes-heading" className="rounded-xl border border-warning/40 bg-warning/10 px-5 py-4">
          <h2 id="changes-heading" className="text-base font-semibold text-fg">
            {changeCount} {changeCount === 1 ? "change" : "changes"} to check before you go
          </h2>
          <ul className="mt-2 flex flex-col gap-1 text-sm">
            {page.changes.map((change) => (
              <li key={change.alertId}>
                <a href={`#meeting-${change.meetingId}`} className="font-medium text-warning underline-offset-2 hover:underline">
                  {change.text}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}

      {page.unseen.count === 0 ? (
        <p className="rounded-md bg-raised px-5 py-4 text-sm leading-relaxed text-fg-muted">
          You&apos;re all caught up. New updates about your meetings will show up here.
        </p>
      ) : onMarkSeen ? (
        <div className="-mb-4 flex justify-end">
          <Button type="button" variant="secondary" disabled={saving} onClick={() => onMarkSeen(unseenIds)}>
            Mark all as seen
          </Button>
        </div>
      ) : null}

      <Sections sections={page.unseen} anchors onMarkSeen={onMarkSeen} saving={saving} />

      {page.seen.count > 0 ? (
        <details className="group rounded-xl border border-line px-5 py-4">
          <summary className="cursor-pointer text-sm font-semibold text-fg-muted">
            Show {page.seen.count} {page.seen.count === 1 ? "update" : "updates"} you have already seen
          </summary>
          <div className="mt-5 flex flex-col gap-8">
            <Sections sections={page.seen} anchors={false} saving={saving} />
          </div>
        </details>
      ) : null}
    </div>
  );
}

// The upcoming and past sections for one set of alerts (unseen or seen).
function Sections({
  sections,
  anchors,
  onMarkSeen,
  saving,
}: {
  sections: AlertSections;
  anchors: boolean;
  onMarkSeen?: (alertIds: number[]) => void;
  saving: boolean;
}) {
  return (
    <>
      {sections.upcoming.length > 0 ? (
        <section aria-label="News about your upcoming meetings" className="flex flex-col gap-5">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 className="text-lg font-semibold text-fg">News about your upcoming meetings</h2>
            <Link href="/dashboard" className="text-sm font-semibold text-accent hover:underline">
              Full schedule on the Dashboard
            </Link>
          </div>
          {sections.upcoming.map((day) => (
            <div key={day.key} className="flex flex-col gap-3">
              <h3 className="text-sm font-semibold text-fg">
                {day.label}
                {day.date ? <span className="ml-2 font-normal text-fg-muted">{day.date}</span> : null}
              </h3>
              <ul className="flex flex-col gap-3">
                {day.meetings.map((card) => (
                  <li key={card.meetingId}>
                    <MeetingCardView card={card} anchor={anchors} onMarkSeen={onMarkSeen} saving={saving} />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      ) : null}

      {sections.past.length > 0 ? (
        <section aria-label="New from past meetings" className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold text-fg">New from past meetings</h2>
          <ul className="flex flex-col gap-3">
            {sections.past.map((card) => (
              <li key={card.meetingId}>
                <MeetingCardView card={card} anchor={anchors} onMarkSeen={onMarkSeen} saving={saving} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}

// One meeting: its name as the largest text, then each alert about it. The
// name links to the meeting's details page, and that link stretches over the
// whole card so the card stays one big target. The Mark as seen button and the
// file links sit above it (relative z-10), so they still work on their own.
function MeetingCardView({
  card,
  anchor,
  onMarkSeen,
  saving,
}: {
  card: MeetingCard;
  anchor: boolean;
  onMarkSeen?: (alertIds: number[]) => void;
  saving: boolean;
}) {
  return (
    <article
      id={anchor ? `meeting-${card.meetingId}` : undefined}
      className={cardClasses(
        "relative flex scroll-mt-6 flex-col gap-4 transition hover:border-accent focus-within:ring-2 focus-within:ring-accent",
      )}
    >
      <header className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h3 className="break-words text-lg font-semibold leading-snug text-fg">
            <Link
              href={card.meetingHref}
              className="after:absolute after:inset-0 after:rounded-xl after:content-[''] hover:text-accent focus:outline-none"
            >
              {card.meetingTitle}
            </Link>
          </h3>
          <p className="flex items-start gap-2 text-xs text-fg-muted">
            <MapPin aria-hidden="true" className="mt-px h-3.5 w-3.5 shrink-0" />
            {card.town}
            {card.meetingStart ? ` · ${card.meetingStart}` : ""}
          </p>
        </div>
        {onMarkSeen ? (
          <Button
            type="button"
            variant="secondary"
            className="relative z-10 shrink-0"
            disabled={saving}
            aria-label={`Mark as seen: ${meetingLabel(card)}`}
            onClick={() => onMarkSeen(card.alerts.map((alert) => alert.id))}
          >
            Mark as seen
          </Button>
        ) : null}
      </header>

      <ul aria-label={`Updates about ${meetingLabel(card)}`} className="flex flex-col divide-y divide-line">
        {card.alerts.map((alert) => (
          <li
            key={alert.id}
            id={`alert-${alert.id}`}
            className="-mx-2 flex scroll-mt-24 flex-col gap-1.5 rounded-md px-2 py-3 first:pt-0 last:pb-0 target:bg-accent-wash/60"
          >
            <AlertDetails alert={alert} />
          </li>
        ))}
      </ul>
    </article>
  );
}

// Schedule changes stand out in warning colour; the rest are calmer.
const KIND_TONES: Record<AlertKind, BadgeTone> = {
  change: "warning",
  upcoming: "success",
  record: "info",
  material: "neutral",
};

// What one alert says: what happened, its details, and when it was found.
function AlertDetails({ alert }: { alert: AlertView }) {
  return (
    <>
      <Badge tone={KIND_TONES[alert.kind]} className={alert.kind === "change" ? "font-semibold" : undefined}>
        {alert.headline}
      </Badge>
      {alert.upcoming ? (
        <UpcomingMeetingDetails meeting={alert.upcoming} />
      ) : alert.record ? (
        <MeetingRecordDetails record={alert.record} />
      ) : alert.detail ? (
        <p className="break-words text-base font-semibold leading-relaxed text-fg">{alert.detail}</p>
      ) : null}
      {alert.change ? (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm leading-relaxed">
          <dt className="text-fg-muted">Previous</dt>
          <dd className="break-all text-fg-muted">{alert.change.previous}</dd>
          <dt className="text-fg-muted">New</dt>
          <dd className="break-all font-semibold text-fg">{alert.change.current}</dd>
        </dl>
      ) : null}
      {alert.foundAt ? (
        <p className="flex items-start gap-2 text-xs text-fg-muted">
          <Clock3 aria-hidden="true" className="mt-px h-3.5 w-3.5 shrink-0" />
          Found {alert.foundAt}
        </p>
      ) : null}
    </>
  );
}

// SRS-402.2: what a resident needs to plan for a new upcoming meeting. The
// title, town, start time with time zone, and meeting details link are in the
// card's header. Every other detail gets a line, and one the source didn't
// provide says "Not provided by the source" (SRS-402.6). Links sit above the
// stretched meeting link and open in a new tab.
function UpcomingMeetingDetails({ meeting }: { meeting: UpcomingMeeting }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm leading-relaxed">
      {upcomingMeetingRows(meeting).map((row) => (
        <div key={row.label} className="contents">
          <dt className="text-fg-muted">{row.label}</dt>
          <dd className="break-words">
            {row.href ? (
              <a
                href={row.href}
                target="_blank"
                rel="noopener noreferrer"
                className="relative z-10 font-semibold text-accent hover:underline"
              >
                {row.text}
              </a>
            ) : (
              <span className={row.text === NOT_PROVIDED ? "text-fg-muted" : "text-fg"}>{row.text}</span>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

// SRS-403.2: the meeting-record details. CivicClerk sends the PDF as a
// download, so the link says so. It sits above the stretched meeting link, so
// clicking it gets the file instead of opening the meeting.
function MeetingRecordDetails({ record }: { record: MeetingRecord }) {
  return (
    <>
      <p className="break-words text-base font-semibold leading-relaxed text-fg">{record.materialTitle}</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm leading-relaxed">
        <dt className="text-fg-muted">Meeting date</dt>
        <dd className="text-fg">{record.meetingDate}</dd>
        <dt className="text-fg-muted">Type</dt>
        <dd className="text-fg">{record.materialType}</dd>
        <dt className="text-fg-muted">Summary</dt>
        <dd className="text-fg">{record.summaryStatus}</dd>
      </dl>
      {record.materialUrl ? (
        <a
          href={record.materialUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="relative z-10 w-fit text-sm font-semibold text-accent hover:underline"
        >
          {record.materialType === "Recording" ? "Watch the recording" : "Download the PDF from CivicClerk"}
        </a>
      ) : null}
    </>
  );
}
