-- SRS-408.1. Apply after individual_email.sql in the Supabase SQL Editor.
begin;

-- SRS-408.1. Set when the digest job is finished with a week's digest: sent,
-- skipped by the resident's settings or address, or rejected for good. Null
-- keeps it open, so a rate-limited or interrupted digest is tried again.
alter table public.weekly_digests add column if not exists handled_at timestamptz;

-- SRS-408.1, SRS-408.2, SRS-408.4, SRS-408.11. The resident's meeting updates
-- first detected in [p_from, p_to), with what a digest item shows and the
-- resident's followed topics the meeting is tagged with, A to Z.
create or replace function public.digest_updates(p_user_id uuid, p_from timestamptz, p_to timestamptz)
returns table (alert_id bigint, created_at timestamptz, update_type text, previous_value text,
  new_value text, material_type text, summary_status text, summary_text text,
  source_account_id text, source_file_id text, detected_at timestamptz, meeting_id bigint,
  meeting_title text, start_at timestamptz, town text, meeting_time_zone text,
  document_id bigint, recording_url text, topics text[])
language sql stable security invoker set search_path = pg_catalog, public as $$
  select a.alert_id, a.created_at, u.update_type, u.previous_value, u.new_value,
         case when u.recording_id is not null then 'Recording' else d.document_type end,
         d.summary_status, d.summary_text, t.source_account_id, d.source_file_id,
         u.detected_at, m.meeting_id, m.title, m.start_at, t.name, t.meeting_time_zone,
         d.document_id, r.recording_url,
         array(select tp.name::text
               from public.meeting_topics mt
               join public.effective_followed_topics ft on ft.topic_id = mt.topic_id and ft.user_id = p_user_id
               join public.topics tp on tp.topic_id = mt.topic_id and tp.removed_at is null
               where mt.meeting_id = m.meeting_id
               order by tp.name)
  from public.user_alerts a
  join public.meeting_updates u on u.update_id = a.update_id and u.meeting_id = a.meeting_id
  join public.meetings m on m.meeting_id = a.meeting_id
  join public.towns t on t.town_id = m.town_id
  left join public.documents d on d.document_id = u.document_id
  left join public.meeting_recordings r on r.recording_id = u.recording_id
  where a.user_id = p_user_id and u.detected_at >= p_from and u.detected_at < p_to
  order by a.alert_id;
$$;

revoke all on function public.digest_updates(uuid, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.digest_updates(uuid, timestamptz, timestamptz) to service_role;

-- SRS-408.1, SRS-408.10. The listed meetings starting in [p_from, p_to) that
-- are relevant to the resident by the one rule every alert uses
-- (relevant_residents), across all the towns they follow. buildDigest leaves
-- out the canceled ones.
create or replace function public.digest_meetings(p_user_id uuid, p_from timestamptz, p_to timestamptz)
returns table (meeting_id bigint, meeting_title text, town text, start_at timestamptz,
  meeting_time_zone text, is_canceled boolean, location text)
language sql stable security invoker set search_path = pg_catalog, public as $$
  select m.meeting_id, m.title, t.name, m.start_at, t.meeting_time_zone, m.is_canceled, m.location
  from public.relevant_residents(array(
         select w.meeting_id from public.meetings w
         where w.start_at >= p_from and w.start_at < p_to and w.unlisted_at is null)) rr
  join public.meetings m on m.meeting_id = rr.meeting_id
  join public.towns t on t.town_id = m.town_id
  where rr.user_id = p_user_id
  order by m.start_at, m.meeting_id;
$$;

revoke all on function public.digest_meetings(uuid, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.digest_meetings(uuid, timestamptz, timestamptz) to service_role;

commit;
