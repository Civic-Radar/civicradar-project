// The bordered box around one choice on Preferences: a town, a topic, or an
// email delivery choice. It tints when its checkbox or radio is checked. A
// locked box (shared by the member's organization) shows a plain cursor.

import type { ReactNode } from 'react';

export default function OptionBox({
  children,
  locked = false,
  align = 'center',
}: {
  children: ReactNode;
  locked?: boolean;
  align?: 'center' | 'start';
}) {
  return (
    <label
      className={`flex min-h-12 ${align === 'start' ? 'items-start' : 'items-center'} gap-3 rounded-md border border-line p-3 text-sm text-fg has-[:checked]:border-line-strong has-[:checked]:bg-accent-wash/50 ${
        locked ? 'cursor-default' : 'cursor-pointer'
      }`}
    >
      {children}
    </label>
  );
}
