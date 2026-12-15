'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Flag } from 'lucide-react';
import { useHolidayReminders } from '../../components/Holidays';
import { holidayOn } from '../../../lib/holidays';
import {
  dayOf,
  longDay,
  meetingsByDay,
  monthGrid,
  monthName,
  shiftMonth,
  type CalendarMeeting,
} from '../../../lib/meetingCalendar';

// Dashboard calendar (team add-on, YA): the resident's matching meetings on a
// month grid. Days with meetings get a dot (one per meeting, up to three);
// choosing a day lists its meetings, each linking to its page. Arrow buttons
// change the month; "Today" comes back. Dates use each meeting's town's time zone.
// Massachusetts holidays get a small flag, and the chosen day names its holiday
// (unless holiday reminders are off in Preferences).

type Row = { meeting_id: number; title: string | null; source_body_name?: string | null; start_at: string | null; meeting_time_zone?: string | null; is_canceled?: boolean };

const ZONE = 'America/New_York';
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const time = (m: CalendarMeeting) =>
  new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: m.timeZone }).format(new Date(m.start_at));

export default function MeetingCalendar() {
  const [meetings, setMeetings] = useState<CalendarMeeting[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [today, setToday] = useState<string | null>(null);
  const [view, setView] = useState<{ year: number; month: number } | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [holidaysOn] = useHolidayReminders();
  const holidayOf = (day: string) => (holidaysOn ? holidayOn(day) : null);

  useEffect(() => {
    const t = dayOf(new Date(), ZONE);
    setToday(t);
    setSelected(t);
    setView({ year: Number(t.slice(0, 4)), month: Number(t.slice(5, 7)) });

    const token = localStorage.getItem('access_token');
    if (!token) return setMeetings([]);
    fetch('/api/matching-meetings', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : Promise.reject(res.status)))
      .then((data) => {
        const rows = (Array.isArray(data?.meetings) ? data.meetings : []) as Row[];
        setMeetings(
          rows
            .filter((r) => r.start_at)
            .map((r) => ({
              meeting_id: r.meeting_id,
              title: r.title?.trim() || r.source_body_name || 'Untitled meeting',
              start_at: r.start_at!,
              timeZone: r.meeting_time_zone || ZONE,
              is_canceled: r.is_canceled === true,
            })),
        );
      })
      .catch(() => setFailed(true));
  }, []);

  const byDay = useMemo(() => meetingsByDay(meetings ?? []), [meetings]);
  if (!view || !today) return null;

  const grid = monthGrid(view.year, view.month);
  const onDay = selected ? byDay.get(selected) ?? [] : [];
  const selectedHoliday = selected ? holidayOf(selected) : null;
  const isThisMonth = today.startsWith(`${view.year}-${String(view.month).padStart(2, '0')}`);

  return (
    <section aria-labelledby="calendar-heading" data-tour="calendar" className="rounded-xl border border-line bg-card p-4">
      <div className="flex items-center gap-1">
        <h2 id="calendar-heading" className="flex-1 text-base font-semibold" aria-live="polite">
          {monthName(view.year, view.month)}
        </h2>
        {!isThisMonth ? (
          <button
            type="button"
            onClick={() => {
              setView({ year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) });
              setSelected(today);
            }}
            className="rounded-md px-2 py-1 text-xs font-semibold text-accent hover:bg-raised"
          >
            Today
          </button>
        ) : null}
        {([-1, 1] as const).map((by) => (
          <button
            key={by}
            type="button"
            onClick={() => setView(shiftMonth(view.year, view.month, by))}
            aria-label={by < 0 ? 'Previous month' : 'Next month'}
            className="grid h-8 w-8 place-items-center rounded-full text-fg-muted hover:bg-raised hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            {by < 0 ? <ChevronLeft className="h-4 w-4" aria-hidden="true" /> : <ChevronRight className="h-4 w-4" aria-hidden="true" />}
          </button>
        ))}
      </div>

      <table className="mt-2 w-full table-fixed border-collapse text-center" role="grid" aria-labelledby="calendar-heading">
        <thead>
          <tr>
            {WEEKDAYS.map((d) => (
              <th key={d} scope="col" className="pb-1 text-[11px] font-semibold uppercase tracking-wide text-fg-subtle">
                <abbr title={d} className="no-underline">{d.slice(0, 2)}</abbr>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {grid.map((week, w) => (
            <tr key={w}>
              {week.map((cell) => {
                const count = byDay.get(cell.key)?.length ?? 0;
                const isToday = cell.key === today;
                const isSelected = cell.key === selected;
                const holiday = holidayOf(cell.key);
                return (
                  <td key={cell.key} className="p-0.5">
                    <button
                      type="button"
                      onClick={() => setSelected(cell.key)}
                      aria-pressed={isSelected}
                      aria-label={`${longDay(cell.key)}${isToday ? ', today' : ''}${holiday ? `, ${holiday.name}` : ''}: ${count === 0 ? 'no meetings' : count === 1 ? '1 meeting' : `${count} meetings`}`}
                      className={`relative mx-auto flex h-10 w-full max-w-10 flex-col items-center justify-center rounded-lg text-sm transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${
                        isSelected
                          ? 'bg-accent-strong font-semibold text-on-dark'
                          : isToday
                            ? 'font-semibold text-accent-strong ring-1 ring-inset ring-accent'
                            : cell.inMonth
                              ? 'text-fg hover:bg-raised'
                              : 'text-fg-subtle hover:bg-raised'
                      }`}
                    >
                      {cell.day}
                      {holiday ? (
                        <Flag
                          aria-hidden="true"
                          className={`absolute right-0.5 top-0.5 h-2.5 w-2.5 ${isSelected ? 'text-on-dark' : 'text-warning'}`}
                          fill="currentColor"
                        />
                      ) : null}
                      {count > 0 ? (
                        <span aria-hidden="true" className="absolute bottom-1 flex gap-0.5">
                          {Array.from({ length: Math.min(count, 3) }, (_, i) => (
                            <span key={i} className={`h-1 w-1 rounded-full ${isSelected ? 'bg-on-dark' : 'bg-accent'}`} />
                          ))}
                        </span>
                      ) : null}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>

      <div className="mt-3 border-t border-line pt-3" aria-live="polite">
        <p className="text-xs font-semibold uppercase tracking-[0.12em] text-fg-muted">{selected ? longDay(selected) : ''}</p>
        {selectedHoliday ? (
          <p data-testid="calendar-holiday" className="mt-2 flex items-start gap-2 rounded-lg bg-warning/10 px-2.5 py-2 text-sm text-fg">
            <Flag className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" aria-hidden="true" />
            <span>
              <span className="font-semibold">{selectedHoliday.name}.</span> Town offices are usually closed.
            </span>
          </p>
        ) : null}
        {failed ? (
          <p className="mt-2 text-sm text-danger-soft">Your meetings could not be loaded.</p>
        ) : meetings === null ? (
          <p className="mt-2 text-sm text-fg-muted">Loading…</p>
        ) : onDay.length === 0 ? (
          <p className="mt-2 text-sm text-fg-muted">No meetings you follow on this day.</p>
        ) : (
          <ul className="m-0 mt-2 flex list-none flex-col gap-1.5 p-0">
            {onDay.map((m) => (
              <li key={m.meeting_id}>
                <Link href={`/meetings/${m.meeting_id}`} className="flex items-baseline gap-2 rounded-md px-1.5 py-1 text-sm hover:bg-raised">
                  <span className="w-16 shrink-0 text-xs font-semibold text-fg-muted">{time(m)}</span>
                  <span className={`min-w-0 flex-1 break-words ${m.is_canceled ? 'text-fg-muted line-through' : 'text-fg'}`}>{m.title}</span>
                  {m.is_canceled ? <span className="text-xs font-semibold text-danger-soft">Canceled</span> : null}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
