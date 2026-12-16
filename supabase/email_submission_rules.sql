-- Apply to existing projects before using the email submission job.
begin;

-- SRS-407.5. Older alerts have no delivery history. Leave them in-app only.
alter table public.user_alerts add column if not exists individual_email_suppressed boolean not null default true;

create or replace function public.capture_alert_suppression() returns trigger
language plpgsql security invoker set search_path = pg_catalog, public as $$
begin
  new.individual_email_suppressed := exists (
    select 1 from public.email_preferences
    where user_id = new.user_id and (
      delivery_state = 'Off' or (delivery_state = 'Paused' and paused_until > new.created_at)
    )
  );
  return new;
end;
$$;

create or replace trigger capture_alert_suppression before insert on public.user_alerts
for each row execute function public.capture_alert_suppression();

-- SRS-405.4. Only in-flight submissions need to be checked for lost writes.
create index if not exists email_submissions_pending_idx on public.email_submissions(submitted_at)
where status = 'Submitted';

-- SRS-405.2, 405.5. The partial unique indexes arbitrate concurrent jobs.
-- A null result means the caller has no submission to send.
create or replace function public.claim_email_submission(p_user_id uuid, p_alert_id bigint, p_digest_id bigint)
returns bigint language sql volatile security invoker set search_path = pg_catalog, public as $$
  -- The provider timeout is 10 seconds. Allow five minutes for a slow result
  -- write. Recover across all residents even if this job targets another email.
  update public.email_submissions set status = 'Unresolved'
  where status = 'Submitted' and submitted_at <= now() - interval '5 minutes';

  insert into public.email_submissions (alert_id, digest_id)
  select p_alert_id, p_digest_id
  where num_nonnulls(p_alert_id, p_digest_id) = 1 and (
    exists (select 1 from public.user_alerts
            where alert_id = p_alert_id and user_id = p_user_id and not individual_email_suppressed)
    or exists (select 1 from public.weekly_digests
               where digest_id = p_digest_id and user_id = p_user_id)
  )
  on conflict do nothing
  returning submission_id;
$$;

revoke all on function public.claim_email_submission(uuid,bigint,bigint) from public, anon, authenticated;
grant execute on function public.claim_email_submission(uuid,bigint,bigint) to service_role;

commit;
