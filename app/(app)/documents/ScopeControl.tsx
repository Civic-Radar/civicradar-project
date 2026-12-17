// SRS-213.1: the scope control on the Documents page, with the exact SRS labels.
export type DocumentScope = 'followed' | 'all';

export const SCOPE_CONTROL_LABEL = 'Show documents from';

export const SCOPE_OPTIONS: { value: DocumentScope; label: string }[] = [
  { value: 'followed', label: 'Towns I follow' },
  { value: 'all', label: 'All towns' },
];

// Two radio buttons drawn like the Meetings page's Upcoming / Past buttons
// (MeetingTimeToggle): equal columns, the selected one filled. Native radios keep arrow-key
// movement and the selected state for screen readers. The page owns the state.
export default function ScopeControl({
  scope,
  onScopeChange,
}: {
  scope: DocumentScope;
  onScopeChange: (scope: DocumentScope) => void;
}) {
  return (
    <fieldset className="min-w-0">
      <legend className="sr-only">{SCOPE_CONTROL_LABEL}</legend>
      <div className="grid w-full grid-cols-2 gap-2 sm:max-w-md">
        {SCOPE_OPTIONS.map((option) => (
          <label key={option.value} className="relative block">
            <input
              type="radio"
              name="document-scope"
              value={option.value}
              checked={scope === option.value}
              onChange={() => onScopeChange(option.value)}
              className="peer sr-only"
            />
            <span className="flex min-h-11 w-full cursor-pointer items-center justify-center rounded-lg border border-line bg-card px-3 py-2 text-sm font-semibold text-fg transition-colors hover:bg-raised peer-checked:border-accent-strong peer-checked:bg-accent-strong peer-checked:text-on-dark peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent">
              {option.label}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
