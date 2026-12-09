import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';

// Page frame for the admin pages: the app's background, a centered column,
// and a way back to the dashboard.
export default function AdminShell({ children }: { children: React.ReactNode }) {
  return (
    <main className="min-h-screen bg-surface px-4 py-8 text-fg sm:px-8 sm:py-12">
      <div className="mx-auto max-w-[640px]">
        <Link
          href="/dashboard"
          className="mb-6 inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-accent hover:underline"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to dashboard
        </Link>
        {children}
      </div>
    </main>
  );
}
