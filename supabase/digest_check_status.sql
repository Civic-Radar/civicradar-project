-- SRS-408.5, SRS-408.6, SRS-408.12. Apply after weekly_digest_delivery.sql in the Supabase SQL Editor.
begin;

-- SRS-408.5, SRS-408.6, SRS-408.12. The towns of the resident's required
-- checks (Definition 15: each followed town and the town of each meeting
-- followed directly) whose most recent check that finished in the digest
-- period [p_from, p_to) was not successful, or that had no check finish in it,
-- A to Z. Same towns and success rule as unsuccessful_check_towns
-- (SRS-401.11); only the checks are limited to the period, so a week's list
-- never changes after its Sunday 6:00 PM. A later successful check covers an
-- earlier failed one. An empty result means every required check succeeded.
create or replace function public.digest_unsuccessful_check_towns(p_user_id uuid, p_from timestamptz, p_to timestamptz)
returns table (town_id integer, town text)
language sql stable security invoker set search_path = pg_catalog, public as $$
  select t.town_id, t.name::text
  from public.towns t
  left join lateral (
    select sc.check_id
    from public.source_checks sc
    where sc.town_id = t.town_id and sc.ended_at >= p_from and sc.ended_at < p_to
    order by sc.started_at desc, sc.check_id desc
    limit 1
  ) latest on true
  where t.removed_at is null
    and (exists (select 1 from public.effective_followed_towns ft where ft.user_id = p_user_id and ft.town_id = t.town_id)
      or exists (select 1 from public.user_followed_meetings fm join public.meetings m on m.meeting_id = fm.meeting_id
                 where fm.user_id = p_user_id and m.town_id = t.town_id))
    and (latest.check_id is null
      or exists (select 1 from public.source_check_collections cc where cc.check_id = latest.check_id and cc.result = 'Failed'))
  order by t.name, t.town_id;
$$;

revoke all on function public.digest_unsuccessful_check_towns(uuid, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.digest_unsuccessful_check_towns(uuid, timestamptz, timestamptz) to service_role;

commit;
