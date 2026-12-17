"use client";

import { useEffect, useState, useRef } from "react";
import LeafLoader from "../../components/art/LeafLoader";
import SignedOutNotice from "../../components/ui/SignedOutNotice";
import { announceAlertsSeen, onAlertsSeen } from "../../components/AlertNotifications";
import { describeAlerts, type AlertRow, type AlertView } from "../../../lib/alerts";
import { deliverySummary } from "../../../lib/alertsWeek";
import { AlertCards } from "./AlertCards";

export { AlertCards };
type Receipt = { alertIds: number[]; readAt: string };
type Status = "loading" | "signedOut" | "error" | "ready";

// SRS-404.3: loads the resident's in-app alerts with their token, and marks
// them as seen (SRS-405.6). This is the shell: it only fetches and keeps the
// result. lib/alerts.ts decides what each alert says and how the page groups
// them, and AlertCards below draws it.
export default function AlertsList() {
  const [status, setStatus] = useState<Status>("loading");
  const [alerts, setAlerts] = useState<AlertView[]>([]);
  const [saving, setSaving] = useState(false);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [delivery, setDelivery] = useState("");
  const version = useRef(0);
  const [saveError, setSaveError] = useState(false);

  useEffect(() => {
    const token = localStorage.getItem("access_token");
    if (!token) {
      setStatus("signedOut");
      return;
    }
    loadAlerts(token);
    fetch("/api/email-preferences", { headers: { Authorization: `Bearer ${token}` } })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data?.deliveryState) return;
        setDelivery(deliverySummary(data));
      })
      .catch(() => {});
  }, []);

  // SRS-405.7: refresh the feed when the bell marks an alert seen.
  useEffect(
    () =>
      onAlertsSeen("page", () => {
        const token = localStorage.getItem("access_token");
        if (token) loadAlerts(token);
      }),
    [],
  );

  useEffect(() => {
    if (!receipt) return;
    const timeout = setTimeout(() => setReceipt(null), 10000);
    return () => clearTimeout(timeout);
  }, [receipt]);

  async function loadAlerts(accessToken: string) {
    const request = ++version.current;
    try {
      const res = await fetch("/api/alerts?context=1", { headers: { Authorization: `Bearer ${accessToken}` } });
      if (res.status === 401) {
        setStatus("signedOut");
        return;
      }
      const data = await res.json();
      if (request !== version.current) return;
      if (!res.ok || !Array.isArray(data.alerts)) {
        setStatus("error");
        return;
      }
      setAlerts(describeAlerts(data.alerts as AlertRow[]));
      setStatus("ready");
    } catch {
      if (request === version.current) setStatus("error");
    }
  }

  // The alerts only show as seen once the server has saved it, so the page
  // never says something is seen that will come back as new on reload.
  async function markSeen(alertIds: number[], undo?: string) {
    const token = localStorage.getItem("access_token");
    if (!token) {
      setStatus("signedOut");
      return;
    }
    setSaving(true);
    setSaveError(false);
    try {
      const res = await fetch("/api/alerts/seen", {
        method: "PATCH",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ alertIds, undo }),
      });
      if (res.status === 401) {
        setStatus("signedOut");
        return;
      }
      if (!res.ok) {
        setSaveError(true);
        return;
      }
      const result = await res.json();
      const changed = new Set<number>(result.alertIds);
      version.current++;
      setReceipt(!undo && changed.size ? result : null);
      setAlerts((current) => current.map((a) => (changed.has(a.id) ? { ...a, seen: !undo } : a)));
      if (changed.size !== alertIds.length) await loadAlerts(token);
      announceAlertsSeen("page");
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
          Could not save those changes. Please try again.
        </p>
      ) : null}
      <AlertCards
        alerts={alerts}
        now={new Date()}
        onMarkSeen={markSeen}
        saving={saving}
        delivery={delivery}
        initialTarget={Number(window.location.hash.match(/^#alert-(\d+)$/)?.[1]) || undefined}
      />
      {receipt && (
        <div
          role="status"
          className="fixed bottom-5 left-1/2 z-50 flex max-w-[95vw] -translate-x-1/2 items-center gap-4 rounded-xl bg-accent-strong px-5 py-3 text-sm text-on-dark shadow-lg"
        >
          <span>Marked {receipt.alertIds.length} as seen</span>
          <button
            className="min-h-9 font-bold underline"
            disabled={saving}
            onClick={() => markSeen(receipt.alertIds, receipt.readAt)}
          >
            Undo
          </button>
        </div>
      )}
    </>
  );
}
