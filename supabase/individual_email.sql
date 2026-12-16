-- Apply after email_submission_rules.sql. Existing alerts stay out of the queue.
begin;

-- SRS-406.2. A pending type on the alert itself keeps the work in the same
-- transaction as the in-app alert. Null means no individual email is due.
alter table public.user_alerts add column if not exists pending_email_type text
  check (pending_email_type in ('upcoming', 'materials', 'records'));
create index if not exists user_alerts_pending_email_idx on public.user_alerts(alert_id)
  where pending_email_type is not null;

-- PostgreSQL runs BEFORE INSERT triggers in name order. The existing
-- capture_alert_suppression trigger records the pause/off state first.
create or replace function public.queue_individual_email() returns trigger
language plpgsql security invoker set search_path = pg_catalog, public as $$
declare
  category text := 'upcoming';
begin
  new.pending_email_type := null;
  if new.individual_email_suppressed then return new; end if;

  if new.update_id is not null then
    select case
      when mu.update_type = 'Recording published' or d.document_type = 'Minutes' then 'records'
      when mu.update_type in ('Agenda item added', 'Agenda item removed', 'Document published') then 'materials'
      else 'upcoming'
    end into category
    from public.meeting_updates mu
    left join public.documents d on d.document_id = mu.document_id
    where mu.update_id = new.update_id;
  end if;

  if exists (
    select 1 from public.email_preferences p where p.user_id = new.user_id
      and (case category when 'records' then p.records_delivery
                         when 'materials' then p.materials_delivery
                         else p.upcoming_delivery end) in ('Individual', 'Both')
  ) then
    new.pending_email_type := category;
  end if;
  return new;
end;
$$;

create or replace trigger queue_individual_email before insert on public.user_alerts
for each row execute function public.queue_individual_email();

-- Resend limits apply across the sending account. Keep the deadline across
-- restarts, alongside the rejected attempt that supplied it.
alter table public.email_submissions add column if not exists retry_after timestamptz;
create index if not exists email_submissions_retry_idx on public.email_submissions(retry_after)
  where retry_after is not null;

-- Use the pending index, independent of the Alerts page's 100-row display limit.
create or replace function public.pending_individual_emails()
returns table (alert_id bigint, user_id uuid, email_type text, meeting_id bigint,
  meeting_title text, town text, start_at timestamptz, meeting_time_zone text,
  update_type text, previous_value text, new_value text, material_type text)
language sql stable security invoker set search_path = pg_catalog, public as $$
  select a.alert_id, a.user_id, a.pending_email_type, m.meeting_id,
         m.title, t.name, m.start_at, t.meeting_time_zone,
         u.update_type, u.previous_value, u.new_value,
         case when u.recording_id is not null then 'Recording' else d.document_type end
  from public.user_alerts a
  join public.meetings m on m.meeting_id = a.meeting_id
  join public.towns t on t.town_id = m.town_id
  left join public.meeting_updates u on u.update_id = a.update_id
  left join public.documents d on d.document_id = u.document_id
  where a.pending_email_type is not null
    and not exists (select 1 from public.email_submissions where retry_after > now())
  order by a.alert_id
  limit 100;
$$;

revoke all on function public.pending_individual_emails() from public, anon, authenticated;
grant execute on function public.pending_individual_emails() to service_role;

commit;
