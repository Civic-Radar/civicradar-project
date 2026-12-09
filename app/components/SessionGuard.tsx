"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { sessionState } from "../../lib/session";
import SuspendedNotice from "./SuspendedNotice";

// Wraps every signed-in page (issue #521). The saved access token stops working
// about an hour after sign-in and is not renewed, so this checks it when a page
// opens, when the tab gets focus again, and every 30 seconds. When there is no
// token it goes to the login page; when the token has expired it forgets it and
// goes to the login page, which says the session expired. Pages show only once
// the token is known to be usable, so nothing is shown half signed in.
// SRS-106.2: when a page opens it also asks whether the account is suspended, and
// shows the suspended notice instead of the page (the dashboard included).
const CHECK_EVERY_MS = 30_000;

function readToken(): string | null {
  try {
    return localStorage.getItem("access_token");
  } catch {
    return null;
  }
}

// true when GET /api/account-status says the account is suspended. If the status
// cannot be read the page still opens: every API request is checked on the server
// anyway (middleware.ts), so a suspended account gets no data either way.
async function isSuspended(token: string): Promise<boolean> {
  try {
    const res = await fetch("/api/account-status", {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    });
    if (!res.ok) return false;
    const data = await res.json();
    return data.account_status === "Suspended";
  } catch {
    return false;
  }
}

function forgetToken() {
  try {
    localStorage.removeItem("access_token");
  } catch {
    // Storage can be blocked; there is nothing saved to remove then.
  }
}

export default function SessionGuard({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [ready, setReady] = useState(false);
  const [suspended, setSuspended] = useState(false);

  useEffect(() => {
    let ignore = false;

    function check(): boolean {
      const state = sessionState(readToken());
      if (state === "active") return true;
      if (state === "expired") forgetToken();
      window.location.replace(state === "expired" ? "/login?expired=1" : "/login");
      return false;
    }

    if (check()) {
      const token = readToken();
      if (token) {
        isSuspended(token).then((result) => {
          if (ignore) return;
          setSuspended(result);
          setReady(true);
        });
      }
    }
    const timer = window.setInterval(check, CHECK_EVERY_MS);
    window.addEventListener("focus", check);
    return () => {
      ignore = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", check);
    };
  }, [pathname]);

  if (!ready) return null;
  if (suspended) return <SuspendedNotice token={readToken()} />;
  return <>{children}</>;
}