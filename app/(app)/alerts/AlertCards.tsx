"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import EmptyArt from "../../components/art/EmptyArt";
import Button from "../../components/ui/Button";
import { type AlertView } from "../../../lib/alerts";
import { initialFilters, weekAhead, type Filters } from "../../../lib/alertsWeek";
import { MeetingUpdates } from "./MeetingUpdates";

type CardsProps = {
  alerts: AlertView[];
  now?: Date;
  onMarkSeen?: (ids: number[]) => void;
  saving?: boolean;
  delivery?: string;
  initialTarget?: number;
};

export function AlertCards({ alerts, now = new Date(), onMarkSeen, saving, delivery, initialTarget }: CardsProps) {
  const [filters, setFilters] = useState({ ...initialFilters, includeSeen: !!initialTarget });
  const [target, setTarget] = useState<number | null>(initialTarget ?? null);
  const page = weekAhead(alerts, now, filters);
  function filter(patch: Partial<Filters>) {
    setTarget(null);
    setFilters((current) => ({ ...current, ...patch }));
  }

  // A bell click can mark an alert seen before navigation, even on this page.
  useEffect(() => {
    function reveal() {
      const id = Number(window.location.hash.match(/^#alert-(\d+)$/)?.[1]);
      if (!id) return;
      setTarget(id);
      setFilters({ ...initialFilters, includeSeen: true });
    }
    window.addEventListener("hashchange", reveal);
    return () => window.removeEventListener("hashchange", reveal);
  }, []);
  useEffect(() => {
    if (target) document.getElementById(`alert-${target}`)?.scrollIntoView({ block: "center" });
  }, [target, alerts]);

  if (!page.seen && !page.unseen)
    return (
      <div className="flex flex-col items-center gap-3 py-12 text-center text-fg-muted">
        <EmptyArt scene="tree" />
        <h2 className="font-semibold text-fg">No updates yet.</h2>
        <p>Follow towns, topics or meetings to get updates here.</p>
        <Link href="/preferences" className="font-semibold text-accent-soft underline">
          Choose towns &amp; topics
        </Link>
      </div>
    );

  return (
    <div className="mt-3 flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-fg-muted" aria-live="polite">
          {page.unseen} new {page.unseen === 1 ? "update" : "updates"} ·{" "}
          <Link href="/dashboard" className="font-semibold text-accent-soft hover:underline">
            Full schedule on the Dashboard
          </Link>
        </p>
        {onMarkSeen && (
          <Button disabled={saving || !page.ids.length} onClick={() => onMarkSeen(page.ids)}>
            Mark {page.ids.length} as seen
          </Button>
        )}
      </div>
      <section aria-label="Filter by day" className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
        {page.tiles.map((tile) => (
          <button
            type="button"
            key={tile.key}
            aria-pressed={filters.day === tile.key}
            onClick={() => filter({ day: tile.key })}
            className="rounded-xl border border-line bg-card p-3 text-left hover:border-accent aria-pressed:border-accent aria-pressed:bg-accent-wash aria-pressed:ring-1 aria-pressed:ring-accent"
          >
            <span className="mb-1 flex items-center justify-between gap-1 text-xs font-semibold text-fg-muted">
              {tile.caption ?? (tile.key === "all" ? "Full feed" : tile.key === "past" ? "Archive" : "Local dates")}
              {tile.changed && (
                <span className="size-2 shrink-0 rounded-full bg-warning" title="Includes a schedule change" />
              )}
            </span>
            <span className="block text-sm font-semibold">{tile.label}</span>
            <span className="mt-1 block text-xs text-fg-muted">
              {tile.count} {tile.count === 1 ? "alert" : "alerts"} · {tile.meetings}{" "}
              {tile.meetings === 1 ? "meeting" : "meetings"}
            </span>
          </button>
        ))}
      </section>
      <div className="flex flex-wrap items-center gap-2 rounded-xl bg-raised p-3 text-sm">
        {(
          [
            ["all", "Everything"],
            ["change", "Changes only"],
            ["record", "Minutes & recordings"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            className="min-h-10 rounded-full border border-line bg-card px-3 font-semibold hover:border-accent aria-pressed:bg-accent-strong aria-pressed:text-on-dark"
            aria-pressed={filters.kind === key}
            onClick={() => filter({ kind: key })}
          >
            {label}
          </button>
        ))}
        {page.towns.length > 1 && (
          <select
            className="min-h-10 max-w-full rounded-md border border-line bg-card px-3"
            aria-label="Filter by town"
            value={filters.town}
            onChange={(e) => filter({ town: e.target.value })}
          >
            <option value="">All towns</option>
            {page.towns.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        )}
        <label className="flex min-h-10 items-center gap-2 sm:ml-auto">
          <input
            className="size-4 accent-accent"
            type="checkbox"
            checked={filters.includeSeen}
            onChange={(e) => filter({ includeSeen: e.target.checked })}
          />
          Include already seen ({page.seen})
        </label>
      </div>
      {!page.cards.length && (
        <div className="rounded-xl border border-line bg-card p-8 text-center">
          {!page.unseen && !filters.includeSeen ? (
            <>
              <h2 className="mb-3 text-lg font-semibold">You’re all caught up.</h2>
              <Button onClick={() => filter({ ...initialFilters, includeSeen: true })}>
                Show {page.seen} seen {page.seen === 1 ? "update" : "updates"}
              </Button>
            </>
          ) : (
            <>
              <h2 className="mb-3 text-lg font-semibold">Nothing matches these filters</h2>
              <Button variant="secondary" onClick={() => filter(initialFilters)}>
                Reset filters
              </Button>
            </>
          )}
        </div>
      )}
      {page.cards.map((card) => (
        <MeetingUpdates
          key={card.meetingId}
          card={card}
          target={target}
          clearTarget={() => setTarget(null)}
          onMarkSeen={onMarkSeen}
          saving={saving}
        />
      ))}
      <div className="flex flex-wrap justify-between gap-3 border-t border-line py-4 text-sm text-fg-muted">
        {delivery && <span>Email delivery: {delivery}</span>}
        <Link className="font-semibold text-accent-soft hover:underline" href="/preferences#digest-schedule-heading">
          Adjust email preferences →
        </Link>
      </div>
    </div>
  );
}
