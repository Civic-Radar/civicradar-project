import { needsZoomAgenda, type AlertRow } from '../../../lib/alerts';
import { getAuthenticatedUser, getToken } from '../../../lib/residentAuth';

const LOAD_ERROR = 'Your alerts could not be loaded. Please try again.';

// SRS-404.3: the signed-in resident's in-app alerts, newest first, each with
// the meeting and what is new. The resident comes from the verified token only,
// so a request can't read another resident's alerts. This route only reads and
// returns; turning a row into what the page shows is lib/alerts.ts.
export async function GET(request: Request) {
  const token = getToken(request);
  if (!token) return Response.json({ error: 'Unauthorized' }, { status: 401 });

  const { user, supabase, configError } = await getAuthenticatedUser(token);
  if (configError) return Response.json({ error: 'Supabase credentials are not configured.' }, { status: 500 });
  if (!user) return Response.json({ error: 'Invalid or expired token.' }, { status: 401 });

  const { data, error } = await supabase!.rpc('list_user_alerts', { p_user_id: user.id });
  if (error) return Response.json({ error: LOAD_ERROR }, { status: 500 });

  // The notification bell needs only the original rows.
  if (!data?.length || new URL(request.url).searchParams.get('context') !== '1') {
    return Response.json({ alerts: data ?? [] });
  }
  const alerts = data as AlertRow[];
  const ids = [...new Set(alerts.map((row) => row.meeting_id))];
  const zoomIds = [...new Set(alerts.filter(needsZoomAgenda).map(row => row.meeting_id))];
  const [tags, follows, agendas] = await Promise.all([
    supabase!
      .from('meeting_topics')
      .select('meeting_id,topics(name)')
      .in('meeting_id', ids)
      .returns<{ meeting_id: number; topics: { name: string } | null }[]>(),
    supabase!.from('user_followed_meetings').select('meeting_id').eq('user_id', user.id).in('meeting_id', ids),
    zoomIds.length
      ? supabase!.from('documents').select('meeting_id,source_file_id').eq('document_type', 'Agenda')
          .in('meeting_id', zoomIds).order('retrieved_at', { ascending: false }).order('document_id', { ascending: false })
      : null,
  ]);
  // Optional context must never prevent residents from seeing an alert.
  const agendaFiles = new Map<number, string>();
  for (const { meeting_id, source_file_id } of agendas?.data ?? []) {
    if (!agendaFiles.has(meeting_id)) agendaFiles.set(meeting_id, source_file_id);
  }
  const followed = new Set(follows.data?.map((row) => row.meeting_id));
  const topics = new Map<number, string[]>();
  for (const { meeting_id, topics: topic } of tags.data ?? []) {
    if (topic) topics.set(meeting_id, [...(topics.get(meeting_id) ?? []), topic.name]);
  }
  return Response.json({
    alerts: alerts.map((row) => ({
      ...row,
      agenda_file_id: agendaFiles.get(row.meeting_id),
      topics: topics.get(row.meeting_id) ?? [],
      followed: followed.has(row.meeting_id),
    })),
  });
}
