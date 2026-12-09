import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { groupByTown, officialRole, type DirectoryOfficial } from '../../../lib/officialsDirectory';

// SRS-504.1: every official's name, grouped by town. SRS-504.2: each name opens
// that official's information page.
export default function DirectoryList({ officials }: { officials: DirectoryOfficial[] }) {
  return (
    <div className="flex flex-col gap-6">
      {groupByTown(officials).map(({ town, officials: list }) => (
        <section key={town} aria-labelledby={`town-${town}`}>
          <h2 id={`town-${town}`} className="mb-3 font-display text-2xl font-normal tracking-tight">
            {town} <span className="font-body text-sm text-fg-muted">({list.length})</span>
          </h2>
          <ul className="m-0 grid list-none gap-2 p-0 sm:grid-cols-2 lg:grid-cols-3">
            {list.map((official) => {
              const role = officialRole(official);
              return (
                <li key={official.official_id}>
                  <Link
                    href={`/directory/${official.official_id}`}
                    className="group flex h-full min-h-16 items-center gap-3 rounded-xl border border-line bg-card px-4 py-3 transition hover:border-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-accent-wash font-display text-lg text-accent-strong">
                      {official.full_name.trim()[0]?.toUpperCase()}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block break-words font-semibold text-fg">{official.full_name}</span>
                      {role || official.body_name ? (
                        <span className="block break-words text-xs text-fg-muted">
                          {[role, official.body_name].filter(Boolean).join(' · ')}
                        </span>
                      ) : null}
                    </span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-fg-subtle transition group-hover:text-accent" aria-hidden="true" />
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
