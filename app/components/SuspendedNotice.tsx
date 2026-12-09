"use client";

// SRS-106.2, KJ, Suspended account access.
// Shown instead of any signed-in page, the dashboard included, while the account
// is suspended. The account's data is kept (SRS-106.4), so it says so.

import { useState } from "react";
import { endServerSession } from "../../lib/signOut";
import { buttonClasses } from "./ui/Button";
import { cardClasses } from "./ui/Card";

export default function SuspendedNotice({ token }: { token: string | null }) {
  const [signingOut, setSigningOut] = useState(false);

  async function signOut() {
    setSigningOut(true);
    await endServerSession(token);
    try {
      localStorage.removeItem("access_token");
    } catch {
      // Storage can be blocked; there is nothing saved to remove then.
    }
    window.location.replace("/login");
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-surface px-4 text-fg">
      <section role="alert" className={cardClasses("w-full max-w-md text-center")}>
        <p className="mb-3 text-xs font-semibold uppercase tracking-[0.17em] text-accent">Civic Radar</p>
        <h1 className="font-display text-3xl font-normal tracking-tight">Your account is suspended</h1>
        <p className="mt-4 text-sm text-fg-muted">
          A system administrator has suspended this account, so it cannot use Civic Radar right now.
          Your towns, topics and other data are kept and will be here when the account is restored.
        </p>
        <button type="button" onClick={signOut} disabled={signingOut} className={buttonClasses({ className: "mt-6" })}>
          {signingOut ? "Signing out…" : "Log out"}
        </button>
      </section>
    </main>
  );
}
