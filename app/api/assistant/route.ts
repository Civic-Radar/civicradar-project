import { getAuthenticatedUser, getToken } from '../../../lib/residentAuth';
import { describeAlerts, type AlertRow } from '../../../lib/alerts';
import {
  ASSISTANT_BUSY,
  ASSISTANT_FAILED,
  allowQuestion,
  askAssistant,
  contextText,
  parseChatRequest,
  pickUpcoming,
  type ContextAlert,
  type UpcomingMeeting,
} from '../../../lib/assistant';
import type { ToolScope, Town } from '../../../lib/assistantTools';

export const dynamic = 'force-dynamic';

type MatchRow = {
  meeting_id: number;
  title: string | null;
  source_body_name: string | null;
  start_at: string | null;
  is_canceled?: boolean;
  town: string;
  meeting_time_zone: string | null;
  matched_topics: { topic: string }[];
  followed_directly: boolean;
};

const failed = (status: number) => Response.json({ error: ASSISTANT_FAILED }, { status });

// "Ask Civic Radar" (team add-on, YA): POST /api/assistant answers a resident's
// question. Signed-in residents only (401). The resident comes from the
// verified token, so nobody can ask about another account. Up front it reads
// their followed towns and topics (the effective_* views, so organization
// follows count), upcoming matching meetings (match_meetings_with_reasons) and
// latest alerts (list_user_alerts); the tools read more, limited to their
// towns (lib/assistantTools.ts). Read only, through the query builder and the
// existing database functions. Errors answer one fixed message; details are
// only logged. Nothing is stored.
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

  const [townRows, followedTowns, followedTopics, matches, alertResult] = await Promise.all([
    supabase.from('towns').select('town_id, name, meeting_time_zone, publishes_vote_records').is('removed_at', null).order('name', { ascending: true }),
    supabase.from('effective_followed_towns').select('town_id').eq('user_id', user.id),
    // A view can't be joined in one query, so the topic names are read next.
    supabase.from('effective_followed_topics').select('topic_id').eq('user_id', user.id),
    supabase.rpc('match_meetings_with_reasons', { p_user_id: user.id }),
    supabase.rpc('list_user_alerts', { p_user_id: user.id }),
  ]);
  const firstError = townRows.error ?? followedTowns.error ?? followedTopics.error ?? matches.error ?? alertResult.error;
  if (firstError) {
    console.error(`Assistant: could not read the resident's data: ${firstError.message}`);
    return failed(500);
  }

  // Their towns; every active town when they follow none.
  const allTowns = (townRows.data ?? []) as Town[];
  const followedIds = new Set(((followedTowns.data ?? []) as { town_id: number }[]).map((r) => r.town_id));
  const towns = followedIds.size ? allTowns.filter((t) => followedIds.has(t.town_id)) : allTowns;
  const topicIds = ((followedTopics.data ?? []) as { topic_id: number }[]).map((r) => r.topic_id);
  let topics: string[] = [];
  if (topicIds.length > 0) {
    const { data: topicRows, error: topicsError } = await supabase.from('topics').select('name').in('topic_id', topicIds).is('removed_at', null);
    if (topicsError) {
      console.error(`Assistant: could not read the topic names: ${topicsError.message}`);
      return failed(500);
    }
    topics = ((topicRows ?? []) as { name: string }[]).map((r) => r.name).sort();
  }

  const now = Date.now();
  const upcoming: UpcomingMeeting[] = pickUpcoming((matches.data ?? []) as MatchRow[], now).map((m) => ({
    meeting_id: m.meeting_id,
    title: m.title?.trim() || m.source_body_name || 'Untitled meeting',
    town: m.town,
    start_at: m.start_at,
    meeting_time_zone: m.meeting_time_zone || 'America/New_York',
    is_canceled: m.is_canceled === true,
    topics: (m.matched_topics ?? []).map((t) => t.topic),
    followed_directly: m.followed_directly === true,
  }));

  const alertRows = ((alertResult.data ?? []) as AlertRow[])
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
    .slice(0, 8);
  const alerts: ContextAlert[] = describeAlerts(alertRows).map((view, i) => ({
    headline: view.headline,
    meeting_id: alertRows[i].meeting_id,
    meeting_title: view.meetingTitle,
    created_at: alertRows[i].created_at,
  }));

  // What the page may link: the meetings given up front, plus whatever the tools return.
  const scope: ToolScope = { supabase, towns, links: { meetings: {}, officials: {} } };
  for (const m of upcoming) scope.links.meetings[m.meeting_id] = m.title;
  for (const a of alerts) scope.links.meetings[a.meeting_id] ??= a.meeting_title;

  try {
    const context = contextText({ towns: followedIds.size ? towns.map((t) => t.name) : [], topics, upcoming, alerts }, new Date(now));
    const result = await askAssistant(context, turns, scope);
    if (!result.ok) {
      console.error(`Assistant: no answer (${result.reason}).`);
      return failed(result.reason === 'not_configured' ? 503 : 502);
    }
    return Response.json({ reply: result.reply, links: scope.links }, { status: 200 });
  } catch (error) {
    console.error(`Assistant: failed: ${error instanceof Error ? error.message : String(error)}`);
    return failed(502);
  }
}
