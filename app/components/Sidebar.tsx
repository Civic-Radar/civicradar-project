"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  Building2,
  Landmark,
  LayoutDashboard,
  CalendarDays,
  FileText,
  Users,
  Search,
  Settings,
  Bell,
  History,
  CircleUserRound,
  RefreshCw,
  Library,
  UserCog,
  LogOut,
  Menu,
  X,
  Compass,
  PenLine,
} from "lucide-react";
import { useIsAdministrator } from "../admin/retrieval/useIsAdministrator";
import SidebarBranch from "./art/SidebarBranch";
import { AlertsBell, useAlertNotifications } from "./AlertNotifications";
import { badgeText } from "../../lib/alerts";
import ThemeToggle from "./ThemeToggle";
import { START_TOUR_EVENT } from "../../lib/tutorial";
import { endServerSession } from "../../lib/signOut";

// `also` lists other pages that belong to the same item, so it stays highlighted
// on them (Contacts has tabs for its pages; see app/components/ContactsTabs.tsx).
// adminOnly entries show only when GET /api/role says the user is a system administrator.
const navigation: { name: string; href: string; icon: typeof Users; also?: string[]; adminOnly?: boolean }[] = [
  { name: "Dashboard", href: "/dashboard", icon: LayoutDashboard },
  { name: "Meetings", href: "/meetings", icon: CalendarDays },
  { name: "Documents", href: "/documents", icon: FileText },
  { name: "Contacts", href: "/extract", icon: Users, also: ["/extractions", "/officials"] },
  // SRS-510.1 / SRS-510.2: the Officials control opens the officials directory (SRS-504.1).
  { name: "Officials", href: "/directory", icon: Landmark },
  // UR-508 / UR-509: write a letter to an official about a meeting.
  { name: "Write a letter", href: "/letters", icon: PenLine },
  { name: "Search", href: "/search", icon: Search },
  { name: "Alerts", href: "/alerts", icon: Bell },
  { name: "Preferences", href: "/preferences", icon: Settings },
  { name: "Profile", href: "/profile", icon: CircleUserRound },
  { name: "Activity", href: "/activity", icon: History },
  { name: "Organization", href: "/organization", icon: Building2 },
  { name: "Retrieval", href: "/admin/retrieval", icon: RefreshCw, adminOnly: true },
  { name: "Catalog", href: "/admin/towns", icon: Library, adminOnly: true },
  { name: "Accounts", href: "/accounts", icon: UserCog, adminOnly: true },
];

function NavLinks({ pathname, onNavigate }: { pathname: string; onNavigate?: () => void }) {
  const isAdministrator = useIsAdministrator();
  // SRS-405.7: the Alerts item shows how many alerts are unseen.
  const alertBadge = badgeText(useAlertNotifications()?.summary.count ?? 0);

  return (
    <ul className="space-y-1">
      {navigation.filter((item) => !item.adminOnly || isAdministrator === true).map((item) => {
        const Icon = item.icon;
        const isActive = [item.href, ...(item.also ?? [])].some((href) => pathname === href || pathname.startsWith(href + "/"));
        const badge = item.href === "/alerts" ? alertBadge : null;

        return (
          <li key={item.name}>
            <Link
              href={item.href}
              onClick={onNavigate}
              data-tour={item.href}
              aria-current={isActive ? "page" : undefined}
              className={`flex min-h-12 items-center gap-3 rounded-md p-3 text-sm font-medium transition-colors ${
                isActive ? "bg-sidebar-active text-on-dark" : "text-sidebar-muted hover:bg-sidebar-active hover:text-on-dark"
              }`}
            >
              <Icon className="h-5 w-5 shrink-0" strokeWidth={1.7} aria-hidden="true" />
              <span>{item.name}</span>
              {badge ? (
                <span className="ml-auto text-xs font-bold text-lime">
                  {badge}
                  <span className="sr-only"> new</span>
                </span>
              ) : null}
              {isActive && !badge ? <span className="ml-auto h-1.5 w-1.5 shrink-0 rounded-full bg-lime" aria-hidden="true" /> : null}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

// The logo links to the dashboard, like a site's home link.
function Brand({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <Link
      href="/dashboard"
      onClick={onNavigate}
      aria-label="Civic Radar dashboard"
      className="flex min-h-12 items-center gap-3 rounded-lg px-2 text-on-dark focus:outline-none focus-visible:ring-2 focus-visible:ring-on-dark"
    >
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-lime/60 text-lime">
        <Landmark className="h-5 w-5" strokeWidth={1.5} aria-hidden="true" />
      </span>
      <span className="font-display text-2xl leading-tight tracking-[-0.04em]">Civic Radar</span>
    </Link>
  );
}

// Logging out forgets the saved sign-in token and returns to the landing page.
// A full page load (not a client-side route change) so nothing from the signed-in
// session stays in memory, and Back doesn't return to the signed-in page.
//
// SRS-310.4 (AO): before that, it asks the server to end the session, so the old
// token is refused even if a copy of it is still around. If the server can't be
// reached, logging out still goes ahead (see lib/signOut.ts).
function LogOutButton({ onNavigate }: { onNavigate?: () => void }) {
  const [loggingOut, setLoggingOut] = useState(false);

  async function logOut() {
    if (loggingOut) return;
    setLoggingOut(true);
    let token: string | null = null;
    try {
      token = localStorage.getItem("access_token");
    } catch {
      // Storage can be blocked; there is no saved session then.
    }
    await endServerSession(token);
    try {
      localStorage.removeItem("access_token");
    } catch {
      // Storage can be blocked; there is nothing saved to remove then.
    }
    onNavigate?.();
    window.location.replace("/");
  }

  return (
    <div className="relative z-10 mt-3 border-t border-sidebar-active pt-3">
      <ThemeToggle />
      {/* Replays the guided tour (app/components/Tutorial.tsx). */}
      <button
        type="button"
        onClick={() => {
          onNavigate?.();
          window.dispatchEvent(new Event(START_TOUR_EVENT));
        }}
        className="flex min-h-12 w-full items-center gap-3 rounded-md p-3 text-left text-sm font-medium text-sidebar-muted transition-colors hover:bg-sidebar-active hover:text-on-dark focus:outline-none focus-visible:ring-2 focus-visible:ring-on-dark"
      >
        <Compass className="h-5 w-5 shrink-0" strokeWidth={1.7} aria-hidden="true" />
        <span>Take the tour</span>
      </button>
      <button
        type="button"
        onClick={logOut}
        disabled={loggingOut}
        className="flex min-h-12 w-full items-center gap-3 rounded-md p-3 text-left text-sm font-medium text-sidebar-muted transition-colors hover:bg-sidebar-active hover:text-on-dark focus:outline-none focus-visible:ring-2 focus-visible:ring-on-dark"
      >
        <LogOut className="h-5 w-5 shrink-0" strokeWidth={1.7} aria-hidden="true" />
        <span>Log out</span>
      </button>
    </div>
  );
}

/**
 * Primary navigation (SRS-510.1, SRS-510.2).
 * At 768px and wider it is the fixed sidebar. Below 768px it collapses into a
 * top bar with a menu button that opens the same links in a slide-out panel, so
 * pages keep the full screen width and every link stays reachable at 360px
 * (SRS-511.1, SRS-511.2).
 */
export default function Sidebar() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  // Close the menu whenever the page changes.
  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  // While open: Escape closes it, focus moves into the panel, and the page behind doesn't scroll.
  useEffect(() => {
    if (!open) return;

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        menuButtonRef.current?.focus();
      }
    }

    document.addEventListener("keydown", onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeButtonRef.current?.focus();

    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  function closeMenu() {
    setOpen(false);
    menuButtonRef.current?.focus();
  }

  return (
    <>
      {/* Small screens: top bar with a menu button. */}
      <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-line bg-sidebar px-4 text-on-dark md:hidden">
        <Brand />
        <div className="flex items-center gap-1">
          {/* SRS-405.7: the bell sits next to the menu button on phones. */}
          <AlertsBell tone="dark" />
          <button
            ref={menuButtonRef}
            type="button"
            onClick={() => setOpen(true)}
            aria-expanded={open}
            aria-controls="mobile-navigation"
            aria-label="Open navigation menu"
            className="flex h-11 w-11 items-center justify-center rounded-full text-sidebar-muted transition-colors hover:bg-sidebar-active hover:text-on-dark"
          >
            <Menu className="h-6 w-6" aria-hidden="true" />
          </button>
        </div>
      </header>

      {/* Small screens: slide-out panel. */}
      {open ? (
        <div className="fixed inset-0 z-40 md:hidden">
          <button
            type="button"
            aria-label="Close navigation menu"
            tabIndex={-1}
            onClick={closeMenu}
            className="absolute inset-0 h-full w-full cursor-default bg-backdrop/45 backdrop-blur-sm"
          />
          <div
            id="mobile-navigation"
            role="dialog"
            aria-modal="true"
            aria-label="Navigation menu"
            className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col overflow-y-auto bg-sidebar px-4 pb-6 pt-12 text-on-dark shadow-2xl"
          >
            <div className="mb-12">
              <Brand onNavigate={() => setOpen(false)} />
              <button
                ref={closeButtonRef}
                type="button"
                onClick={closeMenu}
                aria-label="Close navigation menu"
                className="absolute right-3 top-3 flex h-11 w-11 items-center justify-center rounded-full text-on-dark transition-colors hover:bg-sidebar-active"
              >
                <X className="h-6 w-6" aria-hidden="true" />
              </button>
            </div>
            <nav aria-label="Main navigation" className="relative z-10">
              <NavLinks pathname={pathname} onNavigate={() => setOpen(false)} />
            </nav>
            <LogOutButton onNavigate={() => setOpen(false)} />
            <SidebarBranch />
          </div>
        </div>
      ) : null}

      {/* 768px and wider: the fixed sidebar. */}
      <aside className="relative hidden w-60 shrink-0 bg-sidebar px-4 pb-4 pt-8 text-on-dark md:sticky md:top-0 md:flex md:h-screen md:flex-col md:overflow-y-auto">
        <div className="relative z-10 mb-12">
          <Brand />
        </div>
        <nav aria-label="Main navigation" className="relative z-10">
          <NavLinks pathname={pathname} />
        </nav>
        <LogOutButton />
        {/* A faint branch with swaying leaves at the bottom, behind the menu. */}
        <SidebarBranch />
      </aside>
    </>
  );
}