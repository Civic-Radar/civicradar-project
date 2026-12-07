// SRS-213.1: the scope control on the Documents page, with the exact SRS labels.
export type DocumentScope = 'followed' | 'all';

export const SCOPE_CONTROL_LABEL = 'Show documents from';

export const SCOPE_OPTIONS: { value: DocumentScope; label: string }[] = [
  { value: 'followed', label: 'Towns I follow' },
  { value: 'all', label: 'All towns' },
];

// Two radio buttons drawn as one segmented control. Native radios keep arrow-key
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
      <div className="inline-flex rounded-lg border border-line bg-card p-1">
        {SCOPE_OPTIONS.map((option) => (
          <label key={option.value} className="relative">
            <input
              type="radio"
              name="document-scope"
              value={option.value}
              checked={scope === option.value}
              onChange={() => onScopeChange(option.value)}
              className="peer sr-only"
            />
            <span className="inline-flex min-h-11 cursor-pointer items-center rounded-md px-4 text-sm font-semibold text-fg-muted transition-colors hover:text-fg peer-checked:bg-accent-strong peer-checked:text-on-dark peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent">
              {option.label}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
