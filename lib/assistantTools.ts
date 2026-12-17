import type Anthropic from '@anthropic-ai/sdk';
import type { SupabaseClient } from '@supabase/supabase-js';
import { formatDashboardStart } from './dashboardMeetings';
import { anyTermFilter, searchTerms } from './search';

// Tools for "Ask Civic Radar" (team add-on, YA). The assistant calls these when
// a question needs data beyond what it's given up front. Every tool reads only
// the resident's towns (the towns they follow, including ones shared by their
// organization; every active town if they follow none), with the query
// builder, and returns small JSON results. Each meeting and official a tool
// returns is recorded in `links`, so the page can link it and nothing else.

export type Town = { town_id: number; name: string; meeting_time_zone: string | null; publishes_vote_records: boolean };

export type ToolScope = {
  supabase: SupabaseClient;
  towns: Town[]; // the resident's towns
  links: { meetings: Record<number, string>; officials: Record<number, string> };
};

const MAX_RESULTS = 20;
const ZONE = 'America/New_York';

export const ASSISTANT_TOOLS: Anthropic.Tool[] = [
  {
    name: 'find_meetings',
    description:
      "List meetings in the resident's towns, past or future, filtered by town, board, keyword in the title or location, and date range. Use for questions like 'when does the Planning Board meet next', 'what meetings were last week', 'is there a School Committee meeting in January'.",
    input_schema: {
      type: 'object',
      properties: {
        town: { type: 'string', description: 'Town name, e.g. "Salem". Leave out for all of their towns.' },
        board: { type: 'string', description: 'Part of the board or committee name, e.g. "Planning Board", "Council".' },
        keyword: { type: 'string', description: 'Words to look for in the meeting title or location.' },
        from_date: { type: 'string', description: 'First date, YYYY-MM-DD (Eastern Time).' },
        to_date: { type: 'string', description: 'Last date, YYYY-MM-DD (Eastern Time).' },
        order: { type: 'string', enum: ['soonest', 'latest'], description: 'soonest: earliest first (default). latest: most recent first.' },
      },
    },
  },
  {
    name: 'search_meeting_content',
    description:
      "Search the agenda items and the document summaries of meetings in the resident's towns for words. Use for questions about a subject: 'when did they discuss Elm Street', 'anything about bike lanes', 'what was said about the budget'.",
    input_schema: {
      type: 'object',
      properties: {
        keywords: { type: 'string', description: 'The words to search for, e.g. "bike lanes Lafayette".' },
        town: { type: 'string', description: 'Town name. Leave out for all of their towns.' },
      },
      required: ['keywords'],
    },
  },
  {
    name: 'get_meeting',
    description: "One meeting's full details: date, place, online link, whether it was canceled, its agenda items, and the summaries of its documents.",
    input_schema: {
      type: 'object',
      properties: { meeting_id: { type: 'integer', description: 'The meeting id, from another result or a [[meeting:ID]] marker.' } },
      required: ['meeting_id'],
    },
  },
  {
    name: 'find_officials',
    description:
      "List officials in the resident's towns with their title or role, board, town, and any email or phone the documents give. Filter by town, board, or name. Use for 'who is on the City Council', 'who chairs the Planning Board', 'how do I contact the mayor'.",
    input_schema: {
      type: 'object',
      properties: {
        town: { type: 'string', description: 'Town name.' },
        board: { type: 'string', description: 'Part of the board name, e.g. "Council".' },
        name: { type: 'string', description: 'Part of the official’s name.' },
      },
    },
  },
  {
    name: 'get_official_votes',
    description:
      "An official's recorded votes on agenda items, newest first. Only towns whose source publishes vote records have them; otherwise the result says they aren't available.",
    input_schema: {
      type: 'object',
      properties: { official_id: { type: 'integer', description: 'The official id, from find_officials.' } },
      required: ['official_id'],
    },
  },
];

// ---- helpers ------------------------------------------------------------------

const clip = (text: string | null | undefined, max: number) => {
  if (!text) return null;
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
const str = (value: unknown, max = 100) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null);
const isDate = (value: string | null) => (value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null);

function townsNamed(scope: ToolScope, name: string | null): Town[] {
  if (!name) return scope.towns;
  const wanted = name.toLowerCase();
  return scope.towns.filter((t) => t.name.toLowerCase() === wanted || t.name.toLowerCase().includes(wanted));
}
const zoneOf = (scope: ToolScope, townId: number) => scope.towns.find((t) => t.town_id === townId)?.meeting_time_zone || ZONE;
const townName = (scope: ToolScope, townId: number) => scope.towns.find((t) => t.town_id === townId)?.name ?? 'another town';
const when = (scope: ToolScope, startAt: string | null, townId: number) => (startAt ? formatDashboardStart(startAt, zoneOf(scope, townId)) : 'not listed');

type MeetingRow = {
  meeting_id: number;
  town_id: number;
  title: string | null;
  source_body_name: string | null;
  start_at: string | null;
  location: string | null;
  online_link?: string | null;
  is_canceled: boolean;
};
const meetingTitle = (m: Pick<MeetingRow, 'title' | 'source_body_name'>) => m.title?.trim() || m.source_body_name || 'Untitled meeting';

function remember(scope: ToolScope, m: MeetingRow) {
  scope.links.meetings[m.meeting_id] = meetingTitle(m);
}

function meetingSummary(scope: ToolScope, m: MeetingRow) {
  remember(scope, m);
  return {
    meeting_id: m.meeting_id,
    title: meetingTitle(m),
    board: m.source_body_name,
    town: townName(scope, m.town_id),
    when: when(scope, m.start_at, m.town_id),
    past: m.start_at ? new Date(m.start_at).getTime() < Date.now() : null,
    canceled: m.is_canceled || undefined,
  };
}

// ---- tools --------------------------------------------------------------------

async function findMeetings(scope: ToolScope, input: Record<string, unknown>) {
  const towns = townsNamed(scope, str(input.town));
  if (towns.length === 0) return { error: `"${str(input.town)}" isn't one of the resident's towns.`, their_towns: scope.towns.map((t) => t.name) };
  let query = scope.supabase
    .from('meetings')
    .select('meeting_id, town_id, title, source_body_name, start_at, location, is_canceled')
    .in('town_id', towns.map((t) => t.town_id))
    .is('unlisted_at', null);
  const from = isDate(str(input.from_date, 10));
  const to = isDate(str(input.to_date, 10));
  if (from) query = query.gte('start_at', `${from}T00:00:00-05:00`);
  if (to) query = query.lte('start_at', `${to}T23:59:59-05:00`);
  const board = str(input.board);
  if (board) query = query.ilike('source_body_name', `%${board.replace(/[%_,()]/g, ' ')}%`);
  const terms = searchTerms(str(input.keyword) ?? '');
  if (terms && terms.length) query = query.or(anyTermFilter(['title', 'source_body_name', 'location'], terms));
  const latest = input.order === 'latest';
  if (!from && !to && !latest) query = query.gte('start_at', new Date(Date.now() - 86_400_000).toISOString());
  const { data, error } = await query.order('start_at', { ascending: !latest }).limit(MAX_RESULTS);
  if (error) throw new Error(`find_meetings: ${error.message}`);
  const rows = (data ?? []) as MeetingRow[];
  return { count: rows.length, meetings: rows.map((m) => meetingSummary(scope, m)) };
}

async function searchMeetingContent(scope: ToolScope, input: Record<string, unknown>) {
  const terms = searchTerms(str(input.keywords, 200) ?? '');
  if (!terms || terms.length === 0) return { error: 'Give some words to search for.' };
  const towns = townsNamed(scope, str(input.town));
  if (towns.length === 0) return { error: `"${str(input.town)}" isn't one of the resident's towns.`, their_towns: scope.towns.map((t) => t.name) };
  const townIds = towns.map((t) => t.town_id);

  const [agenda, docs] = await Promise.all([
    scope.supabase
      .from('agenda_items')
      .select('meeting_id, title, item_text')
      .is('removed_at', null)
      .or(anyTermFilter(['title', 'item_text'], terms))
      .limit(60),
    scope.supabase
      .from('documents')
      .select('meeting_id, town_id, document_type, title, summary_text')
      .in('town_id', townIds)
      .eq('summary_status', 'Complete')
      .or(anyTermFilter(['title', 'summary_text'], terms))
      .limit(30),
  ]);
  if (agenda.error || docs.error) throw new Error(`search_meeting_content: ${(agenda.error ?? docs.error)!.message}`);

  const agendaRows = (agenda.data ?? []) as { meeting_id: number; title: string; item_text: string | null }[];
  const docRows = (docs.data ?? []) as { meeting_id: number; document_type: string; title: string; summary_text: string | null }[];
  const ids = [...new Set([...agendaRows.map((r) => r.meeting_id), ...docRows.map((r) => r.meeting_id)])];
  if (ids.length === 0) return { count: 0, matches: [] };

  const { data: meetingData, error } = await scope.supabase
    .from('meetings')
    .select('meeting_id, town_id, title, source_body_name, start_at, location, is_canceled')
    .in('meeting_id', ids)
    .in('town_id', townIds);
  if (error) throw new Error(`search_meeting_content: ${error.message}`);
  const meetings = new Map(((meetingData ?? []) as MeetingRow[]).map((m) => [m.meeting_id, m]));

  const matches = [
    ...agendaRows.map((r) => ({ meeting_id: r.meeting_id, found_in: 'agenda item', text: clip(`${r.title}${r.item_text ? `: ${r.item_text}` : ''}`, 300) })),
    ...docRows.map((r) => ({ meeting_id: r.meeting_id, found_in: `${r.document_type} summary`, text: clip(r.summary_text, 400) })),
  ]
    .filter((x) => meetings.has(x.meeting_id))
    .map((x) => ({ ...meetingSummary(scope, meetings.get(x.meeting_id)!), found_in: x.found_in, text: x.text }))
    .sort((a, b) => (meetings.get(b.meeting_id)!.start_at ?? '').localeCompare(meetings.get(a.meeting_id)!.start_at ?? ''))
    .slice(0, MAX_RESULTS);
  return { count: matches.length, matches };
}

async function getMeeting(scope: ToolScope, input: Record<string, unknown>) {
  const id = Number(input.meeting_id);
  if (!Number.isSafeInteger(id) || id <= 0) return { error: 'Give a meeting id.' };
  const { data, error } = await scope.supabase
    .from('meetings')
    .select('meeting_id, town_id, title, source_body_name, start_at, location, online_link, is_canceled')
    .eq('meeting_id', id)
    .maybeSingle();
  if (error) throw new Error(`get_meeting: ${error.message}`);
  const m = data as MeetingRow | null;
  if (!m || !scope.towns.some((t) => t.town_id === m.town_id)) return { error: "That meeting isn't in the resident's towns." };

  const [agenda, docs] = await Promise.all([
    scope.supabase.from('agenda_items').select('title, sort_order').eq('meeting_id', id).is('removed_at', null).order('sort_order', { ascending: true }).limit(30),
    scope.supabase.from('documents').select('document_type, title, summary_status, summary_text').eq('meeting_id', id).limit(10),
  ]);
  if (agenda.error || docs.error) throw new Error(`get_meeting: ${(agenda.error ?? docs.error)!.message}`);
  return {
    ...meetingSummary(scope, m),
    location: m.location,
    online_link: m.online_link ? 'yes, on the meeting page' : null,
    agenda_items: ((agenda.data ?? []) as { title: string }[]).map((a) => a.title),
    documents: ((docs.data ?? []) as { document_type: string; title: string; summary_status: string; summary_text: string | null }[]).map((d) => ({
      type: d.document_type,
      title: d.title,
      summary: d.summary_status === 'Complete' ? clip(d.summary_text, 1500) : 'not summarized yet',
    })),
  };
}

type OfficialRow = {
  official_id: number;
  full_name: string;
  title: string | null;
  role: string | null;
  email: string | null;
  phone: string | null;
  body: { name: string; town_id: number } | null;
};

async function findOfficials(scope: ToolScope, input: Record<string, unknown>) {
  const towns = townsNamed(scope, str(input.town));
  if (towns.length === 0) return { error: `"${str(input.town)}" isn't one of the resident's towns.`, their_towns: scope.towns.map((t) => t.name) };
  const townIds = new Set(towns.map((t) => t.town_id));
  const { data, error } = await scope.supabase
    .from('officials')
    .select('official_id, full_name, title, role, email, phone, body:governing_bodies(name, town_id)')
    .order('full_name', { ascending: true })
    .limit(500);
  if (error) throw new Error(`find_officials: ${error.message}`);
  const board = str(input.board)?.toLowerCase();
  const name = str(input.name)?.toLowerCase();
  const rows = ((data ?? []) as unknown as OfficialRow[])
    .filter((o) => o.body && townIds.has(o.body.town_id))
    .filter((o) => !board || o.body!.name.toLowerCase().includes(board))
    .filter((o) => !name || o.full_name.toLowerCase().includes(name))
    .slice(0, 30);
  for (const o of rows) scope.links.officials[o.official_id] = o.full_name;
  return {
    count: rows.length,
    officials: rows.map((o) => ({
      official_id: o.official_id,
      name: o.full_name,
      role: o.role?.trim() || o.title?.trim() || null,
      board: o.body!.name,
      town: townName(scope, o.body!.town_id),
      email: o.email || undefined,
      phone: o.phone || undefined,
    })),
  };
}

async function getOfficialVotes(scope: ToolScope, input: Record<string, unknown>) {
  const id = Number(input.official_id);
  if (!Number.isSafeInteger(id) || id <= 0) return { error: 'Give an official id.' };
  const { data, error } = await scope.supabase
    .from('officials')
    .select('official_id, full_name, body:governing_bodies(name, town_id)')
    .eq('official_id', id)
    .maybeSingle();
  if (error) throw new Error(`get_official_votes: ${error.message}`);
  const o = data as unknown as { official_id: number; full_name: string; body: { name: string; town_id: number } | null } | null;
  const town = o?.body ? scope.towns.find((t) => t.town_id === o.body!.town_id) : null;
  if (!o || !town) return { error: "That official isn't in the resident's towns." };
  scope.links.officials[o.official_id] = o.full_name;
  if (!town.publishes_vote_records) return { official: o.full_name, available: false, note: `${town.name}'s source doesn't publish vote records.` };

  const { data: votes, error: votesError } = await scope.supabase
    .from('official_votes')
    .select('vote_value, agenda_item:agenda_items(title, meeting:meetings(meeting_id, town_id, title, source_body_name, start_at, location, is_canceled))')
    .eq('official_id', id)
    .limit(100);
  if (votesError) throw new Error(`get_official_votes: ${votesError.message}`);
  type VoteRow = { vote_value: string; agenda_item: { title: string; meeting: MeetingRow | null } | null };
  const list = ((votes ?? []) as unknown as VoteRow[])
    .sort((a, b) => (b.agenda_item?.meeting?.start_at ?? '').localeCompare(a.agenda_item?.meeting?.start_at ?? ''))
    .slice(0, 25)
    .map((v) => ({
      vote: v.vote_value,
      agenda_item: v.agenda_item?.title ?? 'Agenda item',
      ...(v.agenda_item?.meeting ? meetingSummary(scope, v.agenda_item.meeting) : {}),
    }));
  return { official: o.full_name, available: true, count: list.length, votes: list };
}

const RUNNERS: Record<string, (scope: ToolScope, input: Record<string, unknown>) => Promise<unknown>> = {
  find_meetings: findMeetings,
  search_meeting_content: searchMeetingContent,
  get_meeting: getMeeting,
  find_officials: findOfficials,
  get_official_votes: getOfficialVotes,
};

const MAX_RESULT_CHARS = 12_000;

/** Runs one tool call; the answer is JSON text, cut to a safe size. Unknown tools and bad input answer an error the model can read. */
export async function runTool(scope: ToolScope, name: string, input: unknown): Promise<{ content: string; isError: boolean }> {
  const run = RUNNERS[name];
  if (!run) return { content: JSON.stringify({ error: `No tool named ${name}.` }), isError: true };
  const result = await run(scope, input && typeof input === 'object' ? (input as Record<string, unknown>) : {});
  const text = JSON.stringify(result);
  return {
    content: text.length > MAX_RESULT_CHARS ? `${text.slice(0, MAX_RESULT_CHARS)}… (cut off; ask for fewer results)` : text,
    isError: Boolean((result as { error?: unknown }).error),
  };
}
