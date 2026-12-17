import PageShell from "../../components/ui/PageShell";
import Assistant from "./Assistant";
import DashboardAlerts from "./DashboardAlerts";
import DashboardMeetings from "./DashboardMeetings";
import MeetingCalendar from "./MeetingCalendar";
import SetupMessage from "./SetupMessage";
import { HolidayBanner, HolidayChip } from "../../components/Holidays";

// The meetings depend on who is signed in, and the token is only in the
// browser, so the list loads in DashboardMeetings (SRS-501.1).
export default function DashboardPage() {
  return (
    <PageShell title="Civic Radar Dashboard">
      <p className="mt-3 text-sm leading-relaxed text-fg-muted">
        Stay informed about your local government
        meetings and community updates.
      </p>

      <SetupMessage />

      {/* Holiday reminders: the next Massachusetts holiday within two weeks. */}
      <HolidayBanner />

      {/* Wide screens: meetings and alerts on the left; the calendar and the
          assistant in a column on the right. Narrow screens stack them. */}
      <div className="mt-7 grid gap-8 md:mt-9 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0">
          <section>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-display text-2xl font-normal tracking-tight">
                Upcoming Meetings
              </h2>
              {/* The closed holiday reminder, as a button that opens it again. */}
              <HolidayChip />
            </div>

            <DashboardMeetings />
          </section>

          {/* SRS-501.6: the resident's alerts, newest first; each opens its meeting (SRS-502.1). */}
          <DashboardAlerts />
        </div>

        <aside aria-label="Calendar and assistant" className="flex min-w-0 flex-col gap-6 xl:sticky xl:top-20 xl:self-start">
          {/* Team add-on: a month calendar of the resident's meetings. */}
          <MeetingCalendar />
          {/* Team add-on: "Ask Civic Radar", answers from the resident's meetings and alerts. */}
          <Assistant />
        </aside>
      </div>
    </PageShell>
  );
}
