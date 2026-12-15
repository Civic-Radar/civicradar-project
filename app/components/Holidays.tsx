'use client';

import { useCallback, useEffect, useState } from 'react';
import { ChevronDown, Flag, X } from 'lucide-react';
import Badge from './ui/Badge';
import { calendarDate } from '../(app)/meetings/meetingsByDate';
import { formatHolidayDate, holidayOn, upcomingHoliday, whenFromToday, type Holiday } from '../../lib/holidays';
import { userIdFromToken } from '../../lib/tutorial';

// Holiday reminders (team add-on, YA): the dashboard banner, the badge on
// meeting cards and rows, the note on a meeting's page, and the switch in
// Preferences that turns them all off. The choice is kept in this browser, one
// per signed-in user.

const PREFIX = 'civic-radar-holidays-off:';
const DISMISS_PREFIX = 'civic-radar-holiday-dismissed:';
const CHANGED = 'civic-radar:holidays-changed';

function userKey(prefix: string): string {
  let user = 'anonymous';
  try {
    user = userIdFromToken(localStorage.getItem('access_token')) ?? user;
  } catch {
    // storage blocked
  }
  return `${prefix}${user}`;
}

function readEnabled(): boolean {
  try {
    return localStorage.getItem(userKey(PREFIX)) !== 'true';
  } catch {
    return true;
  }
}

/** Whether holiday reminders are on (they are unless turned off in Preferences). null until known. */
export function useHolidayReminders(): [boolean | null, (on: boolean) => void] {
  const [enabled, setEnabled] = useState<boolean | null>(null);

  useEffect(() => {
    const sync = () => setEnabled(readEnabled());
    sync();
    window.addEventListener(CHANGED, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(CHANGED, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  const set = useCallback((on: boolean) => {
    try {
      if (on) localStorage.removeItem(userKey(PREFIX));
      else localStorage.setItem(userKey(PREFIX), 'true');
    } catch {
      // storage blocked: applies for this visit only
    }
    setEnabled(on);
    window.dispatchEvent(new Event(CHANGED));
  }, []);

  return [enabled, set];
}

/** The holiday a meeting falls on, in its town's time zone, or null. */
export function meetingHoliday(startAt: string | null | undefined, timeZone: string | null | undefined): Holiday | null {
  if (!startAt) return null;
  const instant = new Date(startAt);
  if (Number.isNaN(instant.getTime())) return null;
  return holidayOn(calendarDate(instant, timeZone));
}

// The note shown on a holiday meeting's card or page.
export const HOLIDAY_CHECK = 'Town offices are usually closed. Check with the town that this meeting is still on.';

/** A "Veterans Day" badge on a meeting that falls on a holiday. */
export function HolidayBadge({ startAt, timeZone }: { startAt: string | null | undefined; timeZone: string | null | undefined }) {
  const [enabled] = useHolidayReminders();
  const holiday = meetingHoliday(startAt, timeZone);
  if (!enabled || !holiday) return null;
  return (
    <Badge tone="warning" title={`${holiday.name}. ${HOLIDAY_CHECK}`}>
      <Flag className="h-3 w-3" aria-hidden="true" />
      <span className="sr-only">Holiday: </span>
      {holiday.name}
    </Badge>
  );
}

/** On a meeting's page: a note when it falls on a holiday. */
export function HolidayNote({ startAt, timeZone }: { startAt: string | null | undefined; timeZone: string | null | undefined }) {
  const [enabled] = useHolidayReminders();
  const holiday = meetingHoliday(startAt, timeZone);
  if (!enabled || !holiday) return null;
  return (
    <p
      role="note"
      className="mt-4 flex items-start gap-3 rounded-xl border border-warning/30 bg-warning/10 px-4 py-3 text-sm text-fg"
    >
      <Flag className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
      <span>
        <span className="font-semibold">This meeting is on {holiday.name}.</span> {HOLIDAY_CHECK}
      </span>
    </p>
  );
}

// The banner and its closed chip share one state: closing the banner shows the
// chip (by the Upcoming Meetings heading), and the chip opens the banner again.
const DISMISS_CHANGED = 'civic-radar:holiday-dismiss-changed';

function useUpcomingHoliday(now?: Date) {
  const [enabled] = useHolidayReminders();
  const [today, setToday] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<boolean | null>(null);

  useEffect(() => {
    setToday(calendarDate(now ?? new Date(), 'America/New_York'));
  }, [now]);

  const holiday = today ? upcomingHoliday(today) : null;

  useEffect(() => {
    if (!holiday) return;
    const sync = () => {
      try {
        setDismissed(localStorage.getItem(userKey(DISMISS_PREFIX)) === holiday.date);
      } catch {
        setDismissed(false);
      }
    };
    sync();
    window.addEventListener(DISMISS_CHANGED, sync);
    return () => window.removeEventListener(DISMISS_CHANGED, sync);
  }, [holiday?.date]); // eslint-disable-line react-hooks/exhaustive-deps

  const setClosed = useCallback(
    (closed: boolean) => {
      if (!holiday) return;
      try {
        if (closed) localStorage.setItem(userKey(DISMISS_PREFIX), holiday.date);
        else localStorage.removeItem(userKey(DISMISS_PREFIX));
      } catch {
        // storage blocked: this visit only
      }
      setDismissed(closed);
      window.dispatchEvent(new Event(DISMISS_CHANGED));
    },
    [holiday],
  );

  const show = Boolean(enabled && holiday && today && dismissed !== null);
  return { holiday: show ? holiday : null, today, dismissed: dismissed === true, setClosed };
}

/** On the dashboard: the next holiday within two weeks, until closed. */
export function HolidayBanner({ now }: { now?: Date } = {}) {
  const { holiday, today, dismissed, setClosed } = useUpcomingHoliday(now);
  if (!holiday || !today || dismissed) return null;

  return (
    <aside
      aria-label="Holiday reminder"
      className="mt-6 flex items-start gap-3 rounded-xl border border-warning/40 border-l-4 border-l-warning bg-warning/15 px-4 py-3.5 text-sm text-fg shadow-sm"
    >
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-warning text-card">
        <Flag className="h-4 w-4" aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1 pt-0.5">
        <p className="font-semibold">
          {holiday.name} is {whenFromToday(today, holiday.date)}, {formatHolidayDate(holiday.date)}.
        </p>
        <p className="mt-0.5 text-fg-muted">
          Meetings that may fall on that day are marked with a holiday badge. Town offices are usually closed, so check with the town before you go.
        </p>
      </div>
      <button
        type="button"
        onClick={() => setClosed(true)}
        aria-label={`Close the ${holiday.name} reminder`}
        className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-fg-muted hover:bg-warning/20 hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </aside>
  );
}

/** After the banner is closed: a button by the Upcoming Meetings heading that opens it again. */
export function HolidayChip({ now }: { now?: Date } = {}) {
  const { holiday, dismissed, setClosed } = useUpcomingHoliday(now);
  if (!holiday || !dismissed) return null;

  return (
    <button
      type="button"
      onClick={() => setClosed(false)}
      aria-label={`Show the ${holiday.name} reminder`}
      className="group inline-flex min-h-10 items-center gap-2 rounded-full border border-warning/40 bg-card py-1.5 pl-2 pr-3 text-sm font-medium text-fg shadow-sm transition hover:border-warning hover:bg-warning/10 hover:shadow focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
    >
      <span className="grid h-6 w-6 place-items-center rounded-full bg-warning text-card">
        <Flag className="h-3 w-3" aria-hidden="true" />
      </span>
      <span>
        {holiday.name} · {formatHolidayDate(holiday.date)}
      </span>
      <span className="ml-1 inline-flex items-center gap-0.5 text-xs font-semibold text-warning group-hover:underline">
        Show
        <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
      </span>
    </button>
  );
}

/** In Preferences: the switch that turns holiday reminders on and off. */
export function HolidayPreference() {
  const [enabled, setEnabled] = useHolidayReminders();
  const on = enabled !== false;
  return (
    <section aria-labelledby="holiday-pref-heading" className="mt-4 rounded-xl border border-line bg-card p-5 lg:mt-6">
      <div className="flex items-start gap-4">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-warning/10 text-warning">
          <Flag className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="holiday-pref-heading" className="text-lg font-semibold tracking-tight">Holiday reminders</h2>
          <p id="holiday-pref-help" className="mt-1 text-sm text-fg-muted">
            A dashboard reminder before Massachusetts state holidays, and a badge on meetings that fall on one.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-labelledby="holiday-pref-heading"
          aria-describedby="holiday-pref-help"
          onClick={() => setEnabled(!on)}
          className="mt-1 shrink-0 rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <span className={`relative block h-6 w-11 rounded-full transition-colors ${on ? 'bg-accent-strong' : 'bg-line-strong'}`}>
            <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-card shadow transition-all ${on ? 'left-[22px]' : 'left-0.5'}`} />
          </span>
        </button>
      </div>
    </section>
  );
}
