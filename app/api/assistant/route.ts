import { getAuthenticatedUser, getToken } from '../../../lib/residentAuth';
import { describeAlerts, type AlertRow } from '../../../lib/alerts';
import {
  ASSISTANT_BUSY,
  ASSISTANT_FAILED,
  allowQuestion,
  askAssistant,
  contextText,
  parseChatRequest,
  pickMeetings,
  type ContextAlert,
  type ContextMeeting,
} from '../../../lib/assistant';

export const dynamic = 'force-dynamic';

type MatchRow = {
  meeting_id: number;
  title: string | null;
  source_body_name: string | null;
  start_at: string | null;
  location: string | null;
  is_canceled?: boolean;
  town: string;
  meeting_time_zone: string | null;
  matched_topics: { topic: string }[];
  followed_directly: boolean;
};

const failed = (status: number) => Response.json({ error: ASSISTANT_FAILED }, { status });

// "Ask Civic Radar" (team add-on, YA): POST /api/assistant answers a resident's
// question from their own data. Signed-in residents only (401). The resident
// comes from the verified token, so nobody can ask about another account. The
// data is read with the same database functions as the dashboard and Alerts
// (match_meetings_with_reasons, list_user_alerts) plus agenda items and
// document summaries for those meetings, through the query builder. Errors
// answer one fixed message; details are only logged. Nothing is stored.
export async function POST(request: Request) {
  const token = getToken(request);
  if (!token) return Response.json({ error: 'Unauthorized' }, { status: 401 });

  const { user, supabase, configError } = await getAuthenticatedUser(token);
  if (configError || !supabase) {
    console.error('Assistant: Supabase credentials are not configured.');
    return failed(500);
  }
  if (!user) return Response.json({ error: 'Invalid or expired token.' }, { status: 401 });

  let body: unknown = null;
  try {
    body = await request.json();
  } catch {
    // stays null
  }
  const turns = parseChatRequest(body);
  if (!turns) return Response.json({ error: 'Ask a question of up to 500 characters.' }, { status: 400 });

  if (!allowQuestion(user.id)) return Response.json({ error: ASSISTANT_BUSY }, { status: 429 });

  // The resident's meetings and alerts.
  const [matches, alertResult] = await Promise.all([
    supabase.rpc('match_meetings_with_reasons', { p_user_id: user.id }),
    supabase.rpc('list_user_alerts', { p_user_id: user.id }),
  ]);
  if (matches.error || alertResult.error) {
    console.error(`Assistant: could not read meetings or alerts: ${(matches.error ?? alertResult.error)!.message}`);
    return failed(500);
  }

  const now = Date.now();
  const chosen = pickMeetings((matches.data ?? []) as MatchRow[], now);
  const ids = chosen.map((m) => m.meeting_id);

  const agendaByMeeting = new Map<number, string[]>();
  const summariesByMeeting = new Map<number, ContextMeeting['summaries']>();
  if (ids.length > 0) {
    const [agenda, documents] = await Promise.all([
      supabase
        .from('agenda_items')
        .select('meeting_id, title, sort_order')
        .in('meeting_id', ids)
        .is('removed_at', null)
        .order('sort_order', { ascending: true }),
      supabase
        .from('documents')
        .select('meeting_id, document_type, title, summary_text')
        .in('meeting_id', ids)
        .eq('summary_status', 'Complete'),
    ]);
    if (agenda.error || documents.error) {
      console.error(`Assistant: could not read agendas or summaries: ${(agenda.error ?? documents.error)!.message}`);
      return failed(500);
    }
    for (const row of (agenda.data ?? []) as { meeting_id: number; title: string }[]) {
      const list = agendaByMeeting.get(row.meeting_id) ?? [];
      if (list.length < 15) list.push(row.title);
      agendaByMeeting.set(row.meeting_id, list);
    }
    for (const row of (documents.data ?? []) as { meeting_id: number; document_type: string; title: string; summary_text: string | null }[]) {
      if (!row.summary_text) continue;
      const list = summariesByMeeting.get(row.meeting_id) ?? [];
      if (list.length < 3) list.push({ type: row.document_type, title: row.title, text: row.summary_text });
      summariesByMeeting.set(row.meeting_id, list);
    }
  }

  const meetings: ContextMeeting[] = chosen.map((m) => ({
    meeting_id: m.meeting_id,
    title: m.title?.trim() || m.source_body_name || 'Untitled meeting',
    town: m.town,
    start_at: m.start_at,
    meeting_time_zone: m.meeting_time_zone || 'America/New_York',
    location: m.location,
    is_canceled: m.is_canceled === true,
    topics: (m.matched_topics ?? []).map((t) => t.topic),
    followed_directly: m.followed_directly === true,
    agenda: agendaByMeeting.get(m.meeting_id) ?? [],
    summaries: summariesByMeeting.get(m.meeting_id) ?? [],
  }));

  const alertRows = ((alertResult.data ?? []) as AlertRow[])
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
    .slice(0, 10);
  const alerts: ContextAlert[] = describeAlerts(alertRows).map((view, i) => ({
    headline: view.headline,
    meeting_id: alertRows[i].meeting_id,
    meeting_title: view.meetingTitle,
    created_at: alertRows[i].created_at,
  }));

  // The page turns [[meeting:ID]] into links, but only for these meetings.
  const linkable: Record<number, string> = {};
  for (const m of meetings) linkable[m.meeting_id] = m.title;
  for (const a of alerts) linkable[a.meeting_id] ??= a.meeting_title;

  try {
    const result = await askAssistant(contextText(meetings, alerts, new Date(now)), turns);
    if (!result.ok) {
      console.error(`Assistant: no answer (${result.reason}).`);
      return failed(result.reason === 'not_configured' ? 503 : 502);
    }
    return Response.json({ reply: result.reply, meetings: linkable }, { status: 200 });
  } catch (error) {
    console.error(`Assistant: the model call failed: ${error instanceof Error ? error.message : String(error)}`);
    return failed(502);
  }
}
