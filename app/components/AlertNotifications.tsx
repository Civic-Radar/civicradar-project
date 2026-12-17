"use client";

import { usePathname, useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Bell } from "lucide-react";
import {
  badgeText,
  describeAlerts,
  notificationSummary,
  type AlertKind,
  type AlertRow,
  type NotificationSummary,
} from "../../lib/alerts";

// SRS-405.7: alerts as notifications. One provider in the signed-in layout
// loads the alerts once and shares the unseen count with the bells (top bar and
// phone header) and the sidebar's Alerts item. lib/alerts.ts decides what
// counts and what each item says; this file only fetches and draws.

// Sent when alerts are marked as seen, so the bell and the Alerts page stay in
// step: whichever one marked them, the other reloads.
export const ALERTS_SEEN_EVENT = "civicradar:alerts-seen";
export type AlertsSeenSource = "bell" | "page";

export function announceAlertsSeen(source: AlertsSeenSource) {
  window.dispatchEvent(
    new CustomEvent(ALERTS_SEEN_EVENT, { detail: { source } }),
  );
}

export function onAlertsSeen(
  ignore: AlertsSeenSource,
  handler: () => void,
): () => void {
  function listener(event: Event) {
    if (
      (event as CustomEvent<{ source?: AlertsSeenSource }>).detail?.source !==
      ignore
    )
      handler();
  }
  window.addEventListener(ALERTS_SEEN_EVENT, listener);
  return () => window.removeEventListener(ALERTS_SEEN_EVENT, listener);
}

type AlertNotifications = {
  summary: NotificationSummary;
  // Saves the alerts as seen; true once the server has saved it.
  markSeen: (alertIds: number[]) => Promise<boolean>;
};

const EMPTY: NotificationSummary = { count: 0, ids: [], items: [] };
const Context = createContext<AlertNotifications | null>(null);

export function useAlertNotifications(): AlertNotifications | null {
  return useContext(Context);
}

function readToken(): string | null {
  try {
    return localStorage.getItem("access_token");
  } catch {
    return null; // storage can be blocked
  }
}

export function AlertNotificationsProvider({
  children,
}: {
  children: ReactNode;
}) {
  const pathname = usePathname();
  const [summary, setSummary] = useState<NotificationSummary>(EMPTY);

  // A failed load keeps the last count instead of dropping the badge to zero.
  const load = useCallback(async () => {
    const token = readToken();
    if (!token) return;
    try {
      const res = await fetch("/api/alerts", {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return;
      const data = await res.json();
      if (!Array.isArray(data.alerts)) return;
      setSummary(
        notificationSummary(
          describeAlerts(data.alerts as AlertRow[]),
          new Date(),
        ),
      );
    } catch {
      // Keep the last count.
    }
  }, []);

  // Reload on every page change, so new alerts show up as the resident moves around.
  useEffect(() => {
    load();
  }, [pathname, load]);

  // The Alerts page marked some as seen.
  useEffect(() => onAlertsSeen("bell", load), [load]);

  const markSeen = useCallback(
    async (alertIds: number[]) => {
      const token = readToken();
      if (!token || alertIds.length === 0) return false;
      try {
        const res = await fetch("/api/alerts/seen", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ alertIds }),
        });
        if (!res.ok) return false;
        await load();
        announceAlertsSeen("bell");
        return true;
      } catch {
        return false;
      }
    },
    [load],
  );

  return (
    <Context.Provider value={{ summary, markSeen }}>
      {children}
    </Context.Provider>
  );
}

// The headline colours match the Alerts page: changes stand out in warning colour.
const KIND_COLORS: Record<AlertKind, string> = {
  change: "text-warning",
  upcoming: "text-accent",
  record: "text-info-soft",
  material: "text-accent",
};

type PanelProps = {
  id: string;
  summary: NotificationSummary;
  busy: boolean;
  failed: boolean;
  onOpen: (alertId: number, href: string) => void;
  onMarkAll: () => void;
  onSeeAll: () => void;
};

/** The notification panel's contents. Kept free of hooks so tests can draw it. */
export function NotificationPanel({
  id,
  summary,
  busy,
  failed,
  onOpen,
  onMarkAll,
  onSeeAll,
}: PanelProps) {
  return (
    <section
      id={id}
      aria-label="New alerts"
      className="fixed inset-x-2 top-[72px] z-50 overflow-hidden rounded-2xl border border-line bg-card text-fg shadow-[0_18px_40px_rgba(21,39,29,0.18)] md:absolute md:inset-x-auto md:right-0 md:top-[calc(100%+8px)] md:w-[400px]"
    >
      <div className="flex items-center justify-between gap-3 py-2 pl-4 pr-2">
        <h2 className="text-base font-bold">
          Alerts{" "}
          <span className="font-medium text-fg-muted">
            · {summary.count} new
          </span>
        </h2>
        {summary.count > 0 ? (
          <button
            type="button"
            onClick={onMarkAll}
            disabled={busy}
            className="min-h-11 rounded-md px-2 text-sm font-semibold text-accent hover:text-accent-strong disabled:opacity-60"
          >
            Mark all as seen
          </button>
        ) : null}
      </div>

      {failed ? (
        <p
          role="alert"
          className="border-t border-line bg-warning/10 px-4 py-3 text-sm text-warning"
        >
          Could not mark that as seen. Please try again.
        </p>
      ) : null}

      {summary.items.length === 0 ? (
        <p className="border-t border-line px-4 py-5 text-sm text-fg-muted">
          You&apos;re all caught up.
        </p>
      ) : (
        <ul>
          {summary.items.map((item) => (
            <li key={item.id} className="border-t border-line">
              <a
                href={item.href}
                aria-disabled={busy || undefined}
                onClick={(event) => {
                  event.preventDefault();
                  if (!busy) onOpen(item.id, item.href);
                }}
                className="flex gap-3 bg-accent-wash/40 px-4 py-3 text-left hover:bg-accent-wash focus:outline-none focus-visible:bg-accent-wash"
              >
                <span
                  className="mt-[7px] h-2 w-2 shrink-0 rounded-full bg-accent"
                  aria-hidden="true"
                />
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="break-words text-[15px] font-semibold">
                    {item.meeting}
                  </span>
                  <span
                    className={`text-sm font-semibold ${KIND_COLORS[item.kind]}`}
                  >
                    {item.headline}
                  </span>
                  {item.detail ? (
                    <span className="break-words text-sm text-fg-muted">
                      {item.detail}
                    </span>
                  ) : null}
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}

      <a
        href="/alerts"
        onClick={(event) => {
          event.preventDefault();
          onSeeAll();
        }}
        className="block border-t border-line px-4 py-3.5 text-sm font-semibold text-accent hover:text-accent-strong"
      >
        {summary.count > summary.items.length
          ? `See all ${summary.count} alerts →`
          : "See all alerts →"}
      </a>
    </section>
  );
}

/**
 * The bell with its count. Opening an alert from the panel marks it as seen and
 * goes to it on the Alerts page. `tone` is "light" for the white top bar and
 * "dark" for the phone's dark header.
 */
export function AlertsBell({ tone }: { tone: "light" | "dark" }) {
  const notifications = useAlertNotifications();
  // Outside the signed-in layout there is nothing to count, so no bell.
  return notifications ? <BellButton tone={tone} notifications={notifications} /> : null;
}

function BellButton({ tone, notifications }: { tone: "light" | "dark"; notifications: AlertNotifications }) {
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelId = `alerts-panel-${tone}`;

  // Close when the page changes.
  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  // While open: Escape closes it, and so does a click outside it.
  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    }
    function onPointerDown(event: PointerEvent) {
      if (!wrapperRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open]);

  const { summary, markSeen } = notifications;
  const badge = badgeText(summary.count);

  async function openAlert(alertId: number, href: string) {
    setBusy(true);
    setFailed(false);
    const saved = await markSeen([alertId]);
    setBusy(false);
    if (!saved) {
      setFailed(true);
      return;
    }
    setOpen(false);
    // Same-page navigation must notify the feed so it can reveal a seen or folded row.
    if (pathname === "/alerts") {
      window.location.hash = href.slice(href.indexOf("#"));
    } else {
      router.push(href);
    }
  }

  async function markAll() {
    setBusy(true);
    setFailed(false);
    const saved = await markSeen(summary.ids);
    setBusy(false);
    if (!saved) setFailed(true);
  }

  const buttonTone =
    tone === "light"
      ? `border border-line text-fg hover:bg-accent-wash ${open ? "bg-accent-wash" : "bg-card"}`
      : `text-sidebar-muted hover:bg-sidebar-active hover:text-on-dark ${open ? "bg-sidebar-active text-on-dark" : ""}`;
  const badgeTone =
    tone === "light"
      ? "-right-1 -top-1 border-2 border-card bg-accent text-on-dark"
      : "right-0 top-0.5 bg-lime text-sidebar";

  return (
    <div ref={wrapperRef} className="md:relative">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => {
          setFailed(false);
          setOpen((value) => !value);
        }}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-label={
          summary.count > 0
            ? `Alerts, ${summary.count} new`
            : "Alerts, none new"
        }
        className={`relative flex h-11 w-11 items-center justify-center rounded-full transition-colors ${buttonTone}`}
      >
        <Bell className="h-5 w-5" strokeWidth={1.8} aria-hidden="true" />
        {badge ? (
          <span
            className={`absolute flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] font-bold leading-none ${badgeTone}`}
            aria-hidden="true"
          >
            {badge}
          </span>
        ) : null}
      </button>
      {open ? (
        <NotificationPanel
          id={panelId}
          summary={summary}
          busy={busy}
          failed={failed}
          onOpen={openAlert}
          onMarkAll={markAll}
          onSeeAll={() => {
            setOpen(false);
            router.push("/alerts");
          }}
        />
      ) : null}
    </div>
  );
}

/** The slim white bar above every signed-in page from 768px up, with the bell on the right. */
export function TopBar() {
  return (
    <header className="sticky top-0 z-30 hidden h-16 items-center justify-end border-b border-line bg-card px-6 md:flex">
      <AlertsBell tone="light" />
    </header>
  );
}
