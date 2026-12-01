import Link from "next/link";
import PageShell from "../../components/ui/PageShell";
import AlertsList from "./AlertsList";

// SRS-404.3: in-app updates about the resident's meetings, grouped by meeting
// (#828). The alerts depend on who is signed in, and the token is only in the
// browser, so they load in AlertsList. The full schedule stays on the
// Dashboard, so this page only shows meetings with news.
export default function AlertsPage() {
  return (
    <PageShell title="Alerts">
      <p className="mt-3 text-sm leading-relaxed text-fg-muted">
        Upcoming meetings, schedule changes, and new agenda items, documents, and recordings for meetings that matter to you.
        Your full schedule is on the{" "}
        <Link href="/dashboard" className="font-semibold text-accent hover:underline">
          Dashboard
        </Link>
        .
      </p>

      <section className="mt-7 md:mt-9">
        <AlertsList />
      </section>
    </PageShell>
  );
}
