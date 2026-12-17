// Tutorial (team add-on, YA): a short guided tour shown the first time a
// resident reaches the dashboard, and again whenever they choose "Take the tour"
// in the sidebar. Each step lights up one part of the sidebar or the dashboard
// (marked with data-tour) and explains it in a sentence or two. Starting it from
// another page goes to the dashboard first, so the dashboard steps are there.

export type TourStep = {
  // The element to light up: [data-tour="<target>"]. null: a centered card.
  target: string | null;
  title: string;
  body: string;
  // A part of the dashboard page (not the sidebar), so never "in the menu".
  onDashboard?: boolean;
};

// Sprint 7 (YA): the tour also covers the calendar, the assistant, letters,
// search suggestions, topic colors, holiday reminders and meeting discussions.
export const TOUR_STEPS: TourStep[] = [
  {
    target: null,
    title: 'Welcome to Civic Radar',
    body: 'Here\'s a quick tour of where everything is. You can skip it and replay it any time with "Take the tour" in the menu.',
  },
  {
    target: '/dashboard',
    title: 'Your dashboard',
    body: 'Upcoming meetings for the towns and topics you follow. Each topic has its own color, and a flag marks meetings that fall on a state holiday.',
  },
  {
    target: 'calendar',
    title: 'Your calendar',
    body: 'Dots show days with meetings you follow, and a small flag marks holidays. Choose a day to see its meetings.',
    onDashboard: true,
  },
  {
    target: 'assistant',
    title: 'Ask Civic Radar',
    body: 'Ask in plain words, like "What\'s coming up this week?" or "Who chairs the Planning Board?" Answers link to the meetings and officials they mention.',
    onDashboard: true,
  },
  {
    target: '/meetings',
    title: 'Meetings',
    body: 'Every meeting with its agenda, documents, and update history. At the bottom of each meeting, join the discussion with other residents.',
  },
  {
    target: '/search',
    title: 'Search',
    body: 'Find meetings, documents, agenda items, and officials by keyword. Not sure where to start? Try a suggestion or one of your recent searches.',
  },
  {
    target: '/directory',
    title: 'Officials',
    body: 'Look up who represents you, their role, and how they voted.',
  },
  {
    target: '/letters',
    title: 'Write a letter',
    body: 'Choose an official and a meeting, and Civic Radar drafts a letter you can edit and copy, with tips on how to send it.',
  },
  {
    target: '/alerts',
    title: 'Alerts',
    body: "When a meeting you follow is added or changes, you'll see it here. The number shows what's new.",
  },
  {
    target: '/preferences',
    title: 'Preferences',
    body: 'Change the towns and topics you follow, how you get emails, and whether you see holiday reminders.',
  },
  {
    target: 'theme',
    title: 'Dark mode',
    body: 'Prefer a darker screen? Flip this switch. Civic Radar remembers your choice.',
  },
  {
    target: null,
    title: "You're all set",
    body: 'That\'s the tour. Replay it any time with "Take the tour" in the menu.',
  },
];

// The sidebar button dispatches this to start the tour again.
export const START_TOUR_EVENT = 'civic-radar:start-tour';

const DONE_PREFIX = 'civic-radar-tour-done:';

/** The signed-in user's id (the JWT's "sub"), or null when it can't be read. */
export function userIdFromToken(token: string | null): string | null {
  const payload = token?.split('.')[1];
  if (!payload) return null;
  try {
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const claims = JSON.parse(atob(padded)) as { sub?: unknown };
    return typeof claims.sub === 'string' && claims.sub ? claims.sub : null;
  } catch {
    return null;
  }
}

/** Storage key for "this user has finished or skipped the tour". One per user, so a shared computer still shows it to a new resident. */
export function tourDoneKey(userId: string): string {
  return `${DONE_PREFIX}${userId}`;
}

/** Whether to start the tour on its own: on the dashboard, for a user who hasn't finished or skipped it. */
export function shouldAutoStart(pathname: string, userId: string | null, done: boolean): boolean {
  return pathname === '/dashboard' && userId !== null && !done;
}

type Rect = { top: number; left: number; width: number; height: number };
type Size = { width: number; height: number };

const GAP = 14; // space between the lit-up item and the card
const EDGE = 12; // smallest distance from the window's edge

/**
 * Where to put the step's card. To the right of the lit-up item when it fits
 * (the sidebar is on the left), else below it, else above it; always kept
 * inside the window. With no item, the card is centered.
 */
export function placeCard(target: Rect | null, card: Size, viewport: Size): { top: number; left: number } {
  const clampLeft = (left: number) => Math.min(Math.max(left, EDGE), Math.max(EDGE, viewport.width - card.width - EDGE));
  const clampTop = (top: number) => Math.min(Math.max(top, EDGE), Math.max(EDGE, viewport.height - card.height - EDGE));

  if (!target) {
    return { top: clampTop((viewport.height - card.height) / 2), left: clampLeft((viewport.width - card.width) / 2) };
  }

  const right = target.left + target.width + GAP;
  if (right + card.width + EDGE <= viewport.width) {
    return { top: clampTop(target.top + target.height / 2 - card.height / 2), left: right };
  }

  const below = target.top + target.height + GAP;
  if (below + card.height + EDGE <= viewport.height) {
    return { top: below, left: clampLeft(target.left) };
  }

  return { top: clampTop(target.top - GAP - card.height), left: clampLeft(target.left) };
}
