import PageShell from "../../components/ui/PageShell";
import AlertsList from "./AlertsList";

export default function AlertsPage() {
  return (
    <PageShell eyebrow="Your community alerts" title="Alerts & Week Ahead">
      <AlertsList />
    </PageShell>
  );
}
