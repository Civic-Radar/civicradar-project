// Page frame for the admin pages inside the app layout (sidebar and top bar),
// the same padding as the other signed-in pages.
export default function AdminPage({ children }: { children: React.ReactNode }) {
  return <main className="min-w-0 flex-1 p-4 text-fg sm:p-8">{children}</main>;
}

// The eyebrow, title and description at the top of an admin page.
export function AdminHeader({ title, description }: { title: string; description: string }) {
  return (
    <>
      <p className="mb-3 text-xs font-semibold uppercase tracking-[0.17em] text-accent-strong">Administration</p>
      <h1 className="font-display text-4xl font-normal leading-tight tracking-tight sm:text-[3.5rem]">{title}</h1>
      <p className="mt-4 max-w-3xl text-base leading-relaxed text-fg-muted">{description}</p>
    </>
  );
}
