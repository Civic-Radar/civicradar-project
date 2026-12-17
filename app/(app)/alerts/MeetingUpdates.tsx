import Link from "next/link";
import { useState } from "react";
import { Check, Clock3, TriangleAlert } from "lucide-react";
import Badge from "../../components/ui/Badge";
import Button, { buttonClasses } from "../../components/ui/Button";
import { cx } from "../../components/ui/cx";
import {
  meetingLabel,
  NOT_PROVIDED,
  upcomingMeetingRows,
  type AlertView,
  type MeetingRecord,
  type UpcomingMeeting,
} from "../../../lib/alerts";
import type { WeekCard } from "../../../lib/alertsWeek";
import { topicClass } from "../../../lib/topicColors";

type Props = {
  card: WeekCard;
  target: number | null;
  clearTarget: () => void;
  onMarkSeen?: (ids: number[]) => void;
  saving?: boolean;
};

export function MeetingUpdates({ card, target, clearTarget, onMarkSeen, saving }: Props) {
  const [expanded, setExpanded] = useState(false);
  const { alerts, ids, canceled, timeChange, backOn, date, limit } = card;
  const { source, topics, followed, agendaHref } = alerts[0];
  const open = expanded || alerts.slice(limit).some((a) => a.id === target);
  const visible = open ? alerts : alerts.slice(0, limit);
  const hidden = alerts.slice(limit);
  const agenda = hidden.filter((a) => a.headline === "New agenda item").length;
  const documents = hidden.filter((a) => a.headline === "New document").length;
  const summary = [
    agenda && `${agenda} agenda ${agenda === 1 ? "item" : "items"}`,
    documents && `${documents} ${documents === 1 ? "document" : "documents"}`,
  ]
    .filter(Boolean)
    .join(", ");
  const label = meetingLabel(card);
  const time = Boolean(timeChange && !canceled);
  const tone = canceled
    ? "bg-danger text-surface"
    : time
      ? "bg-warning text-surface"
      : "bg-accent-wash text-accent-soft";
  const mark = ids.length > 1 ? `Mark all (${ids.length}) as seen` : "Mark as seen";
  return (
    <article
      id={`meeting-${card.meetingId}`}
      className={cx(
        "rounded-xl border border-line bg-card p-4 [overflow-wrap:anywhere] sm:p-5",
        canceled ? "border-l-4 border-l-danger" : time ? "border-l-4 border-l-warning" : "",
        !ids.length && "bg-raised",
      )}
    >
      <header className="flex flex-wrap items-start gap-3">
        <div
          aria-hidden="true"
          className={cx("flex size-14 shrink-0 flex-col items-center justify-center rounded-lg", tone)}
        >
          <span className="text-xs font-bold uppercase tracking-wide">{date.month || "—"}</span>
          <span className="font-display text-2xl leading-none">{date.day || "N/A"}</span>
        </div>
        <div className="min-w-0 flex-[1_1_12rem]">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-bold leading-snug">
              <Link className="hover:text-accent-soft hover:underline" href={card.meetingHref}>
                {card.meetingTitle}
              </Link>
            </h2>
            {canceled && <span className={`rounded-md px-2 py-1 text-xs font-bold ${tone}`}>Canceled</span>}
            {backOn && (
              <span className="rounded-md bg-accent-wash px-2 py-1 text-xs font-bold text-accent-soft">
                Meeting is back on
              </span>
            )}
            {time && <span className={`rounded-md px-2 py-1 text-xs font-bold ${tone}`}>Time changed</span>}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-fg-muted">
            {time && timeChange?.change && <s>{timeChange.change.previous}</s>}
            <span className={time ? "font-bold text-fg" : ""}>
              {card.town} · {card.meetingStart || "Date not available"}
            </span>
            {topics.map((topic) => (
              <span key={topic} className={`rounded-md px-2 py-1 text-xs font-semibold ${topicClass(topic)}`}>
                {topic}
              </span>
            ))}
            {followed && <Badge tone="info">Followed</Badge>}
            {alerts.length > 1 && <Badge>{alerts.length} updates</Badge>}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            href={card.meetingHref}
            aria-label={`Details: ${label}`}
            className={buttonClasses({ variant: "secondary" })}
          >
            Details
          </Link>
          {onMarkSeen && ids.length > 0 && (
            <Button
              variant={ids.length > 1 ? "primary" : "secondary"}
              disabled={saving}
              aria-label={`${mark}: ${label}`}
              onClick={() => onMarkSeen(ids)}
            >
              {mark}
            </Button>
          )}
        </div>
      </header>
      <ul className="mt-4 grid gap-2 sm:ml-[68px]" aria-label={`Updates about ${label}`}>
        {visible.map((alert) => {
          const earlier = card.earlier.has(alert.id);
          const danger = !earlier && canceled && alert.headline === "Cancellation status changed";
          const warning = !earlier && alert.headline === "Start time changed";
          return (
            <li
              key={alert.id}
              id={`alert-${alert.id}`}
              className={cx(
                "flex min-w-0 scroll-mt-24 items-start justify-between gap-2 rounded-md border-l-4 p-3 text-sm target:ring-2 target:ring-accent",
                danger
                  ? "border-danger bg-danger-wash"
                  : warning
                    ? "border-warning bg-warning/10"
                    : earlier || alert.seen
                      ? "border-line bg-raised"
                      : "border-accent bg-raised",
              )}
            >
              <div className="flex min-w-0 flex-col gap-1.5">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <strong
                    className={cx(
                      "inline-flex items-center gap-1.5",
                      danger ? "text-danger-soft" : warning ? "text-warning" : "",
                    )}
                  >
                    {danger ? (
                      <TriangleAlert size={16} aria-hidden />
                    ) : warning ? (
                      <Clock3 size={16} aria-hidden />
                    ) : null}
                    {alert.headline}
                  </strong>
                  {earlier && <Badge>Earlier change</Badge>}
                  {alert.foundAt && <span className="text-xs text-fg-muted">Found {alert.foundAt}</span>}
                </div>
                {alert.change ? (
                  <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1">
                    <dt className="text-fg-muted">Previous</dt>
                    <dd className="text-fg-muted line-through">{alert.change.previous}</dd>
                    <dt>{earlier ? "Then" : "New"}</dt>
                    <dd
                      className={cx(
                        "w-fit max-w-full",
                        !earlier && "font-bold",
                        warning && "rounded bg-warning/15 px-2 py-1",
                        danger && "text-danger-soft",
                      )}
                    >
                      {alert.change.current}
                    </dd>
                  </dl>
                ) : alert.record ? (
                  <MeetingRecordDetails record={alert.record} />
                ) : alert.upcoming ? (
                  <>
                    <span>Location: {source.location || NOT_PROVIDED}</span>
                    {source.onlineLink && (
                      <a
                        className="font-semibold text-accent-soft underline"
                        href={source.onlineLink}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Join online
                      </a>
                    )}
                  </>
                ) : alert.detail ? (
                  <p>{alert.detail}</p>
                ) : null}
              </div>
              {alert.seen ? (
                <Badge>Seen</Badge>
              ) : ids.length > 1 && onMarkSeen ? (
                <button
                  className="flex size-10 shrink-0 items-center justify-center rounded-full border border-line bg-card text-accent-soft hover:border-accent"
                  title="Mark just this update as seen"
                  aria-label={`Mark just this update as seen: ${alert.headline}, ${label}`}
                  disabled={saving}
                  onClick={() => onMarkSeen([alert.id])}
                >
                  <Check size={18} aria-hidden />
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
      {alerts.length > limit && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm sm:ml-[68px]">
          <span className="text-fg-muted">
            {open
              ? `Showing all ${alerts.length} updates`
              : `+ ${hidden.length} more ${hidden.length === 1 ? "update" : "updates"}${summary ? " (" + summary + ")" : ""}`}
          </span>
          <button
            className="min-h-10 font-semibold text-accent-soft hover:underline"
            aria-expanded={open}
            onClick={() => {
              clearTarget();
              setExpanded(!open);
            }}
          >
            {open ? "Show fewer" : `Show all ${alerts.length} updates`}
          </button>
        </div>
      )}
      {agendaHref && (
        <p className="mt-3 text-sm sm:ml-[68px]">
          <a className="font-semibold text-accent-soft underline underline-offset-2" href={agendaHref}
            target="_blank" rel="noopener noreferrer">
            Check the official agenda for joining instructions (PDF)
          </a>
        </p>
      )}
      <details className="group mt-3 border-t border-line pt-3 text-sm sm:ml-[68px]">
        <summary className="cursor-pointer text-fg-muted">
          {source.governingBody && <span className="mr-4">Body: {source.governingBody}</span>}
          {source.location && <span className="mr-4">Where: {source.location}</span>}
          <span className="font-semibold text-accent-soft">
            <span className="group-open:hidden">Show source details</span>
            <span className="hidden group-open:inline">Hide source details</span>
          </span>
        </summary>
        <div className="mt-3">
          <UpcomingMeetingDetails meeting={source} />
        </div>
      </details>
    </article>
  );
}

function UpcomingMeetingDetails({ meeting }: { meeting: UpcomingMeeting }) {
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm leading-relaxed">
      {upcomingMeetingRows(meeting).map((row) => (
        <div key={row.label} className="contents">
          <dt className="text-fg-muted">{row.label}</dt>
          <dd className="break-words">
            {row.href ? (
              <a
                href={row.href}
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-accent-soft hover:underline"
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
// download, so the link says so.
function MeetingRecordDetails({ record }: { record: MeetingRecord }) {
  return (
    <>
      <p className="break-words text-base font-semibold leading-relaxed text-fg">{record.materialTitle}</p>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm leading-relaxed">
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
          className="w-fit text-sm font-semibold text-accent-soft hover:underline"
        >
          {record.materialType === "Recording" ? "Watch the recording" : "Download the PDF from CivicClerk"}
        </a>
      ) : null}
    </>
  );
}
