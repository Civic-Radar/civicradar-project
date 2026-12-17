import { isUpcoming, localDateKey, toSections, type AlertView, type MeetingCard } from './alerts';

import { describeNextDigest, type DeliveryChoices, type DeliveryState } from './emailPreferences';

export function deliverySummary(data: {
  deliveryState: DeliveryState;
  emailVerified: boolean;
  choices: DeliveryChoices;
  timeZone: string;
  nextDigestAt: string;
}) {
  if (data.deliveryState !== 'Active') return data.deliveryState;
  if (!data.emailVerified) return 'Verify your email to receive alerts';
  if (!data.nextDigestAt || !Object.values(data.choices).some((choice) => choice !== 'Individual')) return 'Active';
  const { when, offset } = describeNextDigest(data.timeZone, data.nextDigestAt);
  return `Active · Next digest ${when} (${offset})`;
}

const periods = [
  ['all', 'All days'],
  ['today', 'Today'],
  ['tomorrow', 'Tomorrow'],
  ['week', 'This week'],
  ['later', 'Upcoming later'],
  ['past', 'Past & undated'],
] as const;
type Period = (typeof periods)[number][0];
export type Filters = { town: string; day: Period; kind: 'all' | 'change' | 'record'; includeSeen: boolean };
export const initialFilters: Filters = { town: '', day: 'all', kind: 'all', includeSeen: false };

// Calendar days in the meeting's town, including the rest of today even after the start.
function meetingDay(a: AlertView, now: Date) {
  const key = a.startAt && localDateKey(a.startAt, a.timeZone);
  const today = localDateKey(now, a.timeZone);
  const offset = key && today ? (Date.parse(key) - Date.parse(today)) / 86400000 : -1;
  const period: Period =
    offset < 0 ? 'past' : offset === 0 ? 'today' : offset === 1 ? 'tomorrow' : offset < 7 ? 'week' : 'later';
  const date = key ? new Date(key + 'T00:00:00Z') : null;
  return {
    period,
    today,
    month: date?.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' }),
    day: key?.slice(-2),
  };
}

// Use a single calendar caption only when the matching towns agree on today's date.
function captions(dates: Set<string | null>): Partial<Record<Period, string>> {
  const [today] = dates;
  if (!today || dates.size !== 1) return {};
  const label = (n: number) =>
    new Date(Date.parse(today) + n * 86400000).toLocaleDateString('en-US', {
      timeZone: 'UTC',
      month: 'short',
      day: 'numeric',
    });
  return { today: label(0), tomorrow: label(1), week: `${label(2)} – ${label(6)}`, later: `${label(7)}+` };
}

const rank: Record<string, number> = {
  'Cancellation status changed': 1,
  'Start time changed': 2,
  'Location changed': 3,
  'Online link changed': 4,
  'New document': 6,
  'New agenda item': 7,
};
function priority(a: AlertView) {
  return rank[a.headline] ?? 5;
}

function prepareCard(card: MeetingCard, history: AlertView[], date: ReturnType<typeof meetingDay>) {
  const newestFirst = (a: AlertView, b: AlertView) =>
    Date.parse(b.detectedAt) - Date.parse(a.detectedAt) || b.id - a.id;
  const alerts = card.alerts.slice().sort((a, b) => priority(a) - priority(b) || newestFirst(a, b));
  // The RPC lists unseen first. Resolve repeated edits against the full timeline.
  const latest = new Map<string, AlertView>();
  const earlier = new Set<number>();
  for (const a of history.filter((a) => a.change).sort(newestFirst)) {
    if (latest.has(a.headline)) earlier.add(a.id);
    else latest.set(a.headline, a);
  }
  const canceled = alerts[0].source.canceled;
  const backOn = !canceled && latest.get('Cancellation status changed')?.change?.current === 'Not canceled';
  const timeChange = alerts.find((a) => a.headline === 'Start time changed' && !a.seen && !earlier.has(a.id));
  const limit = Math.max(3, alerts.filter((a) => a.kind === 'change').length);
  return {
    ...card,
    alerts,
    date,
    earlier,
    canceled,
    backOn,
    timeChange,
    limit,
    ids: alerts.filter((a) => !a.seen).map((a) => a.id),
  };
}
export type WeekCard = ReturnType<typeof prepareCard>;

export function weekAhead(alerts: AlertView[], now: Date, filters: Filters) {
  const days = new Map<number, ReturnType<typeof meetingDay>>();
  const history = new Map<number, AlertView[]>();
  const current = alerts.filter((a) => a.kind !== 'upcoming' || isUpcoming(a, now));
  for (const a of current) {
    if (!days.has(a.meetingId)) days.set(a.meetingId, meetingDay(a, now));
    if (!history.has(a.meetingId)) history.set(a.meetingId, []);
    history.get(a.meetingId)!.push(a);
  }
  const period = (a: AlertView) => days.get(a.meetingId)!.period;

  const seen = current.filter((a) => a.seen).length;
  const towns = [...new Set(current.map((a) => a.town))].sort();
  const matches = current.filter(
    (a) =>
      (filters.includeSeen || !a.seen) &&
      (!filters.town || filters.town === a.town) &&
      (filters.kind === 'all' || filters.kind === a.kind),
  );
  const inPeriod = (day: Period) => matches.filter((a) => day === 'all' || period(a) === day);
  const dates = captions(
    new Set(current.filter((a) => !filters.town || filters.town === a.town).map((a) => days.get(a.meetingId)!.today)),
  );
  const tiles = periods.map(([key, label]) => {
    const rows = inPeriod(key);
    return {
      key,
      label,
      caption: dates[key],
      count: rows.length,
      meetings: new Set(rows.map((a) => a.meetingId)).size,
      changed: rows.some((a) => !a.seen && a.kind === 'change'),
    };
  });
  const filtered = inPeriod(filters.day);
  const sections = toSections(filtered, now);
  const cards = [...sections.upcoming.flatMap((d) => d.meetings), ...sections.past].map((card) =>
    prepareCard(card, history.get(card.meetingId)!, days.get(card.meetingId)!),
  );
  return { towns, tiles, cards, seen, unseen: current.length - seen, ids: cards.flatMap((c) => c.ids) };
}
